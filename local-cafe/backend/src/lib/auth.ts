import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import { query } from "../db/index.js";

const COOKIE_NAME = "admin_session";

export const ADMIN_PERMISSIONS = [
  "overview",
  "menu",
  "orders",
  "offers",
  "raw_materials",
  "analytics",
  "expenses",
  "qr",
  "printers",
  "backups",
  "settings",
  "users",
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export interface AuthenticatedAdmin {
  id: number;
  email: string;
  name: string;
  role: "admin";
  roleId: number | null;
  roleName: string;
  isSystemAdmin: boolean;
  permissions: AdminPermission[];
}

const PERMISSION_SET = new Set<string>(ADMIN_PERMISSIONS);

export function normalizePermissions(input: unknown): AdminPermission[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<AdminPermission>();
  for (const item of input) {
    if (typeof item === "string" && PERMISSION_SET.has(item)) {
      seen.add(item as AdminPermission);
    }
  }
  return Array.from(seen);
}

export function hasAnyPermission(
  admin: Pick<AuthenticatedAdmin, "isSystemAdmin" | "permissions"> | null | undefined,
  allowed: AdminPermission[],
): boolean {
  if (!admin) return false;
  if (allowed.length === 0 || admin.isSystemAdmin) return true;
  return allowed.some((perm) => admin.permissions.includes(perm));
}

export function isHttpsCookie(): boolean {
  return process.env.NODE_ENV === "production" && process.env.USE_HTTPS === "true";
}

function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET || "";
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required.");
  }
  return secret;
}

export async function hashPassword(plainText: string): Promise<string> {
  return bcrypt.hash(plainText, 12);
}

export async function verifyPassword(plainText: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plainText, hash);
}

export function signAdminToken(admin: { id: number; email: string }): string {
  return jwt.sign({ id: admin.id, email: admin.email, role: "admin" }, requireJwtSecret(), {
    algorithm: "HS256",
    expiresIn: "7d",
  });
}

export function verifyAdminToken(token: string): { id: number; email: string; role: string } | null {
  try {
    return jwt.verify(token, requireJwtSecret(), { algorithms: ["HS256"] }) as {
      id: number;
      email: string;
      role: string;
    };
  } catch {
    return null;
  }
}

export function setAdminCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsCookie(),
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: "/",
  });
}

export function clearAdminCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}

const ADMIN_AUTH_CACHE_TTL_MS = 30_000;
const adminAuthCache = new Map<number, { admin: AuthenticatedAdmin; expiresAt: number }>();

export function invalidateAdminAuthCache(userId?: number): void {
  if (typeof userId === "number" && Number.isInteger(userId)) {
    adminAuthCache.delete(userId);
    return;
  }
  adminAuthCache.clear();
}

export async function resolveAdminFromRequest(
  req: Request,
): Promise<AuthenticatedAdmin | null> {
  if ((req as any)._resolvedAdminLoaded) {
    return (req as any).admin ?? null;
  }

  const token =
    req.cookies?.[COOKIE_NAME] || req.headers.authorization?.replace(/^Bearer\s+/, "");
  if (!token) return null;

  const payload = verifyAdminToken(token);
  if (!payload || payload.role !== "admin") return null;

  const now = Date.now();
  const cached = adminAuthCache.get(payload.id);
  if (cached && cached.expiresAt > now) {
    (req as any).admin = cached.admin;
    (req as any)._resolvedAdminLoaded = true;
    return cached.admin;
  }

  const result = await query(
    `SELECT u.id, u.email, COALESCE(NULLIF(u.full_name, ''), u.email) AS name, u.is_active,
            u.role_id, r.name AS role_name, r.permissions, r.is_system
     FROM admin_users u
     LEFT JOIN admin_roles r ON r.id = u.role_id
     WHERE u.id = $1`,
    [payload.id],
  );

  if (result.rows.length === 0) {
    adminAuthCache.delete(payload.id);
    return null;
  }
  const row = result.rows[0];
  if (row.is_active === false) {
    adminAuthCache.delete(payload.id);
    return null;
  }

  const isSystemAdmin = row.is_system === true || row.role_id == null;
  const admin: AuthenticatedAdmin = {
    id: row.id,
    email: row.email,
    name: row.name,
    role: "admin",
    roleId: row.role_id ?? null,
    roleName: row.role_name || (isSystemAdmin ? "Owner" : "Staff"),
    isSystemAdmin,
    permissions: isSystemAdmin ? [...ADMIN_PERMISSIONS] : normalizePermissions(row.permissions),
  };

  adminAuthCache.set(payload.id, { admin, expiresAt: now + ADMIN_AUTH_CACHE_TTL_MS });
  (req as any).admin = admin;
  (req as any)._resolvedAdminLoaded = true;
  return admin;
}

export function requirePermission(...allowed: AdminPermission[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token =
        req.cookies?.[COOKIE_NAME] || req.headers.authorization?.replace(/^Bearer\s+/, "");
      if (!token) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }

      const admin = await resolveAdminFromRequest(req);
      if (!admin) {
        res.status(401).json({ error: "Invalid, expired, or deactivated session" });
        return;
      }

      if (!hasAnyPermission(admin, allowed)) {
        res.status(403).json({ error: "Access denied. Your role cannot access this section." });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAdmin = requirePermission();

