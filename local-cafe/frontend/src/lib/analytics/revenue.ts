import { Order, PaymentModeStat, RevenueStats } from "./types";

export function getOrderTotal(order: Order): number {
  const totalVal = order.total ?? order.total_amount ?? order.totalAmount ?? 0;
  const n = Number(totalVal);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Sums Total Bill across all non-cancelled orders (paid + unpaid) matching a day predicate.
 */
export function calculateDaySellTotal(
  orders: Order[],
  isTargetDay: (order: Order) => boolean
): number {
  return orders
    .filter((o) => !isCancelledOrder(o) && isTargetDay(o))
    .reduce((sum, o) => sum + Math.max(0, getOrderTotal(o)), 0);
}

export function isOrderPaid(order: Order): boolean {
  return order.is_paid === true || order.session_is_paid === true;
}

export function isCancelledOrder(order: Order): boolean {
  return order.status === "cancelled";
}

export function isClosedUnpaidOrder(order: Order): boolean {
  if (isCancelledOrder(order)) return false;
  if (isOrderPaid(order)) return false;
  return order.session_status === "closed";
}

export function isCompletedOrder(order: Order): boolean {
  if (isCancelledOrder(order)) return false;
  if (order.status === "completed") return true;
  return order.status === "served" && (isOrderPaid(order) || order.session_status === "finished");
}

export function isRevenueOrder(order: Order): boolean {
  if (isCancelledOrder(order)) return false;
  return isOrderPaid(order) || order.status === "completed";
}

export function getOrderPaymentMode(order: Order): string {
  if (isCancelledOrder(order)) return "Cancelled";
  if (!isRevenueOrder(order)) return "Unpaid";
  const raw = String(order.session_payment_method || order.invoice_payment_method || "").trim();
  if (/^upi$/i.test(raw)) return "UPI";
  if (/^cash$/i.test(raw)) return "Cash";
  return raw || "Unspecified";
}

export function calculatePaymentModes(
  orders: Order[],
  netRevenueMap: Map<number, number> = buildOrderNetRevenueMap(orders),
): PaymentModeStat[] {
  const buckets = new Map<string, { orders: number; revenue: number }>([
    ["Cash", { orders: 0, revenue: 0 }],
    ["UPI", { orders: 0, revenue: 0 }],
  ]);

  let paidTotal = 0;

  for (const order of orders) {
    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) continue;
    const mode = getOrderPaymentMode(order);
    const amount = netRevenueMap.get(order.id) ?? getOrderTotal(order);
    const entry = buckets.get(mode) ?? { orders: 0, revenue: 0 };
    entry.orders += 1;
    entry.revenue += amount;
    buckets.set(mode, entry);
    if (mode !== "Unpaid") {
      paidTotal += amount;
    }
  }

  return Array.from(buckets.entries()).map(([mode, stat]) => ({
    mode,
    orders: stat.orders,
    revenue: Math.round(stat.revenue * 100) / 100,
    percent:
      mode === "Unpaid" || paidTotal <= 0
        ? 0
        : Math.round((stat.revenue / paidTotal) * 1000) / 10,
  }));
}

export function isActiveOrder(order: Order): boolean {
  if (isCancelledOrder(order) || isClosedUnpaidOrder(order) || isCompletedOrder(order)) {
    return false;
  }
  return ["pending", "accepted", "preparing", "ready", "served"].includes(order.status || "");
}

/**
 * Computes net revenue per order after allocating any session-level manual_discount
 * proportionally across non-cancelled, non-abandoned orders in that session.
 */
export function buildOrderNetRevenueMap(orders: Order[]): Map<number, number> {
  const map = new Map<number, number>();
  const sessionGroups = new Map<number, { orders: Order[]; totalSum: number; manualDiscount: number }>();

  for (const order of orders) {
    const rawTotal = Math.max(0, getOrderTotal(order));
    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) {
      map.set(order.id, 0);
      continue;
    }

    const sid = order.session_id;
    const sessDiscount = Math.max(0, Number(order.session_manual_discount ?? 0) || 0);
    if (sid && sessDiscount > 0) {
      let group = sessionGroups.get(sid);
      if (!group) {
        group = { orders: [], totalSum: 0, manualDiscount: sessDiscount };
        sessionGroups.set(sid, group);
      }
      group.orders.push(order);
      group.totalSum += rawTotal;
      group.manualDiscount = Math.max(group.manualDiscount, sessDiscount);
    } else {
      map.set(order.id, rawTotal);
    }
  }

  for (const group of sessionGroups.values()) {
    const netFactor =
      group.totalSum > 0 ? Math.max(0, group.totalSum - group.manualDiscount) / group.totalSum : 0;
    for (const order of group.orders) {
      map.set(order.id, Math.max(0, getOrderTotal(order)) * netFactor);
    }
  }

  return map;
}

export function calculateRevenueStats(
  orders: Order[],
  netRevenueMap: Map<number, number> = buildOrderNetRevenueMap(orders)
): RevenueStats {
  let grossRevenue = 0;
  let paidRevenue = 0;
  let pendingRevenue = 0;
  let cancelledValue = 0;
  let paidOrdersCount = 0;

  orders.forEach((order) => {
    const rawAmount = getOrderTotal(order);

    if (isCancelledOrder(order)) {
      cancelledValue += rawAmount;
      return;
    }

    if (isClosedUnpaidOrder(order)) {
      // Abandoned / closed-without-paying sessions are excluded from active/gross revenue
      return;
    }

    const netAmount = netRevenueMap.get(order.id) ?? rawAmount;
    grossRevenue += netAmount;
    if (isRevenueOrder(order)) {
      paidRevenue += netAmount;
      paidOrdersCount += 1;
    } else {
      pendingRevenue += netAmount;
    }
  });

  const avgOrder = paidOrdersCount > 0 ? paidRevenue / paidOrdersCount : 0;

  return {
    grossRevenue,
    paidRevenue,
    pendingRevenue,
    cancelledValue,
    avgOrder,
  };
}
