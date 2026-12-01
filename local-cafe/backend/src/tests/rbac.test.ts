import assert from "node:assert/strict";
import test from "node:test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-rbac-checks";

import {
  ADMIN_PERMISSIONS,
  hasAnyPermission,
  normalizePermissions,
  requirePermission,
} from "../lib/auth.js";

test("normalizePermissions filters unknown keys and preserves valid unique permissions", () => {
  const result = normalizePermissions([
    "orders",
    "invalid_panel",
    "orders",
    "backups",
    42,
    "users",
  ]);
  assert.deepEqual(result, ["orders", "backups", "users"]);
});

test("hasAnyPermission enforces panel grants and system owner bypass", () => {
  const owner = { isSystemAdmin: true, permissions: [] as any };
  const cashier = { isSystemAdmin: false, permissions: ["overview", "orders"] as any };

  for (const perm of ADMIN_PERMISSIONS) {
    assert.equal(hasAnyPermission(owner, [perm]), true);
  }

  assert.equal(hasAnyPermission(cashier, ["orders"]), true);
  assert.equal(hasAnyPermission(cashier, ["overview", "menu"]), true);
  assert.equal(hasAnyPermission(cashier, ["settings"]), false);
  assert.equal(hasAnyPermission(cashier, ["users"]), false);
  assert.equal(hasAnyPermission(cashier, ["backups"]), false);
  assert.equal(hasAnyPermission(null, ["orders"]), false);
});

test("requirePermission rejects unauthenticated or invalid bearer tokens with 401", async () => {
  const mw = requirePermission("users");
  let status = 0;
  let body: any = null;
  let calledNext = false;

  await mw(
    { cookies: {}, headers: {} } as any,
    {
      status(code: number) {
        status = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    } as any,
    () => {
      calledNext = true;
    },
  );
  assert.equal(status, 401);
  assert.equal(calledNext, false);
  assert.ok(body?.error);

  status = 0;
  await mw(
    { cookies: { admin_session: "tampered.jwt.token" }, headers: {} } as any,
    {
      status(code: number) {
        status = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    } as any,
    () => {
      calledNext = true;
    },
  );
  assert.equal(status, 401);
  assert.equal(calledNext, false);
});
