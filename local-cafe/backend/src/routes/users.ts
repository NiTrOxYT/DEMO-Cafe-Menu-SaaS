import { Router, Request, Response } from "express";
import { query } from "../db/index.js";
import {
  ADMIN_PERMISSIONS,
  AdminPermission,
  hashPassword,
  invalidateAdminAuthCache,
  normalizePermissions,
  requireAdmin,
  requirePermission,
} from "../lib/auth.js";

const router = Router();

export const PERMISSION_CATALOG: {
  key: AdminPermission;
  label: string;
  description: string;
}[] = [
  { key: "overview", label: "Overview", description: "Command center, today's sales summary & stats" },
  { key: "menu", label: "Menu & Stock", description: "Create/edit dishes, categories & menu stock status" },
  { key: "orders", label: "Orders & Billing", description: "Live order board, table sessions, bills & KOT print" },
  { key: "offers", label: "Offers & Combos", description: "Create/toggle promo codes & combo deals" },
  { key: "raw_materials", label: "Raw Materials", description: "Ingredient inventory, movements & dish recipes" },
  { key: "analytics", label: "Analytics", description: "Revenue charts, top dishes & reporting" },
  { key: "expenses", label: "Expense Management", description: "Record business expenses & deduct from gross revenue" },
  { key: "qr", label: "QR Codes", description: "View & download universal menu & table QR cards" },
  { key: "printers", label: "Printers", description: "Printer hardware settings, calibration & agents" },
  { key: "backups", label: "Backups & Restore", description: "Export snapshots & restore database/images" },
  { key: "settings", label: "Store Settings", description: "Restaurant profile, GPS radius & branding uploads" },
  { key: "users", label: "Users & Roles", description: "Manage staff logins & role-based permissions" },
];

async function countOtherActiveOwners(excludeUserId: number): Promise<number> {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt
     FROM admin_users u
     JOIN admin_roles r ON r.id = u.role_id
     WHERE r.is_system = TRUE AND u.is_active = TRUE AND u.id <> $1`,
    [excludeUserId],
  );
  return Number(res.rows[0]?.cnt || 0);
}

// Available admin permission definitions
router.get("/permissions", requireAdmin, (_req: Request, res: Response) => {
  res.json({ permissions: PERMISSION_CATALOG });
});

// List all roles with user count
router.get("/roles", requirePermission("users"), async (_req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT r.id, r.name, r.description, r.permissions, r.is_system AS "isSystem",
              r.created_at AS "createdAt", COUNT(u.id)::int AS "userCount"
       FROM admin_roles r
       LEFT JOIN admin_users u ON u.role_id = r.id
       GROUP BY r.id
       ORDER BY r.is_system DESC, r.id ASC`,
    );
    res.json({ roles: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load roles", details: err.message });
  }
});

// Create custom role
router.post("/roles", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const name = String(req.body?.name || "").trim();
    const description = req.body?.description ? String(req.body.description).trim() : null;
    const permissions = normalizePermissions(req.body?.permissions);

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: "Role name must be between 2 and 60 characters." });
      return;
    }
    if (permissions.length === 0) {
      res.status(400).json({ error: "Select at least one admin panel permission for this role." });
      return;
    }

    const result = await query(
      `INSERT INTO admin_roles (name, description, permissions, is_system)
       VALUES ($1, $2, $3, FALSE)
       RETURNING id, name, description, permissions, is_system AS "isSystem", created_at AS "createdAt"`,
      [name, description, permissions],
    );
    res.status(201).json({ role: { ...result.rows[0], userCount: 0 } });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "A role with this name already exists." });
      return;
    }
    res.status(500).json({ error: "Failed to create role", details: err.message });
  }
});

