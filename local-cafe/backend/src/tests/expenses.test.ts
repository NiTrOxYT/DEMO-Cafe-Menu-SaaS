import assert from "node:assert/strict";
import test from "node:test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-expenses-checks";

import { hasAnyPermission } from "../lib/auth.js";
import { validateExpensePayload } from "../routes/expenses.js";

test("validateExpensePayload validates and normalizes valid business expense payloads", () => {
  const valid = validateExpensePayload({
    title: "  Milk & Cream Restock  ",
    category: "Raw Materials & Milk",
    amount: "1250.5",
    expenseDate: "2026-12-18",
    notes: " Morning dairy delivery ",
  });

  assert.ok("data" in valid);
  assert.deepEqual(valid.data, {
    title: "Milk & Cream Restock",
    category: "Raw Materials & Milk",
    amount: 1250.5,
    expenseDate: "2026-12-18",
    notes: "Morning dairy delivery",
  });
});

test("validateExpensePayload rejects empty titles, negative/zero amounts, and malformed dates", () => {
  assert.ok("error" in validateExpensePayload({ title: "", category: "Other", amount: 100 }));
  assert.ok("error" in validateExpensePayload({ title: "Rent", category: "Other", amount: 0 }));
  assert.ok("error" in validateExpensePayload({ title: "Rent", category: "Other", amount: -50 }));
  assert.ok(
    "error" in
      validateExpensePayload({
        title: "Rent",
        category: "Other",
        amount: 500,
        expenseDate: "18-12-2026",
      }),
  );
});

test("expenses and analytics permissions allow scoped access without leaking mutations", () => {
  const analyst = { isSystemAdmin: false, permissions: ["analytics"] as any };
  const financeMgr = { isSystemAdmin: false, permissions: ["expenses"] as any };
  const cashier = { isSystemAdmin: false, permissions: ["overview", "orders"] as any };

  assert.equal(hasAnyPermission(analyst, ["expenses", "analytics"]), true);
  assert.equal(hasAnyPermission(analyst, ["expenses"]), false);
  assert.equal(hasAnyPermission(financeMgr, ["expenses"]), true);
  assert.equal(hasAnyPermission(cashier, ["expenses", "analytics"]), false);
});
