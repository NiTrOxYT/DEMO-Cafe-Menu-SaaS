import { Order, Category, MenuItem, RangeKey, CustomDateRange, AnalyticsResult } from "./types";
import { getComparisonWindows, getIndiaDateParts, getOrderDate, isSameDay, makeIndiaDate, parseIndiaDateString } from "./date-utils";
import {
  buildOrderNetRevenueMap,
  calculatePaymentModes,
  calculateRevenueStats,
  getOrderTotal,
  isCompletedOrder,
  isCancelledOrder,
  isClosedUnpaidOrder,
  isActiveOrder,
  isRevenueOrder,
} from "./revenue";
import { calculateCustomerStats } from "./customers";
import { calculateCategoryStats, createCategoryLookup } from "./categories";
import { generateDayTrend, generateHourlyDemand } from "./charts";
import { validateAnalytics } from "./validation";

export function calculateAnalytics(
  orders: Order[],
  categories: Category[],
  menuItems: MenuItem[],
  range: RangeKey,
  customRange?: CustomDateRange
): AnalyticsResult {
  const now = new Date();
  const { year, month, day } = getIndiaDateParts(now);
  const yesterday = makeIndiaDate(year, month, day - 1, false);

  const { currentStart, currentEnd, prevStart, prevEnd, hasComparison } = getComparisonWindows(
    range,
    customRange
  );

  // Compute net revenue per order across full dataset so cross-day session discounts allocate accurately
  const netRevenueMap = buildOrderNetRevenueMap(orders);

  // 1. Scoped Orders for Current Period
  const scopedOrders = orders.filter((order) => {
    const date = getOrderDate(order);
    if (currentStart && date < currentStart) return false;
    if (currentEnd && date > currentEnd) return false;
    return true;
  });

  // 2. Filter Active & Completed
  const activeOrders = scopedOrders.filter(isActiveOrder);
  const completedOrders = scopedOrders.filter(isCompletedOrder);
  const validScopedOrders = scopedOrders.filter(
    (o) => !isCancelledOrder(o) && !isClosedUnpaidOrder(o)
  );

  // 3. Compute Financial Metrics
  const revenueStats = calculateRevenueStats(scopedOrders, netRevenueMap);

  // 4. Today vs Yesterday Revenue & Period-over-period Delta
  const todayRevenue = orders
    .filter((order) => isSameDay(getOrderDate(order), now) && isRevenueOrder(order))
    .reduce((sum, order) => sum + (netRevenueMap.get(order.id) ?? getOrderTotal(order)), 0);

  const yesterdayRevenue = orders
    .filter((order) => isSameDay(getOrderDate(order), yesterday) && isRevenueOrder(order))
    .reduce((sum, order) => sum + (netRevenueMap.get(order.id) ?? getOrderTotal(order)), 0);

  const currentPeriodPaidRevenue = scopedOrders
    .filter((order) => isRevenueOrder(order))
    .reduce((sum, order) => sum + (netRevenueMap.get(order.id) ?? getOrderTotal(order)), 0);

  const prevPeriodPaidRevenue = hasComparison
    ? orders
        .filter((order) => {
          const date = getOrderDate(order);
          if (prevStart && date < prevStart) return false;
          if (prevEnd && date > prevEnd) return false;
          return isRevenueOrder(order);
        })
        .reduce((sum, order) => sum + (netRevenueMap.get(order.id) ?? getOrderTotal(order)), 0)
    : yesterdayRevenue;

  const baseCurrent = hasComparison ? currentPeriodPaidRevenue : todayRevenue;
  const revenueDelta = prevPeriodPaidRevenue > 0
    ? ((baseCurrent - prevPeriodPaidRevenue) / prevPeriodPaidRevenue) * 100
    : baseCurrent > 0
      ? 100
      : 0;

  // 5. Avg Items & Rates
  const categoryLookup = createCategoryLookup(categories, menuItems);
  let totalItemsCount = 0;
  const itemStats: Record<
    string,
    { name: string; category: string; quantity: number; revenue: number; orders: number }
  > = {};
  const tableStats: Record<
    string,
    { table: string; orders: number; revenue: number }
  > = {};
  const statusStats: Record<string, number> = {};

  scopedOrders.forEach((order) => {
    if (!order || typeof order !== "object" || typeof order.id !== "number") {
      if (import.meta.env.DEV) {
        console.warn("Skipping malformed order record:", order);
      }
      return;
    }

    const status = order.status || "unknown";
    statusStats[status] = (statusStats[status] || 0) + 1;

    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) {
      return;
    }

    const isPaid = isRevenueOrder(order);
    const netOrderTotal = netRevenueMap.get(order.id) ?? getOrderTotal(order);

    // Table Stats
    const table =
      String(order.table_number ?? order.tableNumber ?? order.table_id ?? "Walk-in").trim() ||
      "Walk-in";
    tableStats[table] = tableStats[table] || { table, orders: 0, revenue: 0 };
    tableStats[table].orders += 1;
    if (isPaid) {
      tableStats[table].revenue += netOrderTotal;
    }

    const orderItemNames = new Set<string>();
    const items = order.order_items ?? [];
    const sumLineTotals = items.reduce(
      (sum, it) => sum + Number(it?.price ?? 0) * Number(it?.quantity ?? 1),
      0
    );
    const netScale = sumLineTotals > 0 ? netOrderTotal / sumLineTotals : 1;

    items.forEach((item) => {
      if (!item || typeof item !== "object") {
        if (import.meta.env.DEV) {
          console.warn(`Skipping malformed order item in order #${order.id}`, item);
        }
        return;
      }

      const name = (item.item_name || item.name || item.menu_items?.name || "Unknown item").trim();
      const qty = Number(item.quantity ?? 1);
      const price = Number(item.price ?? 0);
      const lineRevenue = price * qty * netScale;

      totalItemsCount += qty;

      itemStats[name] = itemStats[name] || {
        name,
        category: categoryLookup.resolve(item),
        quantity: 0,
        revenue: 0,
        orders: 0,
      };

      itemStats[name].quantity += qty;
      if (isPaid) {
        itemStats[name].revenue += lineRevenue;
      }
      orderItemNames.add(name);
    });

    orderItemNames.forEach((name) => {
      itemStats[name].orders += 1;
    });
  });

  const avgItems = validScopedOrders.length ? totalItemsCount / validScopedOrders.length : 0;
  const completionRate = validScopedOrders.length
    ? (completedOrders.length / validScopedOrders.length) * 100
    : 0;

  // 6. Winners, Tables & Demand
  const allItemStats = Object.values(itemStats);
  const revenueItems = [...allItemStats].sort((a, b) => b.revenue - a.revenue);
  const quantityItems = [...allItemStats].sort((a, b) => b.quantity - a.quantity);
  const itemsByOrder = [...allItemStats].sort(
    (a, b) => b.orders - a.orders || b.quantity - a.quantity || b.revenue - a.revenue
  );
  const topTables = Object.values(tableStats)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  const hourlyDemandRaw = generateHourlyDemand(scopedOrders);
  const peakHour =
    [...hourlyDemandRaw].sort((a, b) => b.orders - a.orders)[0]?.hour || "No peak";

  const dayTrend = generateDayTrend(scopedOrders, range, netRevenueMap, customRange);
  const statusMix = Object.entries(statusStats).map(([name, value]) => ({
    name: name.charAt(0).toUpperCase() + name.slice(1),
    key: name,
    value,
  }));

  const highValueOrders = [...validScopedOrders]
    .sort((a, b) => (netRevenueMap.get(b.id) ?? getOrderTotal(b)) - (netRevenueMap.get(a.id) ?? getOrderTotal(a)))
    .slice(0, 5);

  // 7. Customer Metrics
  const customers = calculateCustomerStats(scopedOrders);

  // 8. Category & Payment Mode Metrics
  const categoryStats = calculateCategoryStats(
    scopedOrders,
    categories,
    menuItems,
    netRevenueMap,
    categoryLookup
  );
  const paymentModes = calculatePaymentModes(scopedOrders, netRevenueMap);

  const result: AnalyticsResult = {
    scopedOrders,
    activeOrders,
    completedOrders,
    revenue: revenueStats.paidRevenue, // legacy alias
    grossRevenue: revenueStats.grossRevenue,
    paidRevenue: revenueStats.paidRevenue,
    pendingRevenue: revenueStats.pendingRevenue,
    cancelledValue: revenueStats.cancelledValue,
    todayRevenue,
    yesterdayRevenue,
    revenueDelta,
    avgOrder: revenueStats.avgOrder,
    avgItems,
    completionRate,
    topItem: revenueItems[0],
    topTables,
    peakHour,
    dayTrend,
    statusMix,
    hourlyDemand: hourlyDemandRaw.filter((h, idx) => idx >= 9 || h.orders > 0),
    revenueItems: revenueItems.slice(0, 8),
    quantityItems: quantityItems.slice(0, 8),
    itemsByOrder,
    highValueOrders,
    customers,
    categories: categoryStats,
    paymentModes,
  };

  // Run validation checks
  validateAnalytics(result);

  return result;
}