// Update role
router.patch("/roles/:id", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const roleId = Number(req.params.id);
    if (!Number.isInteger(roleId) || roleId <= 0) {
      res.status(400).json({ error: "Invalid role ID" });
      return;
    }

    const existing = await query("SELECT * FROM admin_roles WHERE id = $1", [roleId]);
    if (existing.rows.length === 0) {
      res.status(404).json({ error: "Role not found" });
      return;
    }
    const role = existing.rows[0];
    if (role.is_system) {
      res.status(400).json({ error: "The built-in Owner role permissions cannot be modified." });
      return;
    }

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : role.name;
    const description =
      req.body?.description !== undefined
        ? String(req.body.description || "").trim() || null
        : role.description;
    const permissions =
      req.body?.permissions !== undefined
        ? normalizePermissions(req.body.permissions)
        : normalizePermissions(role.permissions);

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: "Role name must be between 2 and 60 characters." });
      return;
    }
    if (permissions.length === 0) {
      res.status(400).json({ error: "Select at least one admin panel permission." });
      return;
    }

    const updated = await query(
      `UPDATE admin_roles
       SET name = $1, description = $2, permissions = $3
       WHERE id = $4
       RETURNING id, name, description, permissions, is_system AS "isSystem", created_at AS "createdAt"`,
      [name, description, permissions, roleId],
    );
    invalidateAdminAuthCache();
    res.json({ role: updated.rows[0] });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "A role with this name already exists." });
      return;
    }
    res.status(500).json({ error: "Failed to update role", details: err.message });
  }
});

// Delete custom role
router.delete("/roles/:id", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const roleId = Number(req.params.id);
    if (!Number.isInteger(roleId) || roleId <= 0) {
      res.status(400).json({ error: "Invalid role ID" });
      return;
    }

    const existing = await query(
      `SELECT r.id, r.is_system, COUNT(u.id)::int AS user_count
       FROM admin_roles r
       LEFT JOIN admin_users u ON u.role_id = r.id
       WHERE r.id = $1
       GROUP BY r.id`,
      [roleId],
    );
    if (existing.rows.length === 0) {
      res.status(404).json({ error: "Role not found" });
      return;
    }
    if (existing.rows[0].is_system) {
      res.status(400).json({ error: "The built-in Owner role cannot be deleted." });
      return;
    }
    if (Number(existing.rows[0].user_count) > 0) {
      res.status(400).json({
        error: `Reassign the ${existing.rows[0].user_count} user(s) on this role before deleting it.`,
      });
      return;
    }

    await query("DELETE FROM admin_roles WHERE id = $1", [roleId]);
    invalidateAdminAuthCache();
    res.json({ deleted: true });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete role", details: err.message });
  }
});

