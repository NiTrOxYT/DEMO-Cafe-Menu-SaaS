import { Order, RangeKey, CustomDateRange, ChartDayTrend, ChartHourlyDemand } from "./types";
import {
  getOrderDate,
  getIndiaDateParts,
  makeIndiaDate,
  formatDateKey,
  shortDate,
  normalizeCustomRangeParts,
} from "./date-utils";
import {
  getOrderTotal,
  isCancelledOrder,
  isClosedUnpaidOrder,
  isRevenueOrder,
  buildOrderNetRevenueMap,
} from "./revenue";

export function generateDayTrend(
  orders: Order[],
  range: RangeKey,
  netRevenueMap: Map<number, number> = buildOrderNetRevenueMap(orders),
  customRange?: CustomDateRange
): ChartDayTrend[] {
  const now = new Date();
  const { year, month, day } = getIndiaDateParts(now);
  const dayStats: Record<
    string,
    { label: string; revenue: number; orders: number }
  > = {};

  let daysToShow = 7;
  let startYear = year;
  let startMonth = month;
  let startDay = day - 6;

  if (range === "today") {
    daysToShow = 1;
    startDay = day;
  } else if (range === "yesterday") {
    daysToShow = 1;
    startDay = day - 1;
  } else if (range === "7d") {
    daysToShow = 7;
    startDay = day - 6;
  } else if (range === "30d") {
    daysToShow = 30;
    startDay = day - 29;
  } else if (range === "thisMonth") {
    daysToShow = day;
    startDay = 1;
  } else if (range === "prevMonth") {
    const prevMonthEnd = makeIndiaDate(year, month, 0, false);
    const prevParts = getIndiaDateParts(prevMonthEnd);
    startYear = prevParts.year;
    startMonth = prevParts.month;
    startDay = 1;
    daysToShow = prevParts.day;
  } else if (range === "custom") {
    const { from, to } = normalizeCustomRangeParts(customRange);
    const validDates = orders
      .filter((o) => !isCancelledOrder(o) && !isClosedUnpaidOrder(o))
      .map((o) => getOrderDate(o));
    let minDate = makeIndiaDate(year, month, day, false);
    if (from) {
      minDate = makeIndiaDate(from.year, from.month, from.day, false);
    } else if (validDates.length > 0) {
      minDate = validDates.reduce((a, b) => (a < b ? a : b));
    }
    let maxDate = makeIndiaDate(year, month, day, false);
    if (to) {
      maxDate = makeIndiaDate(to.year, to.month, to.day, false);
    } else if (validDates.length > 0) {
      const latestOrder = validDates.reduce((a, b) => (a > b ? a : b));
      if (latestOrder > maxDate) maxDate = latestOrder;
    }
    const minParts = getIndiaDateParts(minDate);
    const maxParts = getIndiaDateParts(maxDate);
    startYear = minParts.year;
    startMonth = minParts.month;
    startDay = minParts.day;
    const minMidnight = makeIndiaDate(startYear, startMonth, startDay, false);
    const maxMidnight = makeIndiaDate(maxParts.year, maxParts.month, maxParts.day, false);
    daysToShow = Math.max(
      1,
      Math.round((maxMidnight.getTime() - minMidnight.getTime()) / (24 * 60 * 60 * 1000)) + 1
    );
  } else {
    // all: span from earliest active/valid order date (at least 14 days) up to today
    const validDates = orders
      .filter((o) => !isCancelledOrder(o) && !isClosedUnpaidOrder(o))
      .map((o) => getOrderDate(o));
    const defaultStart = makeIndiaDate(year, month, day - 13, false);
    let minDate = defaultStart;
    for (const d of validDates) {
      if (d < minDate) minDate = d;
    }
    const minParts = getIndiaDateParts(minDate);
    startYear = minParts.year;
    startMonth = minParts.month;
    startDay = minParts.day;
    const minMidnight = makeIndiaDate(startYear, startMonth, startDay, false);
    const todayMidnight = makeIndiaDate(year, month, day, false);
    daysToShow = Math.max(
      1,
      Math.round((todayMidnight.getTime() - minMidnight.getTime()) / (24 * 60 * 60 * 1000)) + 1
    );
  }

  for (let i = 0; i < daysToShow; i++) {
    const date = makeIndiaDate(startYear, startMonth, startDay + i, false);
    dayStats[formatDateKey(date)] = {
      label: shortDate(date),
      revenue: 0,
      orders: 0,
    };
  }

  orders.forEach((order) => {
    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) return;

    const dateKey = formatDateKey(getOrderDate(order));
    if (dayStats[dateKey]) {
      if (isRevenueOrder(order)) {
        dayStats[dateKey].revenue += netRevenueMap.get(order.id) ?? getOrderTotal(order);
      }
      dayStats[dateKey].orders += 1;
    }
  });

  return Object.values(dayStats);
}

export function generateHourlyDemand(orders: Order[]): ChartHourlyDemand[] {
  const hourStats: Record<string, number> = {};

  // Initialize all 24 hours to handle zero-value intervals
  for (let h = 0; h < 24; h++) {
    const hrStr = `${h.toString().padStart(2, "0")}:00`;
    hourStats[hrStr] = 0;
  }

  orders.forEach((order) => {
    if (isCancelledOrder(order) || isClosedUnpaidOrder(order)) return;
    const { hour } = getIndiaDateParts(getOrderDate(order));
    const hrStr = `${hour.toString().padStart(2, "0")}:00`;
    hourStats[hrStr] += 1;
  });

  return Object.entries(hourStats)
    .map(([hour, count]) => ({
      hour,
      orders: count,
    }))
    .sort((a, b) => a.hour.localeCompare(b.hour));
}
