import { Order, RangeKey, CustomDateRange } from "./types";

const CAFE_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 19_800_000; // Fixed UTC+05:30 offset (India has no DST)

const SHORT_DATE_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: CAFE_TIMEZONE,
  day: "numeric",
  month: "short",
});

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
  const ms = date.getTime();
  const ist = new Date((Number.isFinite(ms) ? ms : Date.now()) + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
    hour: ist.getUTCHours(),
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
  return SHORT_DATE_FMT.format(date);
}

export function isSameDay(a: Date, b: Date): boolean {
  return formatDateKey(a) === formatDateKey(b);
}

export function parseIndiaDateString(dateStr?: string): {
  year: number;
  month: number;
  day: number;
} | null {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function normalizeCustomRangeParts(customRange?: CustomDateRange): {
  from: { year: number; month: number; day: number } | null;
  to: { year: number; month: number; day: number } | null;
} {
  let from = parseIndiaDateString(customRange?.from);
  let to = parseIndiaDateString(customRange?.to);
  if (from && to) {
    const fromMs = makeIndiaDate(from.year, from.month, from.day, false).getTime();
    const toMs = makeIndiaDate(to.year, to.month, to.day, false).getTime();
    if (fromMs > toMs) {
      [from, to] = [to, from];
    }
  }
  return { from, to };
}

export function getComparisonWindows(
  range: RangeKey,
  customRange?: CustomDateRange
): {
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
  if (range === "custom") {
    const { from, to } = normalizeCustomRangeParts(customRange);
    const currentStart = from ? makeIndiaDate(from.year, from.month, from.day, false) : null;
    const currentEnd = to ? makeIndiaDate(to.year, to.month, to.day, true) : null;
    if (from && to && currentStart && currentEnd) {
      const toMidnight = makeIndiaDate(to.year, to.month, to.day, false);
      const spanDays = Math.max(
        1,
        Math.round((toMidnight.getTime() - currentStart.getTime()) / (24 * 60 * 60 * 1000)) + 1
      );
      return {
        currentStart,
        currentEnd,
        prevStart: makeIndiaDate(from.year, from.month, from.day - spanDays, false),
        prevEnd: makeIndiaDate(from.year, from.month, from.day - 1, true),
        hasComparison: true,
      };
    }
    return {
      currentStart,
      currentEnd,
      prevStart: null,
      prevEnd: null,
      hasComparison: false,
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