// List all admin/staff users
router.get("/users", requirePermission("users"), async (_req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT u.id, u.email, COALESCE(NULLIF(u.full_name, ''), u.email) AS name,
              u.role_id AS "roleId", r.name AS "roleName",
              COALESCE(r.is_system, FALSE) AS "isSystemRole",
              COALESCE(r.permissions, ARRAY[]::TEXT[]) AS permissions,
              u.is_active AS "isActive", u.created_at AS "createdAt"
       FROM admin_users u
       LEFT JOIN admin_roles r ON r.id = u.role_id
       ORDER BY u.id ASC`,
    );
    res.json({ users: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load users", details: err.message });
  }
});

// Create new staff/admin user
router.post("/users", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const name = String(req.body?.name || "").trim();
    const password = String(req.body?.password || "");
    const roleId = Number(req.body?.roleId);
    const isActive = req.body?.isActive !== false;

    if (!email || !email.includes("@")) {
      res.status(400).json({ error: "A valid email address is required." });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 characters." });
      return;
    }
    if (!Number.isInteger(roleId) || roleId <= 0) {
      res.status(400).json({ error: "Please assign a valid role." });
      return;
    }

    const roleCheck = await query(
      "SELECT id, name, permissions, is_system FROM admin_roles WHERE id = $1",
      [roleId],
    );
    if (roleCheck.rows.length === 0) {
      res.status(400).json({ error: "Selected role does not exist." });
      return;
    }
    const role = roleCheck.rows[0];
    const passwordHash = await hashPassword(password);

    const insertRes = await query(
      `INSERT INTO admin_users (email, password_hash, full_name, role_id, is_active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, email, COALESCE(NULLIF(full_name, ''), email) AS name, role_id AS "roleId", is_active AS "isActive", created_at AS "createdAt"`,
      [email, passwordHash, name || null, roleId, isActive],
    );

    const created = insertRes.rows[0];
    res.status(201).json({
      user: {
        ...created,
        roleName: role.name,
        isSystemRole: Boolean(role.is_system),
        permissions: role.is_system ? [...ADMIN_PERMISSIONS] : normalizePermissions(role.permissions),
      },
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "A user with this email already exists." });
      return;
    }
    res.status(500).json({ error: "Failed to create user", details: err.message });
  }
});

// Update user details, role, active state, or reset password
router.patch("/users/:id", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const userId = Number(req.params.id);
    const actorId = Number((req as any).admin?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const existingRes = await query(
      `SELECT u.*, COALESCE(r.is_system, FALSE) AS current_is_system
       FROM admin_users u
       LEFT JOIN admin_roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [userId],
    );
    if (existingRes.rows.length === 0) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const existing = existingRes.rows[0];

    const email =
      req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : existing.email;
    const name =
      req.body?.name !== undefined ? String(req.body.name || "").trim() || null : existing.full_name;
    const roleId = req.body?.roleId !== undefined ? Number(req.body.roleId) : existing.role_id;
    const isActive =
      req.body?.isActive !== undefined ? Boolean(req.body.isActive) : Boolean(existing.is_active);
    const newPassword = req.body?.password ? String(req.body.password) : "";

    if (!email || !email.includes("@")) {
      res.status(400).json({ error: "A valid email address is required." });
      return;
    }
    if (newPassword && newPassword.length < 6) {
      res.status(400).json({ error: "New password must be at least 6 characters." });
      return;
    }
    if (userId === actorId && !isActive) {
      res.status(400).json({ error: "You cannot deactivate your own active session." });
      return;
    }

    const roleCheck = await query(
      "SELECT id, name, permissions, is_system FROM admin_roles WHERE id = $1",
      [roleId],
    );
    if (roleCheck.rows.length === 0) {
      res.status(400).json({ error: "Selected role does not exist." });
      return;
    }
    const targetRole = roleCheck.rows[0];

    // Guard against removing or disabling the last active Owner
    if (existing.current_is_system && (!isActive || !targetRole.is_system)) {
      const otherOwners = await countOtherActiveOwners(userId);
      if (otherOwners === 0) {
        res.status(400).json({ error: "At least one active Owner account must remain." });
        return;
      }
    }

    const passwordHash = newPassword ? await hashPassword(newPassword) : existing.password_hash;

    const updatedRes = await query(
      `UPDATE admin_users
       SET email = $1, full_name = $2, password_hash = $3, role_id = $4, is_active = $5
       WHERE id = $6
       RETURNING id, email, COALESCE(NULLIF(full_name, ''), email) AS name, role_id AS "roleId", is_active AS "isActive", created_at AS "createdAt"`,
      [email, name, passwordHash, roleId, isActive, userId],
    );
    invalidateAdminAuthCache(userId);

    res.json({
      user: {
        ...updatedRes.rows[0],
        roleName: targetRole.name,
        isSystemRole: Boolean(targetRole.is_system),
        permissions: targetRole.is_system
          ? [...ADMIN_PERMISSIONS]
          : normalizePermissions(targetRole.permissions),
      },
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "Another user already uses that email." });
      return;
    }
    res.status(500).json({ error: "Failed to update user", details: err.message });
  }
});

// Delete user
router.delete("/users/:id", requirePermission("users"), async (req: Request, res: Response) => {
  try {
    const userId = Number(req.params.id);
    const actorId = Number((req as any).admin?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }
    if (userId === actorId) {
      res.status(400).json({ error: "You cannot delete your own account." });
      return;
    }

    const existing = await query(
      `SELECT u.id, COALESCE(r.is_system, FALSE) AS is_system
       FROM admin_users u
       LEFT JOIN admin_roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [userId],
    );
    if (existing.rows.length === 0) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (existing.rows[0].is_system) {
      const otherOwners = await countOtherActiveOwners(userId);
      if (otherOwners === 0) {
        res.status(400).json({ error: "Cannot delete the last active Owner account." });
        return;
      }
    }

    await query("DELETE FROM admin_users WHERE id = $1", [userId]);
    invalidateAdminAuthCache(userId);
    res.json({ deleted: true });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete user", details: err.message });
  }
});

export default router;
