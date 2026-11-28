import fs from "fs/promises";
import type { NextFunction, Request, Response } from "express";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function parseAllowedOrigins(): string[] {
  return (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Allows explicit ALLOWED_ORIGINS, exact same-host requests (reverse proxy/LAN/tunnel),
 * and localhost origins in non-production environments.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  hostHeader: string | undefined,
): boolean {
  if (!origin) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  const allowed = parseAllowedOrigins();
  if (allowed.includes(parsed.origin.toLowerCase())) return true;

  if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  if (
    process.env.NODE_ENV !== "production" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return true;
  }

  return false;
}

// ponytail: origin/referer verification + SameSite=Lax covers CSRF without a server-side token store
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const cookieNames = Object.keys(req.cookies || {});
  const hasAuthCookie =
    Boolean(
      req.cookies?.admin_session ||
        req.cookies?.customer_access ||
        req.cookies?.rewards_session ||
        req.cookies?.guest_token,
    ) ||
    cookieNames.some((name) => name.startsWith("guest_token_") || name.startsWith("order_token_"));
  if (!hasAuthCookie) {
    next();
    return;
  }

  const rawOrigin = req.get("origin");
  const rawReferer = req.get("referer");
  const source = rawOrigin || rawReferer;
  if (!source) {
    next();
    return;
  }

  const hostHeader = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
  if (!isAllowedOrigin(source, hostHeader)) {
    res.status(403).json({ error: "Cross-origin request blocked" });
    return;
  }

  next();
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
}

/**
 * Strips internal error details (`details`) from 5xx JSON responses in production
 * so database/network error messages are never exposed to clients.
 */
export function sanitizeServerErrors(req: Request, res: Response, next: NextFunction): void {
  if (process.env.NODE_ENV !== "production") {
    next();
    return;
  }

  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 500 && body && typeof body === "object" && !Array.isArray(body) && "details" in body) {
      const sanitized = { ...(body as Record<string, unknown>) };
      if (sanitized.details) {
        console.error(`[API ${res.statusCode}] ${req.method} ${req.originalUrl}:`, sanitized.details);
      }
      delete sanitized.details;
      return origJson(sanitized);
    }
    return origJson(body);
  }) as typeof res.json;

  next();
}

/**
 * Reads only the first 12 bytes from disk to verify real image signatures
 * without buffering or decoding the whole file in memory.
 */
export async function detectImageType(filePath: string): Promise<".jpg" | ".png" | ".webp" | null> {
  const fh = await fs.open(filePath, "r");
  try {
    const buf = Buffer.alloc(12);
    const { bytesRead } = await fh.read(buf, 0, 12, 0);
    if (bytesRead < 12) return null;

    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return ".png";
    if (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return ".webp";
    }
    return null;
  } finally {
    await fh.close();
  }
}

/**
 * Rejects javascript:, data:, vbscript:, and protocol-relative (//) URLs to prevent stored URL XSS.
 */
export function sanitizeSafeUrl(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const trimmed = String(raw).trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 2048) {
    return { ok: false, error: "URL exceeds maximum length" };
  }

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return { ok: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return { ok: true, value: trimmed };
    }
  } catch {
    // Invalid URL syntax handled below
  }

  return { ok: false, error: "URL must be relative (/uploads/...) or use http/https." };
}

export function getClientIp(req: Request): string {
  const cloudflareIp = req.get("CF-Connecting-IP")?.trim();
  if (cloudflareIp && !cloudflareIp.includes(",")) return cloudflareIp;
  return req.ip || req.socket?.remoteAddress || "unknown";
}

// ponytail: bounded single-instance Map limiter; swap for Redis store only if multi-instance horizontal scaling is added
export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message?: string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const { windowMs, max, message = "Too many requests. Please slow down." } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const now = Date.now();
    let entry = hits.get(ip);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 1, resetAt: now + windowMs };
      hits.set(ip, entry);
      if (hits.size > 5000) {
        for (const [k, v] of hits) {
          if (v.resetAt <= now) hits.delete(k);
        }
        while (hits.size > 5000) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      next();
      return;
    }

    if (entry.count >= max) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      res.status(429).json({ error: message });
      return;
    }

    entry.count += 1;
    next();
  };
}
