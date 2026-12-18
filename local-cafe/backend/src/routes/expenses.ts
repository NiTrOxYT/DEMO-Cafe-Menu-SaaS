import { Router, Request, Response } from "express";
import { query } from "../db/index.js";
import { requirePermission } from "../lib/auth.js";

const router = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayIndiaDateString(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Validate and normalize a new expense payload before persistence. */
export function validateExpensePayload(body: Record<string, unknown>) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const category = typeof body.category === "string" ? body.category.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const rawDate =
    typeof body.expenseDate === "string" && body.expenseDate.trim()
      ? body.expenseDate.trim()
      : todayIndiaDateString();
  const amount = Number(body.amount);

  if (!title || title.length > 120) {
    return { error: "Expense title is required (max 120 characters)." } as const;
  }
  if (!category || category.length > 60) {
    return { error: "Expense category is required (max 60 characters)." } as const;
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return { error: "Expense amount must be a positive number." } as const;
  }
  if (!DATE_RE.test(rawDate) || Number.isNaN(new Date(`${rawDate}T00:00:00Z`).getTime())) {
    return { error: "Expense date must use YYYY-MM-DD format." } as const;
  }
  if (notes.length > 500) {
    return { error: "Notes must be 500 characters or less." } as const;
  }

  return {
    data: {
      title,
      category,
      amount: Math.round(amount * 100) / 100,
      expenseDate: rawDate,
      notes,
    },
  } as const;
}

function mapExpenseRow(row: any) {
  return {
    id: Number(row.id),
    title: String(row.title || ""),
    category: String(row.category || "Other"),
    amount: Number(row.amount || 0),
    expenseDate: String(row.expenseDate || row.expense_date || ""),
    notes: String(row.notes || ""),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: row.created_at,
  };
}

// GET /api/expenses (Expenses or Analytics operators)
router.get("/expenses", requirePermission("expenses", "analytics"), async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, category } = req.query;
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (typeof startDate === "string" && DATE_RE.test(startDate.trim())) {
      values.push(startDate.trim());
      conditions.push(`expense_date >= $${values.length}::date`);
    }
    if (typeof endDate === "string" && DATE_RE.test(endDate.trim())) {
      values.push(endDate.trim());
      conditions.push(`expense_date <= $${values.length}::date`);
    }
    if (typeof category === "string" && category.trim() && category.trim().toLowerCase() !== "all") {
      values.push(category.trim());
      conditions.push(`LOWER(category) = LOWER($${values.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const listRes = await query(
      `SELECT id, title, category, amount, TO_CHAR(expense_date, 'YYYY-MM-DD') AS "expenseDate", notes, created_by, created_at
       FROM business_expenses
       ${whereClause}
       ORDER BY expense_date DESC, id DESC`,
      values,
    );

    const expenses = listRes.rows.map(mapExpenseRow);
    const totalExpenses = Math.round(expenses.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;

    res.json({ expenses, totalExpenses });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load expenses", details: err.message });
  }
});

// POST /api/expenses (Admin with expenses permission)
router.post("/expenses", requirePermission("expenses"), async (req: Request, res: Response) => {
  try {
    const parsed = validateExpensePayload(req.body || {});
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const createdBy = (req as any).admin?.email || null;
    const { title, category, amount, expenseDate, notes } = parsed.data;
    const insertRes = await query(
      `INSERT INTO business_expenses (title, category, amount, expense_date, notes, created_by)
       VALUES ($1, $2, $3, $4::date, $5, $6)
       RETURNING id, title, category, amount, TO_CHAR(expense_date, 'YYYY-MM-DD') AS "expenseDate", notes, created_by, created_at`,
      [title, category, amount, expenseDate, notes, createdBy],
    );

    res.status(201).json({ expense: mapExpenseRow(insertRes.rows[0]) });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to record expense", details: err.message });
  }
});

// DELETE /api/expenses/:id (Admin with expenses permission)
router.delete("/expenses/:id", requirePermission("expenses"), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid expense id." });
      return;
    }

    const delRes = await query("DELETE FROM business_expenses WHERE id = $1 RETURNING id", [id]);
    if (delRes.rows.length === 0) {
      res.status(404).json({ error: "Expense not found." });
      return;
    }

    res.json({ success: true, id });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete expense", details: err.message });
  }
});

export default router;
