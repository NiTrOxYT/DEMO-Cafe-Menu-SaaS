import { Order, RangeKey } from "./types";

const CAFE_TIMEZONE = "Asia/Kolkata";

export function getOrderDate(order: Order): Date {
  const raw = order.created_at ?? order.createdAt;
  const date = raw ? new Date(raw) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

export function getIndiaDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CAFE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const getNum = (type: string) => {
    const val = Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Number.isFinite(val) ? val : 0;
  };
  const rawHour = getNum("hour");
  return {
    year: getNum("year"),
    month: getNum("month"),
    day: getNum("day"),
    hour: rawHour === 24 ? 0 : rawHour,
  };
}

export function makeIndiaDate(
  year: number,
  month1Based: number,
  day: number,
  endOfDay = false
): Date {
  // Normalize overflow/underflow via UTC calendar math
  const utc = new Date(Date.UTC(year, month1Based - 1, day));
  const yyyy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return new Date(`${yyyy}-${mm}-${dd}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+05:30`);
}

export function formatDateKey(date: Date): string {
  const { year, month, day } = getIndiaDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function shortDate(date: Date): string {
  return date.toLocaleDateString("en-IN", {
    timeZone: CAFE_TIMEZONE,
    day: "numeric",
    month: "short",
  });
}

export function isSameDay(a: Date, b: Date): boolean {
  return formatDateKey(a) === formatDateKey(b);
}

export function getComparisonWindows(range: RangeKey): {
  currentStart: Date | null;
  currentEnd: Date | null;
  prevStart: Date | null;
  prevEnd: Date | null;
  hasComparison: boolean;
} {
  const now = new Date();
  const { year, month, day } = getIndiaDateParts(now);
  const startOfToday = makeIndiaDate(year, month, day, false);
  const startOfYesterday = makeIndiaDate(year, month, day - 1, false);

  if (range === "today") {
    return {
      currentStart: startOfToday,
      currentEnd: now,
      prevStart: startOfYesterday,
      prevEnd: new Date(startOfYesterday.getTime() + (now.getTime() - startOfToday.getTime())),
      hasComparison: true,
    };
  }
  if (range === "yesterday") {
    return {
      currentStart: startOfYesterday,
      currentEnd: makeIndiaDate(year, month, day - 1, true),
      prevStart: makeIndiaDate(year, month, day - 2, false),
      prevEnd: makeIndiaDate(year, month, day - 2, true),
      hasComparison: true,
    };
  }
  if (range === "7d") {
    return {
      currentStart: makeIndiaDate(year, month, day - 6, false),
      currentEnd: now,
      prevStart: makeIndiaDate(year, month, day - 13, false),
      prevEnd: makeIndiaDate(year, month, day - 7, true),
      hasComparison: true,
    };
  }
  if (range === "30d") {
    return {
      currentStart: makeIndiaDate(year, month, day - 29, false),
      currentEnd: now,
      prevStart: makeIndiaDate(year, month, day - 59, false),
      prevEnd: makeIndiaDate(year, month, day - 30, true),
      hasComparison: true,
    };
  }
  if (range === "thisMonth") {
    const prevMonthEndDay = 0; // day 0 of current month = last day of previous month
    return {
      currentStart: makeIndiaDate(year, month, 1, false),
      currentEnd: now,
      prevStart: makeIndiaDate(year, month - 1, 1, false),
      prevEnd: makeIndiaDate(year, month, prevMonthEndDay, true),
      hasComparison: true,
    };
  }
  if (range === "prevMonth") {
    return {
      currentStart: makeIndiaDate(year, month - 1, 1, false),
      currentEnd: makeIndiaDate(year, month, 0, true),
      prevStart: makeIndiaDate(year, month - 2, 1, false),
      prevEnd: makeIndiaDate(year, month - 1, 0, true),
      hasComparison: true,
    };
  }

  return {
    currentStart: null,
    currentEnd: null,
    prevStart: null,
    prevEnd: null,
    hasComparison: false,
  };
}
