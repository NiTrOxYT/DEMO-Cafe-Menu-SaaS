import { useEffect, useMemo, useState } from "react";
import {
  ActiveTableSessionSummary,
  Category,
  createManualOrder,
  generateSessionBill,
  getCategories,
  getMenu,
  getOrderDisplayNumber,
  MenuItem,
  payTableSession,
  PrinterStatusResponse,
} from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Banknote,
  CheckCircle2,
  ChefHat,
  Loader2,
  Minus,
  Package,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Smartphone,
  Split,
  Trash2,
  UserPlus,
  UtensilsCrossed,
} from "lucide-react";
import { PartialPaymentModal } from "@/components/PartialPaymentModal";

interface CartEntry {
  key: string;
  menuItemId: number;
  name: string;
  sizeLabel?: string;
  price: number;
  quantity: number;
  specialInstructions?: string;
}

export interface ManualOrderTargetSession {
  id: number;
  tableNumber: string;
  ordersCount: number;
  totalAmount: number;
  unservedOrdersCount: number;
}

interface ManualOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeSessions: ActiveTableSessionSummary[];
  existingTableNumbers: string[];
  printerStatus: PrinterStatusResponse | null;
  targetSession?: ManualOrderTargetSession | null;
  onCompleted: () => void;
  onOpenBillPreview: (sessionId: number, tableNumber: string) => void;
}

function formatTableLabel(tableNumber: string) {
  const cleaned = String(tableNumber || "").trim();
  if (!cleaned) return "Walk-in";
  return /^\d+$/.test(cleaned) ? `Table ${cleaned}` : cleaned;
}

function formatShortTableLabel(tableNumber: string) {
  const cleaned = String(tableNumber || "").trim();
  if (!cleaned) return "Walk-in";
  return /^\d+$/.test(cleaned) ? `T${cleaned}` : cleaned;
}

