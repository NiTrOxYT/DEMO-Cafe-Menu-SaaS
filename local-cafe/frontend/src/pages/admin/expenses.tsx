import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BadgeIndianRupee,
  Calendar,
  Download,
  Loader2,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  BusinessExpense,
  EXPENSE_CATEGORIES,
  createExpense,
  deleteExpense,
  getExpensesQueryKey,
  listExpenses,
} from "@/lib/api";
import { AnalyticsRawData, AnalyticsService } from "@/lib/analytics/service";
import { calculateAnalytics, calculateScopedExpenses } from "@/lib/analytics/calculations";
import { formatDateKey, getIndiaDateParts, makeIndiaDate } from "@/lib/analytics/date-utils";
import { RangeKey } from "@/lib/analytics/types";
import { downloadXlsxWorkbook, ExcelCellValue } from "@/lib/excel";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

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

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

export default function ExpensesPage({ isActive = true }: { isActive?: boolean } = {}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const todayStr = useMemo(() => formatDateKey(new Date()), []);
  const [range, setRange] = useState<RangeKey>("30d");
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const { year, month, day } = getIndiaDateParts(new Date());
    return formatDateKey(makeIndiaDate(year, month, day - 29, false));
  });
  const [customTo, setCustomTo] = useState<string>(() => formatDateKey(new Date()));

  const [expenses, setExpenses] = useState<BusinessExpense[]>([]);
  const [rawAnalyticsData, setRawAnalyticsData] = useState<AnalyticsRawData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Add Expense inline form state
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState<string>(todayStr);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Filter & delete state
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  async function loadAll(background = false, forceRefresh = false) {
    if (background) setIsRefreshing(true);
    else setIsLoading(true);
    try {
      const [expRes, ordersRaw] = await Promise.all([
        listExpenses(),
        AnalyticsService.fetchRawData(undefined, undefined, queryClient, forceRefresh),
      ]);
      setExpenses(expRes.expenses || []);
      setRawAnalyticsData(ordersRaw);
    } catch (err: any) {
      toast({
        title: "Failed to load expenses",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    void loadAll(false);
  }, []);

  useEffect(() => {
    if (isActive) {
      void loadAll(true, false);
    }
  }, [isActive]);

  const customRangeObj = useMemo(
    () => (range === "custom" ? { from: customFrom || undefined, to: customTo || undefined } : undefined),
    [range, customFrom, customTo],
  );

  const revenueReport = useMemo(() => {
    if (!rawAnalyticsData) return null;
    return calculateAnalytics(
      rawAnalyticsData.orders,
      rawAnalyticsData.categories,
      rawAnalyticsData.menuItems,
      range,
      customRangeObj,
    );
  }, [rawAnalyticsData, range, customRangeObj]);

  const { scopedExpenses, totalExpenses, categoryBreakdown } = useMemo(
    () => calculateScopedExpenses(expenses, range, customRangeObj),
    [expenses, range, customRangeObj],
  );

  const grossRevenue = revenueReport?.grossRevenue ?? 0;
  const netIncome = Math.round((grossRevenue - totalExpenses) * 100) / 100;
  const expenseRatio = grossRevenue > 0 ? Math.round((totalExpenses / grossRevenue) * 1000) / 10 : 0;

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedExpenses.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });
  }, [scopedExpenses, searchQuery, categoryFilter]);

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim()) {
      toast({ title: "Missing title", description: "Enter a short expense title.", variant: "destructive" });
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast({ title: "Invalid amount", description: "Enter an amount greater than 0.", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const res = await createExpense({
        title: title.trim(),
        category,
        amount: numericAmount,
        expenseDate,
        notes: notes.trim(),
      });
      setExpenses((prev) =>
        [res.expense, ...prev].sort(
          (a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.id - a.id,
        ),
      );
      setTitle("");
      setAmount("");
      setNotes("");
      await queryClient.invalidateQueries({ queryKey: getExpensesQueryKey() });
      toast({
        description: `Recorded ${res.expense.title} (${formatCurrency(res.expense.amount)})`,
      });
    } catch (err: any) {
      toast({
        title: "Could not save expense",
        description: err?.message || "Please check the fields and try again.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteExpense(id: number) {
    setDeletingId(id);
    try {
      await deleteExpense(id);
      setExpenses((prev) => prev.filter((item) => item.id !== id));
      setConfirmDeleteId(null);
      await queryClient.invalidateQueries({ queryKey: getExpensesQueryKey() });
      toast({ description: "Expense entry removed." });
    } catch (err: any) {
      toast({
        title: "Failed to remove expense",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setDeletingId(null);
    }
  }

  function handleExportExcel() {
    const summaryRows: ExcelCellValue[][] = [
      ["Metric", "Value", "Notes"],
      ["Report Window", RANGE_LABELS[range], range === "custom" ? `${customFrom} to ${customTo}` : ""],
      ["Gross Revenue (INR)", Math.round(grossRevenue * 100) / 100, "Order revenue in window"],
      ["Total Business Expenses (INR)", totalExpenses, `${scopedExpenses.length} expense entries`],
      ["Net Income (INR)", netIncome, "Gross Revenue minus Total Expenses"],
      ["Expense / Gross Ratio (%)", expenseRatio, ""],
    ];

    const expenseRows: ExcelCellValue[][] = [
      ["ID", "Date", "Title", "Category", "Amount (INR)", "Notes", "Added By"],
      ...filteredExpenses.map((e) => [
        e.id,
        e.expenseDate,
        e.title,
        e.category,
        e.amount,
        e.notes,
        e.createdBy || "",
      ]),
    ];

    downloadXlsxWorkbook(`kusum-kunja-expenses-${todayStr}.xlsx`, [
      { name: "P&L Summary", rows: summaryRows },
      { name: "Expenses Ledger", rows: expenseRows },
    ]);
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Date Filter */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#8E6314]">
            Financial Operations
          </p>
          <h2 className="mt-1 text-3xl font-serif font-bold text-foreground">
            Expense Management
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Log business expenses and track live net income after deducting costs from gross revenue.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-xl border border-border/80 bg-card p-1 shadow-2xs overflow-x-auto max-w-full">
            {(Object.keys(RANGE_LABELS) as RangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`h-8 min-w-12 shrink-0 rounded-lg px-3 text-xs font-semibold transition-all cursor-pointer ${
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
            className="border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc]"
          >
            <Download className="mr-2 h-4 w-4" />
            Export Excel
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadAll(true, true)}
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

      {/* P&L Summary Strip */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Gross Income (Revenue)
            </p>
            <div className="rounded-lg bg-[#FAF3E6] border border-[#ECD7A9] text-[#8E6314] p-2">
              <BadgeIndianRupee className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-serif text-foreground tracking-tight">
            {formatCurrency(grossRevenue)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground font-medium">
            {revenueReport?.scopedOrders.length ?? 0} non-cancelled orders in {RANGE_LABELS[range].toLowerCase()}
          </p>
        </div>

        <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Business Expenses
            </p>
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-700 p-2">
              <TrendingDown className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-serif text-rose-700 tracking-tight">
            −{formatCurrency(totalExpenses)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground font-medium">
            {scopedExpenses.length} {scopedExpenses.length === 1 ? "entry" : "entries"} ·{" "}
            {grossRevenue > 0 ? `${expenseRatio}% of gross` : "No gross sales yet"}
          </p>
        </div>

        <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Net Income (After Expenses)
            </p>
            <div
              className={`rounded-lg border p-2 ${
                netIncome >= 0
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700"
                  : "bg-rose-500/10 border-rose-500/25 text-rose-700"
              }`}
            >
              {netIncome >= 0 ? <TrendingUp className="h-4 w-4" /> : <Wallet className="h-4 w-4" />}
            </div>
          </div>
          <p
            className={`mt-2 text-2xl font-bold font-serif tracking-tight ${
              netIncome >= 0 ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {formatCurrency(netIncome)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground font-medium">
            Gross revenue minus recorded business expenses
          </p>
        </div>
      </section>

      {/* Main Split: Inline Add Form + Category Breakdown */}
      <section className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <form
          onSubmit={handleAddExpense}
          className="rounded-xl border border-border/80 bg-card p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <div>
              <h3 className="font-serif text-xl font-bold text-foreground">Add Business Expense</h3>
              <p className="text-xs text-muted-foreground">
                Every entry is saved immediately and deducted from Gross Revenue.
              </p>
            </div>
            <ReceiptText className="h-5 w-5 text-[#8E6314]" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 sm:col-span-2">
              <span className="text-xs font-semibold text-foreground">Expense Title</span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Milk & espresso beans restock, Shop rent, Electricity bill"
                maxLength={120}
                required
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">Category</span>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger>
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">Amount (₹ INR)</span>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">Expense Date</span>
              <Input
                type="date"
                value={expenseDate}
                max={todayStr}
                onChange={(e) => setExpenseDate(e.target.value)}
                required
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">Notes (Optional)</span>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Vendor name, invoice #, or cash/UPI reference"
                maxLength={500}
              />
            </label>
          </div>

          <div className="flex items-center justify-end pt-1">
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}
              Record Expense
            </Button>
          </div>
        </form>

        {/* Category Spend Breakdown */}
        <div className="rounded-xl border border-border/80 bg-card p-5 shadow-xs space-y-4">
          <div className="border-b border-border/60 pb-3">
            <h3 className="font-serif text-xl font-bold text-foreground">Spend by Category</h3>
            <p className="text-xs text-muted-foreground">
              Breakdown across {RANGE_LABELS[range].toLowerCase()}.
            </p>
          </div>

          {categoryBreakdown.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground border border-dashed border-border rounded-lg">
              No business expenses recorded in this date window.
            </div>
          ) : (
            <div className="space-y-3">
              {categoryBreakdown.map((row) => (
                <div key={row.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">{row.category}</span>
                    <span className="font-medium text-muted-foreground">
                      <strong className="text-foreground">{formatCurrency(row.amount)}</strong> ·{" "}
                      {row.percent}% ({row.count})
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
                    <div
                      className="h-full rounded-full bg-[#B58428]"
                      style={{ width: `${Math.max(4, Math.min(100, row.percent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Expenses Ledger Table */}
      <section className="rounded-xl border border-border/80 bg-card p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-serif text-xl font-bold text-foreground">Expenses Ledger</h3>
            <p className="text-xs text-muted-foreground">
              Showing {filteredExpenses.length} of {scopedExpenses.length} expenses in selected period.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title or notes..."
                className="pl-8 h-9 text-xs"
              />
            </div>

            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-48 h-9 text-xs">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="border border-dashed border-border bg-muted/20 rounded-lg px-6 py-12 text-center">
            <Wallet className="mx-auto h-7 w-7 text-[#8E6314]" />
            <h4 className="mt-2 font-serif text-base font-semibold text-foreground">
              No matching expenses
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Add a business expense above or adjust the date/category filter.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Expense</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Added By</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right w-[130px]">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredExpenses.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-xs font-medium text-muted-foreground">
                      {item.expenseDate}
                    </TableCell>
                    <TableCell>
                      <p className="font-semibold text-sm text-foreground">{item.title}</p>
                      {item.notes && (
                        <p className="text-xs text-muted-foreground mt-0.5">{item.notes}</p>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center rounded-md border border-[#ECD7A9] bg-[#FAF3E6] px-2 py-0.5 text-[11px] font-semibold text-[#8E6314] whitespace-nowrap">
                        {item.category}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {item.createdBy || "Admin"}
                    </TableCell>
                    <TableCell className="text-right font-serif font-bold text-rose-700 whitespace-nowrap">
                      −{formatCurrency(item.amount)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {confirmDeleteId === item.id ? (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={deletingId === item.id}
                            onClick={() => handleDeleteExpense(item.id)}
                            className="h-7 px-2 text-xs"
                          >
                            {deletingId === item.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              "Confirm"
                            )}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-7 px-2 text-xs"
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${item.title}`}
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
