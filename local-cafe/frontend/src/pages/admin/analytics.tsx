import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowUpRight,
  BadgeIndianRupee,
  Calendar,
  Clock3,
  Crown,
  Download,
  Loader2,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Table2,
  Timer,
  TrendingDown,
  Utensils,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { joinAdminRoom, onOrderCreated, onOrderUpdated, onOrderStatusChanged } from "@/lib/socket";
import { BusinessExpense, getOrderDisplayNumber, listExpenses } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { downloadXlsxWorkbook, ExcelCellValue } from "@/lib/excel";

import {
  RangeKey,
  Order,
  Category,
  MenuItem,
  AnalyticsResult,
} from "@/lib/analytics/types";
import { AnalyticsRawData, AnalyticsService } from "@/lib/analytics/service";
import { calculateAnalytics, calculateScopedExpenses } from "@/lib/analytics/calculations";
import { createCategoryLookup } from "@/lib/analytics/categories";
import { formatDateKey, getIndiaDateParts, getOrderDate, makeIndiaDate } from "@/lib/analytics/date-utils";
import {
  buildOrderNetRevenueMap,
  getOrderPaymentMode,
  getOrderPaymentSplit,
  getOrderTotal,
  isCancelledOrder,
  isClosedUnpaidOrder,
  isRevenueOrder,
} from "@/lib/analytics/revenue";

const STATUS_COLORS: Record<string, string> = {
  pending: "#D97706",
  accepted: "#8B5CF6",
  preparing: "#2563EB",
  ready: "#059669",
  served: "#B58428",
  completed: "#0D9488",
  cancelled: "#DC2626",
};

const RANGE_LABELS: Record<RangeKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  "7d": "7D",
  "30d": "30D",
  thisMonth: "This Month",
  prevMonth: "Previous Month",
  all: "All",
  custom: "Custom",
};

const ANALYTICS_READ_TIMEOUT_MS = 6000;

function getTableLabel(order: Order) {
  return String(order.table_number ?? order.tableNumber ?? order.table_id ?? "Walk-in").trim() || "Walk-in";
}