function formatINR(amount: number) {
  return `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;
}

function getImageSrc(imageUrl?: string | null) {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("/objects/")) return `/api/storage${imageUrl}`;
  return imageUrl;
}

export function ManualOrderDialog({
  open,
  onOpenChange,
  activeSessions,
  existingTableNumbers,
  printerStatus,
  targetSession = null,
  onCompleted,
  onOpenBillPreview,
}: ManualOrderDialogProps) {
  const { toast } = useToast();

  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | "all">("all");
  const [searchTerm, setSearchTerm] = useState("");

  const [tableInput, setTableInput] = useState("Walk-in");
  const [showExtraDetails, setShowExtraDetails] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [orderNotes, setOrderNotes] = useState("");

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [billPaymentMode, setBillPaymentMode] = useState<"unpaid" | "Cash" | "UPI" | "Partial">("Cash");
  const [partialSplit, setPartialSplit] = useState<{ upiAmount: number; cashAmount: number } | null>(null);
  const [partialModalOpen, setPartialModalOpen] = useState(false);
  const [extraDiscountInput, setExtraDiscountInput] = useState("");
  const [alsoPrintKotWithBill, setAlsoPrintKotWithBill] = useState(false);

  const [mobileTab, setMobileTab] = useState<"menu" | "ticket">("menu");
  const [submittingAction, setSubmittingAction] = useState<"order" | "kot" | "served" | "pay_close" | "bill" | null>(null);
  const [failedImgIds, setFailedImgIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    setCart([]);
    setSearchTerm("");
    setSelectedCategoryId("all");
    setCustomerName("");
    setCustomerPhone("");
    setOrderNotes("");
    setExtraDiscountInput("");
    setPartialSplit(null);
    setPartialModalOpen(false);
    setAlsoPrintKotWithBill(false);
    setShowExtraDetails(false);
    setMobileTab("menu");
    if (targetSession) {
      setTableInput(targetSession.tableNumber);
      setBillPaymentMode(targetSession.unservedOrdersCount > 0 ? "unpaid" : "Cash");
    } else {
      setTableInput("Walk-in");
      setBillPaymentMode("Cash");
    }
  }, [open, targetSession]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadCatalog() {
      setLoadingMenu(true);
      try {
        const [cats, items] = await Promise.all([getCategories(true), getMenu(undefined, true, true)]);
        if (cancelled) return;
        setCategories(cats);
        setMenuItems(items.filter((i) => i.available !== false));
      } catch (err: any) {
        if (!cancelled) {
          toast({
            variant: "destructive",
            title: "Failed to load menu",
            description: err?.message || "Could not load menu items.",
          });
        }
      } finally {
        if (!cancelled) setLoadingMenu(false);
      }
    }
    loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [open]);

  function resetForm() {
    setCart([]);
    setSearchTerm("");
    setSelectedCategoryId("all");
    setTableInput("Walk-in");
    setCustomerName("");
    setCustomerPhone("");
    setOrderNotes("");
    setExtraDiscountInput("");
    setBillPaymentMode("Cash");
    setAlsoPrintKotWithBill(false);
    setShowExtraDetails(false);
    setMobileTab("menu");
  }

  const quickTableOptions = useMemo(() => {
    const base = ["Walk-in", "1", "2", "3", "4", "5", "6", "7", "8"];
    const merged = new Set<string>(base);
    activeSessions.forEach((s) => merged.add(String(s.tableNumber)));
    existingTableNumbers.forEach((t) => merged.add(t));
    return Array.from(merged).sort((a, b) => {
      if (a === "Walk-in") return -1;
      if (b === "Walk-in") return 1;
      const na = parseInt(a, 10);
      const nb = parseInt(b, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return a.localeCompare(b);
    });
  }, [activeSessions, existingTableNumbers]);

  const matchingActiveSession = useMemo(() => {
    const cleaned = tableInput.trim();
    if (!cleaned || /^(walk[- ]?in|takeaway|counter|parcel)$/i.test(cleaned)) return null;
    return activeSessions.find((s) => String(s.tableNumber) === cleaned) || null;
  }, [tableInput, activeSessions]);

  const effectiveSession = useMemo<ManualOrderTargetSession | null>(() => {
    if (targetSession) return targetSession;
    if (!matchingActiveSession) return null;
    return {
      id: matchingActiveSession.id,
      tableNumber: String(matchingActiveSession.tableNumber),
      ordersCount: matchingActiveSession.ordersCount,
      totalAmount: matchingActiveSession.totalAmount,
      unservedOrdersCount: matchingActiveSession.unservedOrdersCount ?? 0,
    };
  }, [targetSession, matchingActiveSession]);

  const hasUnservedEarlierOrders = (effectiveSession?.unservedOrdersCount ?? 0) > 0;

  useEffect(() => {
    if (hasUnservedEarlierOrders && billPaymentMode !== "unpaid") {
      setBillPaymentMode("unpaid");
    }
  }, [hasUnservedEarlierOrders, billPaymentMode]);

  const filteredMenu = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategoryId !== "all" && item.categoryId !== selectedCategoryId) return false;
      if (q && !item.name.toLowerCase().includes(q) && !(item.categoryName || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [menuItems, selectedCategoryId, searchTerm]);

  function addToCart(item: MenuItem, sizeLabel?: string, overridePrice?: number) {
    const price = Number(overridePrice ?? item.price ?? 0);
    const key = `${item.id}:${sizeLabel || "base"}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          menuItemId: item.id,
          name: item.name,
          sizeLabel,
          price,
          quantity: 1,
        },
      ];
    });
  }

  function updateQuantity(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  }

  function removeItem(key: string) {
    setCart((prev) => prev.filter((c) => c.key !== key));
  }

  function toggleItemPack(key: string) {
    setCart((prev) =>
      prev.map((c) =>
        c.key === key
          ? { ...c, specialInstructions: c.specialInstructions === "PACK" ? undefined : "PACK" }
          : c,
      ),
    );
  }

  function setAllItemsPack(packAll: boolean) {
    setCart((prev) =>
      prev.map((c) => ({ ...c, specialInstructions: packAll ? "PACK" : undefined })),
    );
  }

  const cartItemCount = useMemo(() => cart.reduce((s, c) => s + c.quantity, 0), [cart]);
  const packedLineCount = useMemo(
    () => cart.filter((c) => c.specialInstructions === "PACK").length,
    [cart],
  );
  const allItemsPacked = cart.length > 0 && packedLineCount === cart.length;
  const subtotal = useMemo(() => cart.reduce((s, c) => s + c.price * c.quantity, 0), [cart]);
  const existingSessionTotal = effectiveSession?.totalAmount ?? 0;
  const combinedSubtotal = existingSessionTotal + subtotal;
  const extraDiscount = billPaymentMode === "unpaid" ? 0 : Math.max(0, Number(extraDiscountInput) || 0);
  const payablePreview = Math.max(0, combinedSubtotal - extraDiscount);

  function buildOrderPayloadItems() {
    const hasAnyPack = packedLineCount > 0;
    return cart.map((c) => ({
      menuItemId: c.menuItemId,
      name: c.sizeLabel ? `${c.name} (${c.sizeLabel})` : c.name,
      quantity: c.quantity,
      price: c.price,
      variations: c.sizeLabel ? [c.sizeLabel] : undefined,
      specialInstructions: hasAnyPack
        ? c.specialInstructions === "PACK"
          ? "PACK"
          : "DINE-IN"
        : c.specialInstructions || undefined,
    }));
  }

  function buildOrderNotesWithPack() {
    const trimmed = orderNotes.trim();
    if (packedLineCount === 0) return trimmed || undefined;
    const summary =
      packedLineCount === cart.length
        ? "Pack: Whole order"
        : `Pack: ${cart
            .filter((c) => c.specialInstructions === "PACK")
            .map((c) => `${c.sizeLabel ? `${c.name} (${c.sizeLabel})` : c.name} x${c.quantity}`)
            .join(", ")} | Dine-in: ${cart
            .filter((c) => c.specialInstructions !== "PACK")
            .map((c) => `${c.sizeLabel ? `${c.name} (${c.sizeLabel})` : c.name} x${c.quantity}`)
            .join(", ")}`;
    return trimmed ? `${trimmed} • ${summary}` : summary;
  }

  async function handleSubmitOrder(printKot: boolean) {
    if (cart.length === 0 || submittingAction) return;
    setSubmittingAction(printKot ? "kot" : "order");
    try {
      const res = await createManualOrder({
        tableNumber: effectiveSession?.tableNumber || tableInput.trim() || "Walk-in",
        sessionId: effectiveSession?.id,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        notes: buildOrderNotesWithPack(),
        enqueueKot: printKot,
        initialStatus: "accepted",
        items: buildOrderPayloadItems(),
      });

      const displayOrderNum = getOrderDisplayNumber(res.order);
      if (!printKot) {
        toast({
          title: `Order #${displayOrderNum} Created (${res.tableNumber})`,
          description: "Order created without printing KOT.",
        });
      } else {
        const kot = res.autoKot;
        if (kot?.status === "FAILED") {
          toast({
            variant: "destructive",
            title: `Order #${displayOrderNum} created — KOT print failed`,
            description: kot.errorMessage || "Check printer or retry from Orders.",
          });
        } else if (kot?.status === "PRINTED") {
          toast({
            title: `Order #${displayOrderNum} & KOT Printed (${res.tableNumber})`,
            description: `${kot.kotNumber || "KOT"} sent to 80mm thermal printer.`,
          });
        } else {
          toast({
            title: `Order #${displayOrderNum} Created (${res.tableNumber})`,
            description:
              kot?.printerOnline === false
                ? "Printer offline — KOT queued in print queue."
                : "KOT sent to kitchen printer.",
          });
        }
      }

      onCompleted();
      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: printKot ? "Failed to create KOT order" : "Failed to create order",
        description: err?.message || "Please try again.",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleSubmitServedNoKot() {
    if (cart.length === 0 || submittingAction || !effectiveSession) return;
    setSubmittingAction("served");
    try {
      const res = await createManualOrder({
        tableNumber: effectiveSession.tableNumber,
        sessionId: effectiveSession.id,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        notes: buildOrderNotesWithPack(),
        enqueueKot: false,
        initialStatus: "served",
        items: buildOrderPayloadItems(),
      });

      toast({
        title: `Items Added to ${formatTableLabel(res.tableNumber)}`,
        description: `Order #${getOrderDisplayNumber(res.order)} added as Served to Session #${res.sessionId}.`,
      });

      onCompleted();
      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to add items to session",
        description: err?.message || "Please try again.",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleSubmitBill(shouldPrintBill = true) {
    if (cart.length === 0 || submittingAction) return;
    if (billPaymentMode !== "unpaid" && hasUnservedEarlierOrders) {
      toast({
        variant: "destructive",
        title: "Unserved orders in session",
        description: "Serve or cancel earlier orders in this session before marking it paid, or select Unpaid to print the updated bill.",
      });
      return;
    }
    if (extraDiscount > combinedSubtotal) {
      toast({
        variant: "destructive",
        title: "Invalid discount",
        description: `Discount cannot exceed total (${formatINR(combinedSubtotal)}).`,
      });
      return;
    }
    if (
      billPaymentMode === "Partial" &&
      (!partialSplit || Math.abs((partialSplit.upiAmount + partialSplit.cashAmount) - payablePreview) > 0.05)
    ) {
      setPartialModalOpen(true);
      toast({
        variant: "destructive",
        title: "Set partial payment split",
        description: `Enter UPI + Cash amounts totaling ${formatINR(payablePreview)}.`,
      });
      return;
    }

    setSubmittingAction(shouldPrintBill ? "bill" : "pay_close");
    try {
      const created = await createManualOrder({
        tableNumber: effectiveSession?.tableNumber || tableInput.trim() || "Walk-in",
        sessionId: effectiveSession?.id,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        notes: buildOrderNotesWithPack(),
        enqueueKot: alsoPrintKotWithBill,
        initialStatus: "served",
        items: buildOrderPayloadItems(),
      });

      if (billPaymentMode !== "unpaid") {
        await payTableSession(created.sessionId, {
          paymentMethod: billPaymentMode,
          discount: extraDiscount,
          ...(billPaymentMode === "Partial" && partialSplit
            ? { upiAmount: partialSplit.upiAmount, cashAmount: partialSplit.cashAmount }
            : {}),
        });
      }

      if (!shouldPrintBill) {
        onCompleted();
        resetForm();
        onOpenChange(false);
        toast({
          title: `${created.tableNumber} Paid & Closed (${billPaymentMode})`,
          description: `Collected ${formatINR(payablePreview)} • No bill printed.`,
        });
        return;
      }

      const billRes = await generateSessionBill(created.sessionId, false);
      const jobStatus = billRes.printJob?.status;
      const isOnline =
        billRes.printerOnline ??
        Boolean(printerStatus?.serviceOnline && printerStatus?.printer?.online);

      onCompleted();
      resetForm();
      onOpenChange(false);

      if (jobStatus === "PRINTED") {
        toast({
          title:
            billPaymentMode !== "unpaid"
              ? `${created.tableNumber} Paid & Bill Printed (${billPaymentMode})`
              : `${created.tableNumber} Bill Printed`,
          description: `${billRes.invoice.invoice_number} • ${formatINR(Number(billRes.invoice.grand_total))} sent to thermal printer.`,
        });
      } else if (jobStatus === "FAILED" || !isOnline) {
        toast({
          variant: jobStatus === "FAILED" ? "destructive" : "default",
          title: `Order #${getOrderDisplayNumber(created.order)} Saved — Opening Bill Preview`,
          description:
            billRes.printJob?.error_message ||
            "Printer offline — use Print 80mm (Browser) or Retry.",
        });
        onOpenBillPreview(created.sessionId, created.tableNumber);
      } else {
        toast({
          title:
            billPaymentMode !== "unpaid"
              ? `${created.tableNumber} Paid — Printing Bill (${billPaymentMode})`
              : `${created.tableNumber} Bill Queued`,
          description: `Printing ${billRes.invoice.invoice_number}...`,
        });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to create bill",
        description: err?.message || "Please try again.",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submittingAction) onOpenChange(false);
      }}
    >
      <DialogContent className="w-[96vw] max-w-5xl h-[92dvh] sm:h-[86vh] p-0 gap-0 flex flex-col overflow-hidden">
        {/* Top Header */}
        <DialogHeader className="px-4 sm:px-5 pt-4 pb-3 border-b border-border bg-card shrink-0 space-y-2.5 text-left">
          <div className="flex items-start justify-between gap-2 pr-7">
            <div>
              <DialogTitle className="font-serif text-lg sm:text-xl flex items-center gap-2">
                <UtensilsCrossed className="h-5 w-5 text-[#8E6314]" />
                {targetSession
                  ? `Add Items — ${formatTableLabel(targetSession.tableNumber)}`
                  : "Walk-In / Counter Order"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {targetSession
                  ? `Adding items to Session #${targetSession.id}${
                      targetSession.ordersCount > 0
                        ? ` • Current bill: ${formatINR(targetSession.totalAmount)} (${targetSession.ordersCount} ${
                            targetSession.ordersCount === 1 ? "order" : "orders"
                          })`
                        : " • No orders placed yet"
                    }`
                  : "Pick items for customers who didn't scan QR, then print KOT or generate Bill in one tap."}
              </DialogDescription>
            </div>
          </div>

          {/* Table Selector & Optional Guest Info */}
          {targetSession ? (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9] text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{formatTableLabel(targetSession.tableNumber)}</span>
                <span className="opacity-75">• Session #{targetSession.id}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowExtraDetails((prev) => !prev)}
                className={`h-8 px-2.5 text-xs ${showExtraDetails ? "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9]" : ""}`}
              >
                <UserPlus size={13} className="mr-1" />
                Guest Info
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 no-scrollbar flex-1">
                  {quickTableOptions.map((t) => {
                    const isSelected = tableInput.trim() === t;
                    const isActive = t !== "Walk-in" && activeSessions.some((s) => String(s.tableNumber) === t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTableInput(t)}
                        className={`shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all flex items-center gap-1 ${
                          isSelected
                            ? "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9] ring-1 ring-[#8E6314]/30"
                            : "bg-background text-muted-foreground border-border hover:text-foreground"
                        }`}
                      >
                        <span>{t === "Walk-in" ? "Walk-in" : `T${t}`}</span>
                        {isActive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Active table session" />}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={tableInput}
                    onChange={(e) => setTableInput(e.target.value)}
                    placeholder="Table # / Takeaway"
                    aria-label="Table number or label"
                    className="h-8 w-32 sm:w-36 rounded-md border border-input bg-background px-2.5 text-xs font-medium text-foreground"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowExtraDetails((prev) => !prev)}
                    className={`h-8 px-2.5 text-xs ${showExtraDetails ? "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9]" : ""}`}
                  >
                    <UserPlus size={13} className="mr-1" />
                    Guest Info
                  </Button>
                </div>
              </div>

              {matchingActiveSession && (
                <p className="text-[11px] text-emerald-700 font-medium">
                  Joining active Table {matchingActiveSession.tableNumber} session (Session #{matchingActiveSession.id})
                </p>
              )}
            </>
          )}

          {showExtraDetails && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name (optional)"
                className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
              />
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone (optional)"
                className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
              />
            </div>
          )}

          {/* Mobile Tab Bar (< md) */}
          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted/60 p-1 md:hidden">
            <button
              type="button"
              onClick={() => setMobileTab("menu")}
              className={`rounded-md py-1.5 text-xs font-semibold transition-all ${
                mobileTab === "menu" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
              }`}
            >
              Menu Items ({filteredMenu.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("ticket")}
              className={`rounded-md py-1.5 text-xs font-semibold transition-all ${
                mobileTab === "ticket" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground"
              }`}
            >
              Ticket &amp; Print ({cartItemCount})
            </button>
          </div>
        </DialogHeader>

        {/* Main Responsive Split Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* Menu Browser */}
          <div
            className={`md:col-span-7 flex flex-col min-h-0 border-r border-border/70 bg-background ${
              mobileTab === "menu" ? "flex" : "hidden md:flex"
            }`}
          >
            {/* Search & Categories */}
            <div className="p-3 sm:p-4 border-b border-border/70 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search menu items..."
                  className="h-9 w-full rounded-lg border border-input bg-card pl-8 pr-3 text-sm placeholder:text-muted-foreground"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId("all")}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                    selectedCategoryId === "all"
                      ? "bg-[#8E6314] text-white border-[#8E6314]"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  All
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                      selectedCategoryId === cat.id
                        ? "bg-[#8E6314] text-white border-[#8E6314]"
                        : "bg-card text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Menu List */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
              {loadingMenu ? (
                <div className="py-12 flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : filteredMenu.length === 0 ? (
                <p className="py-12 text-center text-xs text-muted-foreground">
                  No matching available menu items.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredMenu.map((item) => {
                    const outOfStock = item.trackInventory && item.stockStatus === "out_of_stock";
                    const hasSizes = Array.isArray(item.sizes) && item.sizes.length > 0;
                    const baseKey = `${item.id}:base`;
                    const baseInCart = cart.find((c) => c.key === baseKey);
                    const imgSrc = failedImgIds.has(item.id) ? null : getImageSrc(item.imageUrl);

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border border-border bg-card p-2.5 sm:p-3 flex flex-col justify-between gap-2 ${
                          outOfStock ? "opacity-55" : ""
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden border border-border/70 bg-[#FAF3E6]/60 shrink-0 flex items-center justify-center">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={item.name}
                                loading="lazy"
                                className="w-full h-full object-cover"
                                onError={() =>
                                  setFailedImgIds((prev) => {
                                    const next = new Set(prev);
                                    next.add(item.id);
                                    return next;
                                  })
                                }
                              />
                            ) : (
                              <UtensilsCrossed className="h-4 w-4 text-[#8E6314]/60" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-foreground leading-snug line-clamp-2">
                                {item.name}
                              </p>
                              <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span>
                                  {item.categoryName || "Menu"}
                                  {outOfStock ? " • Out of Stock" : ""}
                                </span>
                                {(item.walkinOnly || item.categoryWalkinOnly) && (
                                  <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-900 border border-amber-500/30 text-[9px] font-bold uppercase tracking-wider">
                                    Walk-in
                                  </span>
                                )}
                              </p>
                            </div>
                            {!hasSizes && (
                              <span className="text-xs font-bold text-[#8E6314] shrink-0">
                                {formatINR(item.price)}
                              </span>
                            )}
                          </div>
                        </div>

                        {hasSizes ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {item.sizes!.map((sz) => {
                              const szKey = `${item.id}:${sz.label}`;
                              const szEntry = cart.find((c) => c.key === szKey);
                              return (
                                <button
                                  key={sz.label}
                                  type="button"
                                  disabled={Boolean(outOfStock)}
                                  onClick={() => addToCart(item, sz.label, sz.price)}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold transition-all ${
                                    szEntry
                                      ? "bg-[#FAF3E6] border-[#8E6314] text-[#8E6314]"
                                      : "bg-background border-border hover:border-[#ECD7A9] text-foreground"
                                  }`}
                                >
                                  {sz.label} • {formatINR(sz.price)}
                                  {szEntry ? ` (${szEntry.quantity})` : ""}
                                </button>
                              );
                            })}
                          </div>
                        ) : baseInCart ? (
                          <div className="flex items-center justify-end gap-2 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => updateQuantity(baseKey, -1)}
                              className="h-7 w-7 p-0"
                            >
                              <Minus size={12} />
                            </Button>
                            <span className="text-xs font-bold w-5 text-center tabular-nums">
                              {baseInCart.quantity}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={Boolean(outOfStock)}
                              onClick={() => addToCart(item)}
                              className="h-7 w-7 p-0 border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314]"
                            >
                              <Plus size={12} />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(outOfStock)}
                            onClick={() => addToCart(item)}
                            className="h-7 w-full text-xs font-semibold border-[#ECD7A9] bg-[#FAF3E6]/70 text-[#8E6314] hover:bg-[#FAF3E6]"
                          >
                            <Plus size={12} className="mr-1" />
                            Add
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sticky Mobile Review Bar (< md) */}
            {cartItemCount > 0 && (
              <div className="md:hidden border-t border-border bg-card p-3 flex items-center justify-between gap-3 shrink-0">
                <div>
                  <p className="text-xs font-bold text-foreground">
                    {cartItemCount} {cartItemCount === 1 ? "item" : "items"} • {formatINR(subtotal)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {effectiveSession
                      ? `${formatTableLabel(effectiveSession.tableNumber)} • Session #${effectiveSession.id}`
                      : `Table: ${tableInput.trim() || "Walk-in"}`}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setMobileTab("ticket")}
                  className="bg-[#8E6314] hover:bg-[#755110] text-white text-xs font-semibold h-9 px-4"
                >
                  Review &amp; Print →
                </Button>
              </div>
            )}
          </div>

          {/* Ticket / Cart & Checkout Panel */}
          <div
            className={`md:col-span-5 flex flex-col min-h-0 bg-muted/20 ${
              mobileTab === "ticket" ? "flex" : "hidden md:flex"
            }`}
          >
            <div className="px-4 py-2.5 border-b border-border/70 flex items-center justify-between bg-card shrink-0">
              <div className="flex items-center gap-2">
                <ShoppingBag size={14} className="text-[#8E6314]" />
                <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                  {effectiveSession
                    ? `Ticket (${formatShortTableLabel(effectiveSession.tableNumber)} • #${effectiveSession.id})`
                    : `Ticket (${tableInput.trim() || "Walk-in"})`}
                </span>
              </div>
              {cart.length > 0 && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAllItemsPack(!allItemsPacked)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wide transition-colors ${
                      allItemsPacked
                        ? "bg-amber-100 text-amber-800 border-amber-300"
                        : "bg-background text-muted-foreground border-border hover:text-foreground"
                    }`}
                    title="Mark all items to Pack or clear Pack selection"
                  >
                    <Package size={10} />
                    {allItemsPacked ? "All Packed" : "Pack All"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-[11px] text-rose-600 hover:underline font-medium"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
              {cart.length === 0 ? (
                <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center text-muted-foreground">
                  <ShoppingBag className="h-7 w-7 mb-2 opacity-40" />
                  <p className="text-xs font-medium">No items selected yet</p>
                  <p className="text-[11px] opacity-80">Tap menu items to build a KOT or Bill.</p>
                </div>
              ) : (
                cart.map((entry) => (
                  <div
                    key={entry.key}
                    className="rounded-lg border border-border bg-card p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-foreground truncate">
                        {entry.name}
                        {entry.sizeLabel ? ` (${entry.sizeLabel})` : ""}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatINR(entry.price)} × {entry.quantity} ={" "}
                        <span className="font-semibold text-foreground">
                          {formatINR(entry.price * entry.quantity)}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleItemPack(entry.key)}
                        className={`h-7 px-2 rounded-md border text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 transition-colors shrink-0 ${
                          entry.specialInstructions === "PACK"
                            ? "bg-amber-100 text-amber-800 border-amber-300"
                            : "bg-background text-muted-foreground border-border hover:bg-muted/60"
                        }`}
                        title={
                          entry.specialInstructions === "PACK"
                            ? "Marked to Pack (click for Dine-in)"
                            : "Mark this item to Pack"
                        }
                      >
                        <Package size={11} />
                        {entry.specialInstructions === "PACK" ? "Pack" : "Dine"}
                      </button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateQuantity(entry.key, -1)}
                        className="h-7 w-7 p-0"
                      >
                        <Minus size={11} />
                      </Button>
                      <span className="text-xs font-bold w-5 text-center tabular-nums">
                        {entry.quantity}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => updateQuantity(entry.key, 1)}
                        className="h-7 w-7 p-0"
                      >
                        <Plus size={11} />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeItem(entry.key)}
                        className="h-7 w-7 p-0 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={12} />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* One-Shot Print / Bill Action Footer */}
            <div className="border-t border-border bg-card p-3 sm:p-4 space-y-2.5 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-sm font-bold">
                  <span>{effectiveSession ? `New Items (${cartItemCount})` : `Subtotal (${cartItemCount} items)`}</span>
                  <span>{formatINR(subtotal)}</span>
                </div>
                {effectiveSession && effectiveSession.ordersCount > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Existing Session Bill + New</span>
                    <span className="font-semibold text-foreground">
                      {formatINR(existingSessionTotal)} + {formatINR(subtotal)} = {formatINR(combinedSubtotal)}
                    </span>
                  </div>
                )}
              </div>

              {/* Kitchen / KOT Remarks */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="manual-order-remarks"
                    className="text-[11px] font-semibold text-foreground"
                  >
                    Remarks
                  </label>
                  <span className="text-[10px] font-medium text-[#8E6314]">
                    Prints on KOT Ticket
                  </span>
                </div>
                <input
                  id="manual-order-remarks"
                  type="text"
                  maxLength={250}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Add remarks (e.g. Less spicy, No onion, Parcel)..."
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[#8E6314]"
                />
              </div>

              {/* Action 1: Create Order (without KOT) or Create Order & Print KOT */}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  disabled={cart.length === 0 || Boolean(submittingAction)}
                  onClick={() => handleSubmitOrder(false)}
                  variant="outline"
                  className="h-auto min-h-10 py-2 px-2 text-xs font-bold border-border bg-background text-foreground hover:bg-muted/60 leading-tight"
                >
                  {submittingAction === "order" ? (
                    <>
                      <Loader2 size={13} className="mr-1 animate-spin shrink-0" />
                      {effectiveSession ? "Adding..." : "Creating..."}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={13} className="mr-1 shrink-0" />
                      {effectiveSession ? "Add Items (No KOT)" : "Create Order"}
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  disabled={cart.length === 0 || Boolean(submittingAction)}
                  onClick={() => handleSubmitOrder(true)}
                  variant="outline"
                  className="h-auto min-h-10 py-2 px-2 text-xs font-bold border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc] leading-tight"
                >
                  {submittingAction === "kot" ? (
                    <>
                      <Loader2 size={13} className="mr-1 animate-spin shrink-0" />
                      Printing KOT...
                    </>
                  ) : (
                    <>
                      <ChefHat size={13} className="mr-1 shrink-0" />
                      {effectiveSession ? "Add & Print KOT" : "Create Order & Print KOT"}
                    </>
                  )}
                </Button>
              </div>

              {/* Action 1b: Add directly as Served without KOT when targeting an active session */}
              {effectiveSession && (
                <Button
                  type="button"
                  disabled={cart.length === 0 || Boolean(submittingAction)}
                  onClick={handleSubmitServedNoKot}
                  variant="outline"
                  className="w-full h-9 text-xs font-semibold border-border hover:bg-muted/50"
                >
                  {submittingAction === "served" ? (
                    <>
                      <Loader2 size={13} className="mr-1.5 animate-spin" />
                      Adding to Session...
                    </>
                  ) : (
                    <>
                      <Plus size={13} className="mr-1.5" />
                      Add as Served (No KOT)
                    </>
                  )}
                </Button>
              )}

              {/* Action 2: Bill Options & Print Bill */}
              <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Direct Bill Settlement
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={alsoPrintKotWithBill}
                      onChange={(e) => setAlsoPrintKotWithBill(e.target.checked)}
                      className="rounded border-border"
                    />
                    Also print KOT
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    disabled={hasUnservedEarlierOrders}
                    onClick={() => setBillPaymentMode("Cash")}
                    title={hasUnservedEarlierOrders ? "Serve or cancel earlier orders in this session before marking paid" : undefined}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                      billPaymentMode === "Cash"
                        ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Banknote size={13} /> Cash
                  </button>
                  <button
                    type="button"
                    disabled={hasUnservedEarlierOrders}
                    onClick={() => setBillPaymentMode("UPI")}
                    title={hasUnservedEarlierOrders ? "Serve or cancel earlier orders in this session before marking paid" : undefined}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                      billPaymentMode === "UPI"
                        ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Smartphone size={13} /> UPI
                  </button>
                  <button
                    type="button"
                    disabled={hasUnservedEarlierOrders}
                    onClick={() => setPartialModalOpen(true)}
                    title={hasUnservedEarlierOrders ? "Serve or cancel earlier orders in this session before marking paid" : undefined}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                      billPaymentMode === "Partial"
                        ? "border-[#B58428] bg-[#FAF3E6] text-[#8E6314]"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Split size={13} /> Partial
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillPaymentMode("unpaid")}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 transition-all ${
                      billPaymentMode === "unpaid"
                        ? "border-[#8E6314] bg-[#FAF3E6] text-[#8E6314]"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Unpaid
                  </button>
                </div>

                {billPaymentMode === "Partial" && partialSplit && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#ECD7A9] bg-[#FAF3E6]/70 px-2.5 py-1.5 text-[11px] tabular-nums">
                    <span className="text-[#5E544B] font-medium">
                      UPI {formatINR(partialSplit.upiAmount)} + Cash {formatINR(partialSplit.cashAmount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPartialModalOpen(true)}
                      className="font-semibold text-[#8E6314] hover:underline shrink-0"
                    >
                      Edit
                    </button>
                  </div>
                )}

                {hasUnservedEarlierOrders && (
                  <p className="text-[11px] text-amber-700 leading-snug">
                    {effectiveSession?.unservedOrdersCount} earlier order(s) still in progress — serve/cancel them to mark paid, or print updated unpaid bill.
                  </p>
                )}

                {billPaymentMode !== "unpaid" && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground font-medium">Discount (₹):</span>
                    <input
                      type="number"
                      min="0"
                      max={combinedSubtotal}
                      step="1"
                      value={extraDiscountInput}
                      onChange={(e) => setExtraDiscountInput(e.target.value)}
                      placeholder="0"
                      className="h-8 w-24 rounded-md border border-input bg-background px-2 text-right text-xs font-semibold"
                    />
                  </div>
                )}

                {billPaymentMode === "unpaid" ? (
                  <Button
                    type="button"
                    disabled={cart.length === 0 || Boolean(submittingAction)}
                    onClick={() => handleSubmitBill(true)}
                    className="w-full h-10 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {submittingAction === "bill" ? (
                      <>
                        <Loader2 size={14} className="mr-1.5 animate-spin" />
                        Generating &amp; Printing Bill...
                      </>
                    ) : (
                      <>
                        <Receipt size={14} className="mr-1.5" />
                        {effectiveSession && effectiveSession.ordersCount > 0
                          ? `Add & Print Bill (${formatINR(combinedSubtotal)})`
                          : `Create Bill (${formatINR(combinedSubtotal)})`}
                      </>
                    )}
                  </Button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={cart.length === 0 || Boolean(submittingAction)}
                      onClick={() => handleSubmitBill(false)}
                      className="h-10 px-2.5 text-xs font-bold border-emerald-600/40 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/80"
                    >
                      {submittingAction === "pay_close" ? (
                        <>
                          <Loader2 size={13} className="mr-1 animate-spin shrink-0" />
                          Closing...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={13} className="mr-1 shrink-0 text-emerald-700" />
                          <span className="truncate">Pay &amp; Close ({formatINR(payablePreview)})</span>
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      disabled={cart.length === 0 || Boolean(submittingAction)}
                      onClick={() => handleSubmitBill(true)}
                      className="h-10 px-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {submittingAction === "bill" ? (
                        <>
                          <Loader2 size={13} className="mr-1 animate-spin shrink-0" />
                          Printing...
                        </>
                      ) : (
                        <>
                          <Receipt size={13} className="mr-1 shrink-0" />
                          <span className="truncate">Pay &amp; Print Bill ({formatINR(payablePreview)})</span>
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>

      <PartialPaymentModal
        open={partialModalOpen}
        onOpenChange={setPartialModalOpen}
        totalAmount={payablePreview}
        initialUpiAmount={partialSplit?.upiAmount}
        initialCashAmount={partialSplit?.cashAmount}
        onApply={(split) => {
          setPartialSplit(split);
          setBillPaymentMode("Partial");
        }}
      />
    </Dialog>
  );
}
