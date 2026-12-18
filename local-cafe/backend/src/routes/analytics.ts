import { Router, Request, Response } from "express";
import { query } from "../db/index.js";
import { requirePermission } from "../lib/auth.js";

const router = Router();

function getIndiaStartOfDay(offsetDays = 0): Date {
  const now = new Date();
  const istDateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const base = new Date(`${istDateStr}T00:00:00+05:30`);
  if (offsetDays !== 0) {
    base.setUTCDate(base.getUTCDate() + offsetDays);
  }
  return base;
}

function parseIndiaDateParam(value: unknown, endExclusive = false): Date | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (endExclusive) {
    parsed.setUTCDate(parsed.getUTCDate() + 1);
  }
  return parsed;
}

// GET /api/analytics (Admin/Analytics only)
router.get("/analytics", requirePermission("analytics"), async (req: Request, res: Response) => {
  try {
    const { range = "all", startDate: startParam, endDate: endParam } = req.query;
    let startDate: Date | null = null;
    let endDate: Date | null = null;

    if (range === "today") {
      startDate = getIndiaStartOfDay(0);
    } else if (range === "yesterday") {
      startDate = getIndiaStartOfDay(-1);
      endDate = getIndiaStartOfDay(0);
    } else if (range === "7d") {
      startDate = getIndiaStartOfDay(-6);
    } else if (range === "30d") {
      startDate = getIndiaStartOfDay(-29);
    } else if (range === "thisMonth") {
      const todayStr = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
      }).format(new Date());
      startDate = new Date(`${todayStr}-01T00:00:00+05:30`);
    } else if (range === "prevMonth") {
      const todayParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
      }).format(new Date());
      const [yStr, mStr] = todayParts.split("-");
      const y = Number(yStr);
      const m = Number(mStr);
      const prevYear = m === 1 ? y - 1 : y;
      const prevMonth = m === 1 ? 12 : m - 1;
      startDate = new Date(`${prevYear}-${String(prevMonth).padStart(2, "0")}-01T00:00:00+05:30`);
      endDate = new Date(`${yStr}-${mStr}-01T00:00:00+05:30`);
    } else if (range === "custom") {
      startDate = parseIndiaDateParam(startParam, false);
      endDate = parseIndiaDateParam(endParam, true);
      if (startDate && endDate && startDate >= endDate) {
        const swapStart = parseIndiaDateParam(endParam, false);
        const swapEnd = parseIndiaDateParam(startParam, true);
        startDate = swapStart;
        endDate = swapEnd;
      }
    }

    const conditions: string[] = [];
    const values: any[] = [];
    if (startDate) {
      values.push(startDate.toISOString());
      conditions.push(`o.created_at >= $${values.length}`);
    }
    if (endDate) {
      values.push(endDate.toISOString());
      conditions.push(`o.created_at < $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const effectiveOrdersCte = `
      WITH scoped_orders AS (
        SELECT
          o.id,
          o.session_id,
          o.total,
          o.status,
          o.created_at,
          (o.is_paid OR COALESCE(s.is_paid, FALSE)) AS effective_paid,
          (o.status != 'cancelled' AND NOT (o.is_paid OR COALESCE(s.is_paid, FALSE)) AND s.status = 'closed') AS closed_unpaid,
          COALESCE(s.manual_discount, 0) AS session_manual_discount,
          SUM(CASE WHEN o.status != 'cancelled' THEN o.total ELSE 0 END) OVER (PARTITION BY o.session_id) AS session_orders_total
        FROM orders o
        LEFT JOIN table_sessions s ON o.session_id = s.id
        ${whereClause}
      ),
      net_orders AS (
        SELECT
          *,
          CASE
            WHEN status = 'cancelled' OR closed_unpaid THEN 0
            WHEN session_id IS NOT NULL AND session_manual_discount > 0 AND session_orders_total > 0
              THEN GREATEST(0, total - (session_manual_discount * (total / session_orders_total)))
            ELSE total
          END AS net_total
        FROM scoped_orders
      )
    `;

    // 1. Overall stats (revenue excludes cancelled & abandoned closed-unpaid orders, and accounts for session discounts)
    const statsSql = `
      ${effectiveOrdersCte}
      SELECT
        COALESCE(SUM(net_total) FILTER (WHERE status != 'cancelled' AND NOT closed_unpaid), 0) AS "totalRevenue",
        COALESCE(COUNT(*) FILTER (WHERE status != 'cancelled' AND NOT closed_unpaid), 0) AS "totalOrders",
        COALESCE(AVG(net_total) FILTER (WHERE status != 'cancelled' AND NOT closed_unpaid), 0) AS "averageOrderValue",
        COALESCE(COUNT(*) FILTER (WHERE status = 'completed' OR (status = 'served' AND effective_paid)), 0) AS "completedOrders",
        COALESCE(COUNT(*) FILTER (WHERE status = 'cancelled'), 0) AS "cancelledOrders"
      FROM net_orders
    `;
    const statsRes = await query(statsSql, values);
    const stats = statsRes.rows[0];

    // 2. Orders by Status
    const statusSql = `
      SELECT o.status, count(*) AS count
      FROM orders o
      ${whereClause}
      GROUP BY o.status
    `;
    const statusRes = await query(statusSql, values);

    // 3. Top Selling Items
    const topItemsSql = `
      ${effectiveOrdersCte}
      SELECT 
        oi.item_name AS name,
        SUM(oi.quantity) AS "quantitySold",
        SUM(oi.quantity * oi.price) AS "totalSales"
      FROM order_items oi
      JOIN net_orders no ON oi.order_id = no.id
      WHERE no.status != 'cancelled' AND NOT no.closed_unpaid
      GROUP BY oi.item_name
      ORDER BY "quantitySold" DESC
      LIMIT 10
    `;
    const topItemsRes = await query(topItemsSql, values);

    // 4. Hourly distribution (Asia/Kolkata local hour)
    const hourlySql = `
      ${effectiveOrdersCte}
      SELECT 
        EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Asia/Kolkata')) AS hour,
        COUNT(*) AS count,
        COALESCE(SUM(net_total), 0) AS revenue
      FROM net_orders
      WHERE status != 'cancelled' AND NOT closed_unpaid
      GROUP BY hour
      ORDER BY hour ASC
    `;
    const hourlyRes = await query(hourlySql, values);

    // 4b. Scoped Business Expenses (IST calendar date boundaries)
    const expConditions: string[] = [];
    const expValues: string[] = [];
    if (startDate) {
      expValues.push(
        new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(startDate),
      );
      expConditions.push(`expense_date >= $${expValues.length}::date`);
    }
    if (endDate) {
      const endInclusive = new Date(endDate.getTime() - 1);
      expValues.push(
        new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(endInclusive),
      );
      expConditions.push(`expense_date <= $${expValues.length}::date`);
    }
    const expWhere = expConditions.length > 0 ? `WHERE ${expConditions.join(" AND ")}` : "";
    const expRes = await query(
      `SELECT COALESCE(SUM(amount), 0) AS "totalExpenses" FROM business_expenses ${expWhere}`,
      expValues,
    );
    const totalExpenses = Number(expRes.rows[0]?.totalExpenses || 0);
    const totalRevenue = Number(stats.totalRevenue);

    res.json({
      summary: {
        totalRevenue,
        totalExpenses,
        netRevenue: Math.round((totalRevenue - totalExpenses) * 100) / 100,
        totalOrders: Number(stats.totalOrders),
        averageOrderValue: Number(stats.averageOrderValue),
        completedOrders: Number(stats.completedOrders),
        cancelledOrders: Number(stats.cancelledOrders),
      },
      ordersByStatus: statusRes.rows.map((r) => ({ status: r.status, count: Number(r.count) })),
      topItems: topItemsRes.rows.map((r) => ({
        name: r.name,
        quantitySold: Number(r.quantitySold),
        totalSales: Number(r.totalSales),
      })),
      hourlyDistribution: hourlyRes.rows.map((r) => ({
        hour: Number(r.hour),
        orders: Number(r.count),
        revenue: Number(r.revenue),
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load analytics", details: err.message });
  }
});

export default router;

