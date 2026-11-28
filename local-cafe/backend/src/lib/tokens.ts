import crypto from "crypto";
import type { Request, Response } from "express";
import { isHttpsCookie } from "./auth.js";

function sanitizeCookieKey(value: string): string {
  return String(value || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
}

export function setGuestTokenCookies(res: Response, tableNumber: string, token: string): void {
  const opts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttpsCookie(),
    maxAge: 24 * 60 * 60 * 1000,
    path: "/",
  };
  res.cookie("guest_token", token, opts);
  if (tableNumber) {
    res.cookie(`guest_token_${sanitizeCookieKey(tableNumber)}`, token, opts);
  }
}

export function setOrderTokenCookie(res: Response, orderId: number, token: string): void {
  res.cookie(`order_token_${orderId}`, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsCookie(),
    maxAge: 24 * 60 * 60 * 1000,
    path: "/",
  });
}

export function getGuestTokenFromRequest(req: Request, tableNumber?: string): string {
  const tableCookie = tableNumber
    ? req.cookies?.[`guest_token_${sanitizeCookieKey(tableNumber)}`]
    : undefined;
  return (
    (req.headers["x-guest-token"] as string) ||
    (req.query?.guestToken as string) ||
    (req.body?.guestToken as string) ||
    tableCookie ||
    req.cookies?.guest_token ||
    ""
  );
}

export function getOrderTokenFromRequest(req: Request, orderId?: number): string {
  const orderCookie = orderId ? req.cookies?.[`order_token_${orderId}`] : undefined;
  return (
    (req.headers["x-order-token"] as string) ||
    (req.query?.token as string) ||
    orderCookie ||
    ""
  );
}

/**
 * Generates an unguessable 256-bit cryptographic order access capability token.
 */
export function generateOrderAccessToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("hex");
  const hash = hashOrderAccessToken(token);
  return { token, hash };
}

/**
 * Hashes an order access token with SHA-256 for secure database storage.
 */
export function hashOrderAccessToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Verifies that a presented token matches the stored token hash.
 */
export function verifyOrderAccessToken(token: string, storedHash: string | null | undefined): boolean {
  if (!token || !storedHash) return false;
  const hash = hashOrderAccessToken(token);
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(storedHash));
}

/**
 * Generates an unguessable 256-bit cryptographic guest session capability token.
 */
export function generateGuestToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("hex");
  const hash = hashGuestToken(token);
  return { token, hash };
}

/**
 * Hashes a guest session token with SHA-256 for secure database storage.
 */
export function hashGuestToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Verifies that a presented guest token matches the stored guest token hash.
 */
export function verifyGuestToken(token: string, storedHash: string | null | undefined): boolean {
  if (!token || !storedHash) return false;
  const hash = hashGuestToken(token);
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(storedHash));
}