function formatTableDisplay(table: string) {
  const cleaned = table.trim();
  return /^\d+$/.test(cleaned) ? `Table ${cleaned}` : cleaned;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatCompact(value: number) {
  return new Intl.NumberFormat("en-IN", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function EmptyState() {
  return (
    <div className="border border-dashed border-border bg-card/70 rounded-lg px-6 py-14 text-center">
      <Sparkles className="mx-auto h-8 w-8 text-secondary" />
      <h3 className="mt-3 text-lg font-serif font-semibold">
        No orders in this window
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Analytics will populate automatically as orders come in.
      </p>
    </div>
  );
}

export default function AnalyticsPage({ isActive = true }: { isActive?: boolean } = {}) {
  const queryClient = useQueryClient();
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const dirtyWhileInactiveRef = useRef(false);
  const [rawData, setRawData] = useState<AnalyticsRawData | null>(null);
  const [expenses, setExpenses] = useState<BusinessExpense[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>("7d");
  const todayStr = useMemo(() => formatDateKey(new Date()), []);
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const { year, month, day } = getIndiaDateParts(new Date());
    return formatDateKey(makeIndiaDate(year, month, day - 6, false));
  });
  const [customTo, setCustomTo] = useState<string>(() => formatDateKey(new Date()));
  const [selectedItemCategory, setSelectedItemCategory] = useState<string>("");

  useEffect(() => {
    loadData(false);
  }, []);

  useEffect(() => {
    if (isActive) {
      if (dirtyWhileInactiveRef.current) {
        dirtyWhileInactiveRef.current = false;
        void loadData(true, false);
      } else {
        void listExpenses()
          .then((res) => setExpenses(res.expenses || []))
          .catch(() => {});
      }
    }
  }, [isActive]);

  useEffect(() => {
    joinAdminRoom();
    const handleLiveOrderChange = () => {
      if (isActiveRef.current) {
        void loadData(true, false);
      } else {
        dirtyWhileInactiveRef.current = true;
      }
    };
    const unsub1 = onOrderCreated(handleLiveOrderChange);
    const unsub2 = onOrderUpdated(handleLiveOrderChange);
    const unsub3 = onOrderStatusChanged(handleLiveOrderChange);

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, []);

  async function loadData(background = false, forceRefresh = false) {
    if (background || rawData) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);
    try {
      const [fetched, expRes] = await Promise.all([
        AnalyticsService.fetchRawData(
          undefined,
          undefined,
          queryClient,
          forceRefresh,
        ),
        listExpenses().catch(() => ({ expenses: [] as BusinessExpense[], totalExpenses: 0 })),
      ]);
      setRawData(fetched);
      setExpenses(expRes.expenses || []);
    } catch (err: any) {
      console.error("Failed to load analytics:", err);
      setError(err?.message || "Failed to load analytics data.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }

  const report = useMemo<AnalyticsResult | null>(() => {
    if (!rawData) return null;
    const t0 = performance.now();
    const result = calculateAnalytics(
      rawData.orders,
      rawData.categories,
      rawData.menuItems,
      range,
      range === "custom" ? { from: customFrom || undefined, to: customTo || undefined } : undefined
    );
    return {
      ...result,
      fetchTimeMs: rawData.fetchTimeMs,
      calcTimeMs: Math.round(performance.now() - t0),
      processedCount: result.scopedOrders.length,
    };
  }, [rawData, range, customFrom, customTo]);

  const { scopedExpenses, totalExpenses } = useMemo(
    () =>
      calculateScopedExpenses(
        expenses,
        range,
        range === "custom" ? { from: customFrom || undefined, to: customTo || undefined } : undefined,
      ),
    [expenses, range, customFrom, customTo],
  );

  const categoriesByOrderCount = useMemo(() => {
    if (!report) return [];
    return [...report.categories].sort(
      (a, b) =>
        b.ordersCount - a.ordersCount ||
        (b.itemsCount ?? 0) - (a.itemsCount ?? 0) ||
        b.revenue - a.revenue
    );
  }, [report]);

  const activeItemCategory = useMemo(() => {
    if (selectedItemCategory === "ALL") return "ALL";
    if (selectedItemCategory && categoriesByOrderCount.some((c) => c.name === selectedItemCategory)) {
      return selectedItemCategory;
    }
    return categoriesByOrderCount[0]?.name || "ALL";
  }, [selectedItemCategory, categoriesByOrderCount]);

  const rankedItemsInCategory = useMemo(() => {
    const all = report?.itemsByOrder ?? [];
    if (activeItemCategory === "ALL") return all;
    return all.filter((item) => (item.category || "Other") === activeItemCategory);
  }, [report, activeItemCategory]);

  if (isLoading && !report) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="border border-destructive/30 bg-destructive/10 rounded-lg p-6 text-center space-y-3">
        <p className="text-sm text-destructive font-medium">{error}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => loadData(false)}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Retry
        </Button>
      </div>
    );
  }

  if (!report) {
    return <EmptyState />;
  }

  const analytics = report;
  const revenueDelta = report.revenueDelta;
  const cashStat = analytics.paymentModes.find((m) => m.mode === "Cash");
  const upiStat = analytics.paymentModes.find((m) => m.mode === "UPI");
  const netIncomeAfterExpenses = Math.round((analytics.grossRevenue - totalExpenses) * 100) / 100;

  function handleExportExcel() {
    const netMap = buildOrderNetRevenueMap(analytics.scopedOrders);
    const categoryLookup = createCategoryLookup(rawData?.categories ?? [], rawData?.menuItems ?? []);
    const round2 = (n: number) => Math.round(n * 100) / 100;

    const pad2 = (n: number) => String(n).padStart(2, "0");
    const getIstMeta = (dt: Date) => {
      const { year, month, day } = getIndiaDateParts(dt);
      const isoDate = `${year}-${pad2(month + 1)}-${pad2(day)}`;
      const isoMonth = `${year}-${pad2(month + 1)}`;
      const weekday = dt.toLocaleDateString("en-US", { timeZone: "Asia/Kolkata", weekday: "short" });
      const time24 = dt.toLocaleTimeString("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      const hour = Number(time24.split(":")[0] || 0) % 24;
      const shift =
        hour < 12
          ? "Morning (Before 12)"
          : hour < 16
            ? "Afternoon (12-16)"
            : hour < 20
              ? "Evening (16-20)"
              : "Night (20+)";
      return { isoDate, isoMonth, weekday, time24, hour, shift };
    };

    const istDate = formatDateKey(new Date());
    const rangeLabel =
      range === "custom"
        ? `Custom (${customFrom || "Start"} to ${customTo || "Today"})`
        : RANGE_LABELS[range];

    const summaryRows: ExcelCellValue[][] = [
      ["Metric", "Value", "Notes"],
      ["Report Range", rangeLabel, ""],
      [
        "Exported At (IST)",
        new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        "",
      ],
      ["Gross Revenue (INR)", round2(analytics.grossRevenue), "Excludes cancelled & closed unpaid"],
      ["Business Expenses (INR)", round2(totalExpenses), `${scopedExpenses.length} expense entries`],
      ["Net Income (After Expenses, INR)", round2(netIncomeAfterExpenses), "Gross Revenue minus Business Expenses"],
      ["Paid Revenue (INR)", round2(analytics.paidRevenue), "Collected Cash + UPI + Other"],
      ["Pending Revenue (INR)", round2(analytics.pendingRevenue), "Active unpaid sessions"],
      ["Cancelled Value (INR)", round2(analytics.cancelledValue), "Excluded from revenue"],
      ["Total Orders", analytics.scopedOrders.length, ""],
      ["Completed Orders", analytics.completedOrders.length, ""],
      ["Average Order Value (INR)", round2(analytics.avgOrder), ""],
      ["Avg Items / Order", round2(analytics.avgItems), ""],
      ["Completion Rate (%)", Math.round(analytics.completionRate * 10) / 10, ""],
      ["Peak Hour", analytics.peakHour, ""],
    ];

    const orderRows: ExcelCellValue[][] = [
      [
        "Order #",
        "Order ID",
        "Session ID",
        "Date (YYYY-MM-DD)",
        "Month",
        "Weekday",
        "Time (IST 24h)",
        "Hour (0-23)",
        "Shift",
        "Channel",
        "Table / Walk-in",
        "Guest",
        "Status",
        "Revenue Included",
        "Paid",
        "Payment Mode",
        "Cash Paid (INR)",
        "UPI Paid (INR)",
        "Item Count",
        "Items",
        "Subtotal (INR)",
        "Discount (INR)",
        "Tax (INR)",
        "Order Total (INR)",
        "Net Revenue (INR)",
        "Promo Code",
        "Notes",
      ],
    ];

    const orderItemRows: ExcelCellValue[][] = [
      [
        "Order #",
        "Order ID",
        "Session ID",
        "Date (YYYY-MM-DD)",
        "Month",
        "Weekday",
        "Time (IST 24h)",
        "Hour (0-23)",
        "Shift",
        "Channel",
        "Table / Walk-in",
        "Guest",
        "Order Status",
        "Revenue Included",
        "Paid",
        "Payment Mode",
        "Category",
        "Item Name",
        "Serve Mode",
        "Qty",
        "Unit Price (INR)",
        "Line Gross (INR)",
        "Allocated Discount (INR)",
        "Net Revenue (INR)",
        "Promo Code",
      ],
    ];

    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      allOrders: 0,
      includedOrders: 0,
      revenue: 0,
    }));

    for (const order of analytics.scopedOrders) {
      const dt = getOrderDate(order);
      const { isoDate, isoMonth, weekday, time24, hour, shift } = getIstMeta(dt);
      const isCancelled = isCancelledOrder(order);
      const isClosedUnpaid = isClosedUnpaidOrder(order);
      const isIncluded = !isCancelled && !isClosedUnpaid;
      const isPaid = isRevenueOrder(order);
      const netRev = isIncluded
        ? round2(netMap.get(order.id) ?? getOrderTotal(order))
        : 0;
      const split = getOrderPaymentSplit(order, netRev);
      const tableDisplay = formatTableDisplay(getTableLabel(order));
      const channel =
        tableDisplay === "Pickup" || Boolean(order.pickup_time) ? "Pickup" : "Dine-In";
      const guestName = order.guest_name || order.customer_name || order.customerName || "Guest";
      const paymentMode = getOrderPaymentMode(order);
      const items = order.order_items ?? [];
      const itemCount = items.reduce((sum, it) => sum + Number(it?.quantity ?? 1), 0);
      const itemsText = items
        .map(
          (it) =>
            `${Number(it?.quantity ?? 1)} x ${it?.item_name || it?.name || it?.menu_items?.name || "Item"} @ ${Number(it?.price ?? 0)}`,
        )
        .join("; ");
      const orderNum = getOrderDisplayNumber(order);
      const discountAmt = Number(order.discount ?? 0);

      hourlyBuckets[hour].allOrders += 1;
      if (isIncluded) {
        hourlyBuckets[hour].includedOrders += 1;
        hourlyBuckets[hour].revenue += netRev;
      }

      orderRows.push([
        orderNum,
        order.id,
        order.session_id ? Number(order.session_id) : "",
        isoDate,
        isoMonth,
        weekday,
        time24,
        hour,
        shift,
        channel,
        tableDisplay,
        guestName,
        order.status || "unknown",
        isIncluded,
        isPaid ? "Paid" : "Unpaid",
        paymentMode,
        split.cashAmount,
        split.upiAmount,
        itemCount,
        itemsText,
        round2(Number(order.subtotal ?? 0)),
        round2(discountAmt),
        round2(Number(order.tax ?? 0)),
        round2(getOrderTotal(order)),
        netRev,
        order.promo_code || "",
        order.notes || "",
      ]);

      const rawGrossLines = items.map((it) => {
        const qty = Number(it?.quantity ?? 1);
        const unitPrice = Number(it?.price ?? 0);
        return { it, qty, unitPrice, lineGross: round2(qty * unitPrice) };
      });
      const totalLineGross = rawGrossLines.reduce((s, x) => s + x.lineGross, 0);
      let remainingDiscount = discountAmt;
      let remainingNet = netRev;

      rawGrossLines.forEach(({ it, qty, unitPrice, lineGross }, idx) => {
        const isLast = idx === rawGrossLines.length - 1;
        const share = totalLineGross > 0 ? lineGross / totalLineGross : 1 / Math.max(1, rawGrossLines.length);
        const allocDiscount = isLast ? round2(remainingDiscount) : round2(discountAmt * share);
        remainingDiscount = round2(remainingDiscount - allocDiscount);

        const itemNetRev = !isIncluded
          ? 0
          : isLast
            ? round2(remainingNet)
            : round2(netRev * share);
        remainingNet = round2(remainingNet - itemNetRev);

        const itemName = it?.item_name || it?.name || it?.menu_items?.name || "Item";
        const category = categoryLookup.resolve(it);
        const rawInstr = String(it?.special_instructions || "").toUpperCase();
        const serveMode =
          channel === "Pickup"
            ? "Pickup"
            : rawInstr.includes("PACK") || String(order.notes || "").includes("Pack: Whole order")
              ? "Pack"
              : "Dine-In";

        orderItemRows.push([
          orderNum,
          order.id,
          order.session_id ? Number(order.session_id) : "",
          isoDate,
          isoMonth,
          weekday,
          time24,
          hour,
          shift,
          channel,
          tableDisplay,
          guestName,
          order.status || "unknown",
          isIncluded,
          isPaid ? "Paid" : "Unpaid",
          paymentMode,
          category,
          itemName,
          serveMode,
          qty,
          round2(unitPrice),
          lineGross,
          allocDiscount,
          itemNetRev,
          order.promo_code || "",
        ]);
      });
    }

    const itemPerformanceRows: ExcelCellValue[][] = [
      ["Rank", "Category", "Item Name", "Orders Count", "Units Sold", "Net Revenue (INR)", "Avg Rev / Unit (INR)"],
      ...analytics.itemsByOrder.map((it, idx) => [
        idx + 1,
        it.category || "Other",
        it.name,
        it.orders,
        it.quantity,
        round2(it.revenue),
        it.quantity > 0 ? round2(it.revenue / it.quantity) : 0,
      ]),
    ];

    const categoryRows: ExcelCellValue[][] = [
      ["Category", "Orders", "Items Sold", "Net Revenue (INR)", "Share (%)"],
      ...analytics.categories.map((c) => [
        c.name,
        c.ordersCount,
        c.itemsCount ?? 0,
        round2(c.revenue),
        c.percent,
      ]),
    ];

    const hourlyRows: ExcelCellValue[][] = [
      ["Hour (0-23)", "Time Slot", "Shift", "All Orders", "Included Orders", "Net Revenue (INR)", "Avg Order (INR)"],
      ...hourlyBuckets.map((h) => [
        h.hour,
        `${pad2(h.hour)}:00 - ${pad2((h.hour + 1) % 24)}:00`,
        h.hour < 12
          ? "Morning (Before 12)"
          : h.hour < 16
            ? "Afternoon (12-16)"
            : h.hour < 20
              ? "Evening (16-20)"
              : "Night (20+)",
        h.allOrders,
        h.includedOrders,
        round2(h.revenue),
        h.includedOrders > 0 ? round2(h.revenue / h.includedOrders) : 0,
      ]),
    ];

    const trendRows: ExcelCellValue[][] = [
      ["Period", "Orders", "Paid Revenue (INR)", "Avg Order Value (INR)"],
      ...analytics.dayTrend.map((d) => [
        d.label,
        d.orders,
        round2(d.revenue),
        d.orders > 0 ? round2(d.revenue / d.orders) : 0,
      ]),
    ];

    const paymentModeRows: ExcelCellValue[][] = [
      ["Payment Mode", "Orders", "Net Revenue (INR)", "Share of Paid (%)"],
      ...analytics.paymentModes.map((m) => [
        m.mode,
        m.orders,
        round2(m.revenue),
        m.mode === "Unpaid" ? 0 : m.percent,
      ]),
    ];

    const expenseRows: ExcelCellValue[][] = [
      ["Expense ID", "Date (YYYY-MM-DD)", "Month", "Category", "Title", "Amount (INR)", "Notes", "Recorded By"],
      ...scopedExpenses.map((exp) => {
        const expDateStr = String(exp.expenseDate || "").slice(0, 10);
        return [
          exp.id,
          expDateStr,
          expDateStr.slice(0, 7),
          exp.category || "Other",
          exp.title,
          round2(Number(exp.amount || 0)),
          exp.notes || "",
          exp.createdBy || "",
        ];
      }),
    ];

    const fileRangeSlug =
      range === "custom"
        ? `custom-${customFrom || "start"}-to-${customTo || "today"}`
        : range;
    downloadXlsxWorkbook(`kusum-kunja-analytics-${fileRangeSlug}-${istDate}.xlsx`, [
      { name: "Summary", rows: summaryRows, autoFilter: false },
      { name: "Order Items", rows: orderItemRows },
      { name: "Orders", rows: orderRows },
      { name: "Item Performance", rows: itemPerformanceRows },
      { name: "Categories", rows: categoryRows },
      { name: "Hourly Demand", rows: hourlyRows },
      { name: "Daily Trend", rows: trendRows },
      { name: "Payment Modes", rows: paymentModeRows },
      { name: "Expenses", rows: expenseRows },
    ]);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary">
            Live performance room
          </p>
          <h2 className="mt-1 text-3xl font-serif font-bold text-foreground">
            Analytics
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Revenue, demand, table velocity, and menu performance from live
            order data.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-xl border border-border/80 bg-card p-1 shadow-2xs overflow-x-auto max-w-full">
            {(Object.keys(RANGE_LABELS) as RangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`h-8 min-w-12 shrink-0 rounded-lg px-3 text-xs font-semibold transition-all ${
                  range === key
                    ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9] shadow-2xs font-bold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                {RANGE_LABELS[key]}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportExcel}
            disabled={analytics.scopedOrders.length === 0}
            className="border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc] disabled:opacity-50"
          >
            <Download className="mr-2 h-4 w-4" />
            Export Excel
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadData(true, true)}
            disabled={isRefreshing}
            className="border-border/80 hover:bg-[#FAF8F5]"
          >
            <RefreshCw className={`mr-2 h-4 w-4 text-[#8E6314] ${isRefreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {range === "custom" && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#ECD7A9] bg-[#FAF3E6]/45 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#8E6314] self-center mr-1">
            <Calendar className="h-4 w-4" />
            <span>Custom Date Filter</span>
          </div>
          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            From
            <input
              type="date"
              value={customFrom}
              max={customTo || todayStr}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-foreground"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            To
            <input
              type="date"
              value={customTo}
              min={customFrom || undefined}
              max={todayStr}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-foreground"
            />
          </label>
        </div>
      )}

      {analytics.scopedOrders.length === 0 && scopedExpenses.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <MetricTile
              icon={<BadgeIndianRupee className="h-5 w-5" />}
              label="Gross revenue"
              value={formatCurrency(analytics.grossRevenue)}
              detail={`${formatCurrency(analytics.todayRevenue)} today`}
            />
            <MetricTile
              icon={<TrendingDown className="h-5 w-5" />}
              label="Business expenses"
              value={`−${formatCurrency(totalExpenses)}`}
              detail={`${scopedExpenses.length} ${scopedExpenses.length === 1 ? "entry" : "entries"} deducted`}
            />
            <MetricTile
              icon={<Wallet className="h-5 w-5" />}
              label="Net income"
              value={formatCurrency(netIncomeAfterExpenses)}
              detail="Gross revenue − business expenses"
            />
            <MetricTile
              icon={<BadgeIndianRupee className="h-5 w-5" />}
              label="Paid Revenue"
              value={formatCurrency(analytics.paidRevenue)}
              detail={`Cash ${formatCurrency(cashStat?.revenue || 0)} · UPI ${formatCurrency(upiStat?.revenue || 0)} (${formatCurrency(analytics.pendingRevenue)} pending)`}
            />
          </section>

          {/* Operations & Customer Metrics */}
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <MetricTile
              icon={<ShoppingBag className="h-5 w-5" />}
              label="Orders"
              value={analytics.scopedOrders.length.toString()}
              detail={`${analytics.activeOrders.length} still active`}
            />
            <MetricTile
              icon={<ArrowUpRight className="h-5 w-5" />}
              label="Average order"
              value={formatCurrency(analytics.avgOrder)}
              detail={`${analytics.avgItems.toFixed(1)} items per order`}
            />
            <MetricTile
              icon={<Activity className="h-5 w-5" />}
              label="Completion rate"
              value={`${Math.round(analytics.completionRate)}%`}
              detail={`${analytics.completedOrders.length} completed tickets`}
            />
            <MetricTile
              icon={<Users className="h-5 w-5" />}
              label="Total Customers"
              value={analytics.customers.totalCustomers.toString()}
              detail={`${analytics.customers.newCustomers} new vs ${analytics.customers.returningCustomers} returning`}
            />
            <MetricTile
              icon={<RefreshCw className="h-5 w-5" />}
              label="Repeat Purchase Rate"
              value={`${analytics.customers.repeatPurchaseRate.toFixed(1)}%`}
              detail="Guests with >1 orders in range"
            />
            <MetricTile
              icon={<X className="h-5 w-5" />}
              label="Cancelled Value"
              value={formatCurrency(analytics.cancelledValue)}
              detail="Excluded from active revenue"
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-xl font-bold text-foreground">
                    Revenue trend
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Daily sales and order count for the selected window.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-bold border ${
                    revenueDelta >= 0
                      ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30"
                      : "bg-rose-500/10 text-rose-700 border-rose-500/30"
                  }`}
                >
                  {revenueDelta >= 0 ? "+" : ""}
                  {Math.round(revenueDelta)}%{" "}
                  {range === "today"
                    ? "today"
                    : range === "all" || (range === "custom" && (!customFrom || !customTo))
                      ? "today vs yesterday"
                      : "vs prev"}
                </span>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.dayTrend}>
                    <defs>
                      <linearGradient
                        id="revenueFill"
                        x1="0"
                        x2="0"
                        y1="0"
                        y2="1"
                      >
                        <stop offset="5%" stopColor="#B58428" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#B58428" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#E8E2D8" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#78716A", fontSize: 12 }}
                    />
                    <YAxis
                      tickFormatter={(value) => `₹${formatCompact(Number(value))}`}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#78716A", fontSize: 12 }}
                    />
                    <Tooltip
                      formatter={(value, name) =>
                        name === "revenue"
                          ? [formatCurrency(Number(value)), "Revenue"]
                          : [value, "Orders"]
                      }
                      contentStyle={{
                        borderRadius: 12,
                        border: "1px solid #E8E2D8",
                        backgroundColor: "#FFFFFF",
                        boxShadow: "0 12px 36px rgba(31,27,24,0.08)",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      stroke="#B58428"
                      strokeWidth={2.5}
                      fill="url(#revenueFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              <InsightTile
                icon={<Crown className="h-5 w-5" />}
                label="Hero item"
                value={analytics.topItem?.name || "No item yet"}
                detail={
                  analytics.topItem
                    ? `${formatCurrency(analytics.topItem.revenue)} from ${
                        analytics.topItem.quantity
                      } sold`
                    : "Waiting for item sales"
                }
              />
              <InsightTile
                icon={<Clock3 className="h-5 w-5" />}
                label="Peak demand"
                value={analytics.peakHour}
                detail="Busiest order hour in this range"
              />
              <InsightTile
                icon={<Table2 className="h-5 w-5" />}
                label="Best table"
                value={
                  analytics.topTables[0]
                    ? formatTableDisplay(analytics.topTables[0].table)
                    : "No table yet"
                }
                detail={
                  analytics.topTables[0]
                    ? `${formatCurrency(analytics.topTables[0].revenue)} across ${
                        analytics.topTables[0].orders
                      } orders`
                    : "Waiting for table activity"
                }
              />
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Panel
              title="Demand by hour"
              subtitle="Recent service rhythm."
              className="md:col-span-2 xl:col-span-6 flex flex-col"
            >
              <div className="min-h-[260px] flex-1">
                <ResponsiveContainer width="100%" height="100%" minHeight={260}>
                  <BarChart data={analytics.hourlyDemand}>
                    <CartesianGrid stroke="#d6d3d1" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="hour"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#57534e", fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#57534e", fontSize: 12 }}
                    />
                    <Tooltip
                      formatter={(value) => [value, "Orders"]}
                      contentStyle={{
                        borderRadius: 8,
                        border: "1px solid #d6d3d1",
                      }}
                    />
                    <Bar dataKey="orders" fill="#b45309" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel
              title="Status mix"
              subtitle="Current order pipeline."
              className="xl:col-span-3 flex flex-col justify-between"
            >
              <div className="relative h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.statusMix}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={54}
                      outerRadius={82}
                      paddingAngle={analytics.statusMix.length > 1 ? 4 : 0}
                    >
                      {analytics.statusMix.map((entry) => (
                        <Cell
                          key={entry.key}
                          fill={STATUS_COLORS[entry.key] || "#78716c"}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) => [value, "Orders"]}
                      contentStyle={{
                        borderRadius: 8,
                        border: "1px solid #d6d3d1",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-serif text-2xl font-bold text-foreground">
                    {analytics.statusMix.reduce((sum, s) => sum + s.value, 0)}
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Orders
                  </span>
                </div>
              </div>
              <div
                className={`mt-2 grid gap-2 ${
                  analytics.statusMix.length <= 2 ? "grid-cols-1" : "grid-cols-2"
                }`}
              >
                {analytics.statusMix.map((status) => (
                  <div
                    key={status.key}
                    className="flex items-center justify-between rounded-md border border-border/50 bg-background px-3 py-2 text-xs"
                  >
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor:
                            STATUS_COLORS[status.key] || "#78716c",
                        }}
                      />
                      {status.name}
                    </span>
                    <span className="font-bold">{status.value}</span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel
              title="Payment modes"
              subtitle="Cash, UPI, and unsettled collections."
              className="xl:col-span-3 flex flex-col"
            >
              <div className="flex flex-1 flex-col justify-center gap-2.5">
                {analytics.paymentModes.map((pm, index) => (
                  <RankRow
                    key={pm.mode}
                    rank={index + 1}
                    name={pm.mode}
                    value={formatCurrency(pm.revenue)}
                    detail={
                      pm.mode === "Unpaid"
                        ? `${pm.orders} pending ${pm.orders === 1 ? "order" : "orders"}`
                        : `${pm.orders} ${pm.orders === 1 ? "order" : "orders"} (${pm.percent}% of paid)`
                    }
                    percent={pm.mode === "Unpaid" ? 0 : pm.percent}
                    compact
                  />
                ))}
              </div>
            </Panel>
          </section>

          <section className="grid gap-4 lg:grid-cols-12 items-start">
            <Panel
              title="Top tables"
              subtitle="Revenue concentration."
              className="lg:col-span-5 xl:col-span-4"
            >
              <div className="space-y-2.5">
                {analytics.topTables.map((table, index) => {
                  const max = analytics.topTables[0]?.revenue || 1;
                  return (
                    <RankRow
                      key={table.table}
                      rank={index + 1}
                      name={formatTableDisplay(table.table)}
                      value={formatCurrency(table.revenue)}
                      detail={`${table.orders} orders`}
                      percent={(table.revenue / max) * 100}
                      compact
                    />
                  );
                })}
              </div>
            </Panel>

            <Panel
              title="Category share"
              subtitle="Sales contribution across menu categories."
              className="lg:col-span-7 xl:col-span-8"
            >
              <div className="grid gap-2.5 sm:grid-cols-2">
                {analytics.categories.map((cat, index) => {
                  return (
                    <RankRow
                      key={cat.name}
                      rank={index + 1}
                      name={cat.name}
                      value={formatCurrency(cat.revenue)}
                      detail={`${cat.ordersCount} orders (${cat.percent}%)`}
                      percent={cat.percent}
                      compact
                    />
                  );
                })}
              </div>
            </Panel>
          </section>

          <Panel
            title="Item order count by category"
            subtitle="Select a category first, then view its items ranked by order count."
          >
            {categoriesByOrderCount.length === 0 ? (
              <p className="text-sm text-muted-foreground">No category order data in this range.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {categoriesByOrderCount.map((cat, idx) => {
                    const isSelected = activeItemCategory === cat.name;
                    return (
                      <button
                        key={cat.name}
                        type="button"
                        onClick={() => setSelectedItemCategory(cat.name)}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all ${
                          isSelected
                            ? "border-[#8E6314] bg-[#FAF3E6] text-foreground shadow-2xs"
                            : "border-border/70 bg-muted/30 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            isSelected
                              ? "bg-[#8E6314] text-white"
                              : "bg-background border border-border text-muted-foreground"
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-foreground">{cat.name}</span>
                        <span className="rounded-full bg-background/90 border border-border/60 px-2 py-0.5 text-[11px] font-bold tabular-nums text-[#8E6314]">
                          {cat.ordersCount} {cat.ordersCount === 1 ? "order" : "orders"}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setSelectedItemCategory("ALL")}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-all ${
                      activeItemCategory === "ALL"
                        ? "border-[#8E6314] bg-[#FAF3E6] text-[#8E6314] shadow-2xs"
                        : "border-border/70 bg-muted/30 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                  >
                    All categories ({(analytics.itemsByOrder ?? []).length})
                  </button>
                </div>

                {rankedItemsInCategory.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2">
                    No item orders recorded for {activeItemCategory} in this range.
                  </p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {rankedItemsInCategory.map((item, index) => {
                      const maxOrders = rankedItemsInCategory[0]?.orders || 1;
                      const detailParts = [
                        ...(activeItemCategory === "ALL" && item.category ? [item.category] : []),
                        `${item.quantity} qty`,
                        formatCurrency(item.revenue),
                      ];
                      return (
                        <RankRow
                          key={`${item.category || "Other"}-${item.name}`}
                          rank={index + 1}
                          name={item.name}
                          value={`${item.orders} ${item.orders === 1 ? "order" : "orders"}`}
                          detail={detailParts.join(" · ")}
                          percent={(item.orders / maxOrders) * 100}
                          compact
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </Panel>

          <section className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="Menu winners by revenue"
              subtitle="Items generating the most sales."
            >
              <div className="space-y-3">
                {analytics.revenueItems.map((item, index) => {
                  const max = analytics.revenueItems[0]?.revenue || 1;
                  return (
                    <RankRow
                      key={item.name}
                      rank={index + 1}
                      name={item.name}
                      value={formatCurrency(item.revenue)}
                      detail={`${item.quantity} sold in ${item.orders} orders`}
                      percent={(item.revenue / max) * 100}
                    />
                  );
                })}
              </div>
            </Panel>

            <Panel
              title="Most reordered items"
              subtitle="Quantity leaders that customers keep choosing."
            >
              <div className="space-y-3">
                {analytics.quantityItems.map((item, index) => {
                  const max = analytics.quantityItems[0]?.quantity || 1;
                  return (
                    <RankRow
                      key={item.name}
                      rank={index + 1}
                      name={item.name}
                      value={`${item.quantity} sold`}
                      detail={`${item.orders} ${item.orders === 1 ? "order" : "orders"} · ${formatCurrency(item.revenue)}`}
                      percent={(item.quantity / max) * 100}
                    />
                  );
                })}
              </div>
            </Panel>
          </section>

          <section className="rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="font-serif text-xl font-semibold">
                  High-value tickets
                </h3>
                <p className="text-xs text-muted-foreground">
                  Biggest orders in the selected range.
                </p>
              </div>
              <Timer className="h-5 w-5 text-secondary" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                    <th className="py-3 font-semibold">Order</th>
                    <th className="py-3 font-semibold">Table</th>
                    <th className="py-3 font-semibold">Time</th>
                    <th className="py-3 font-semibold">Status</th>
                    <th className="py-3 font-semibold">Payment</th>
                    <th className="py-3 text-right font-semibold">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.highValueOrders.map((order) => (
                    <tr key={order.id} className="border-b border-border/60">
                      <td className="py-3 font-bold">#{getOrderDisplayNumber(order)}</td>
                      <td className="py-3 text-muted-foreground">
                        {formatTableDisplay(getTableLabel(order))}
                      </td>
                      <td className="py-3 text-muted-foreground">
                        {getOrderDate(order).toLocaleString("en-IN", {
                          day: "numeric",
                          month: "short",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="py-3">
                        <span className="rounded-full bg-background px-2.5 py-1 text-xs font-bold capitalize">
                          {order.status || "unknown"}
                        </span>
                      </td>
                      <td className="py-3 text-muted-foreground font-medium">
                        {getOrderPaymentMode(order)}
                      </td>
                      <td className="py-3 text-right font-bold">
                        {formatCurrency(getOrderTotal(order))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function MetricTile({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs hover:border-[#ECD7A9] transition-all relative overflow-hidden group">
      <div className="absolute top-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-[#B58428]/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
      <div className="flex items-start justify-between gap-3">
        <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] p-2.5 text-[#8E6314] shadow-2xs">
          {icon}
        </div>
        <Utensils className="h-4 w-4 text-muted-foreground/40" />
      </div>
      <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-2xl font-bold font-serif text-foreground tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground font-medium">{detail}</p>
    </div>
  );
}

function InsightTile({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] text-[#8E6314] p-2.5 shadow-2xs">
          {icon}
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
            {label}
          </p>
          <p className="mt-0.5 text-lg font-serif font-bold text-foreground">{value}</p>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted-foreground leading-relaxed">{detail}</p>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  className = "",
  children,
}: {
  title: string;
  subtitle: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl border border-border/80 bg-card p-5 shadow-xs ${className}`}>
      <div className="mb-4">
        <h3 className="font-serif text-xl font-bold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

function RankRow({
  rank,
  name,
  value,
  detail,
  percent,
  compact = false,
}: {
  rank: number;
  name: string;
  value: string;
  detail: string;
  percent: number;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-lg bg-muted/40 border border-border/60 transition-colors hover:bg-muted/70 ${
        compact ? "p-3" : "p-3.5"
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FAF3E6] border border-[#ECD7A9] text-[10px] font-bold text-[#8E6314]">
              {rank}
            </span>
            <p className="truncate font-semibold text-sm text-foreground">{name}</p>
          </div>
          <p className="mt-1 pl-7 text-xs text-muted-foreground font-medium">{detail}</p>
        </div>
        <p className="shrink-0 text-sm font-bold font-serif text-foreground">{value}</p>
      </div>
      <div className={`${compact ? "mt-2" : "mt-2.5"} h-1.5 overflow-hidden rounded-full bg-border/50`}>
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#B58428] to-[#D4A84D]"
          style={{ width: `${Math.max(8, Math.min(100, percent))}%` }}
        />
      </div>
    </div>
  );
}