export interface ScopedExpenseRecord {
  id: number;
  title: string;
  category: string;
  amount: number;
  expenseDate: string;
  notes: string;
  createdBy: string | null;
  createdAt?: string;
}

/** Scope business expenses to the same IST date window used for gross revenue. */
export function calculateScopedExpenses<T extends ScopedExpenseRecord>(
  expenses: T[],
  range: RangeKey,
  customRange?: CustomDateRange,
): {
  scopedExpenses: T[];
  totalExpenses: number;
  categoryBreakdown: { category: string; amount: number; count: number; percent: number }[];
} {
  const { currentStart, currentEnd } = getComparisonWindows(range, customRange);

  const scopedExpenses = expenses.filter((expense) => {
    const parts = parseIndiaDateString(expense.expenseDate);
    if (!parts) return false;
    // Compare using midday IST so YYYY-MM-DD falls cleanly within [start..end] boundaries
    const midday = new Date(
      `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}T12:00:00+05:30`,
    );
    if (currentStart && midday < currentStart) return false;
    if (currentEnd && midday > currentEnd) return false;
    return true;
  });

  const totalExpenses =
    Math.round(scopedExpenses.reduce((sum, item) => sum + Number(item.amount || 0), 0) * 100) / 100;

  const map = new Map<string, { amount: number; count: number }>();
  for (const item of scopedExpenses) {
    const key = item.category || "Other";
    const cur = map.get(key) || { amount: 0, count: 0 };
    cur.amount += Number(item.amount || 0);
    cur.count += 1;
    map.set(key, cur);
  }

  const categoryBreakdown = Array.from(map.entries())
    .map(([category, stat]) => ({
      category,
      amount: Math.round(stat.amount * 100) / 100,
      count: stat.count,
      percent: totalExpenses > 0 ? Math.round((stat.amount / totalExpenses) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  return { scopedExpenses, totalExpenses, categoryBreakdown };
}
