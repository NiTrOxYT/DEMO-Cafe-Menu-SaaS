import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { calculateDaySellTotal } from "@/lib/analytics/revenue";
import { animateStaggerIn, gsap, prefersReducedMotion, useGSAP } from "@/lib/gsap";
import {
  useGetMe,
  useListOrders,
  getListOrdersQueryKey,
  applyOrderStatusPatchInCache,
  applyOrderItemServedPatchInCache,
  upsertOrderInCache,
  removeOrderFromCache,
  applyPrintJobUpdateInCache,
  getOrderDisplayNumber,
  isCashierRole,
  isLiveSessionOrder,
  updateOrderStatus as apiUpdateOrderStatus,
  updateOrderItemServed as apiUpdateOrderItemServed,
  deleteOrder as apiDeleteOrder,
  getActiveSessions,
  payTableSession,
  closeTableSession,
  finishTableSession,
  updateSessionName,
  generateSessionBill,
  retryPrintJob,
  getPrinterStatus,
  PrinterStatusResponse,
  ActiveTableSessionSummary,
  AdminUserSession,
  Order,
} from "@/lib/api";
import {
  joinAdminRoom,
  onOrderCreated,
  onOrderUpdated,
  onOrderStatusChanged,
  onOrderItemServedChanged,
  onOrderDeleted,
  onSessionCreated,
  onSessionUpdated,
  onSessionFinished,
  onSessionPresenceChanged,
  onPrintJobUpdated,
  onSocketConnect,
} from "@/lib/socket";
import {
  Loader2,
  Clock,
  ChefHat,
  CheckCircle,
  XCircle,
  Trash2,
  RefreshCw,
  Users,
  Check,
  AlertCircle,
  Receipt,
  Utensils,
  Download,
  Printer,
  History,
  FileText,
  RotateCcw,
  Banknote,
  Smartphone,
  SlidersHorizontal,
  ChevronDown,
  Plus,
  Pencil,
  Split,
  Bell,
  QrCode,
  UserCheck,
} from "lucide-react";
import { PrintHistoryDialog } from "@/components/PrintHistoryDialog";
import { PrintPreviewDialog, PrintPreviewTarget } from "@/components/PrintPreviewDialog";
import { ManualOrderDialog, ManualOrderTargetSession } from "@/components/ManualOrderDialog";
import { EditOrderDialog } from "@/components/EditOrderDialog";
import { PartialPaymentModal } from "@/components/PartialPaymentModal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { initOrderNotificationSound, playOrderNotificationSound } from "@/lib/orderSound";
import { showHiddenAdminOrderNotification } from "@/lib/adminPush";

const STATUS_CONFIG: Record<
  string,
  { label: string; color: string; icon: React.ReactNode }
> = {
  pending: {
    label: "Pending",
    color: "bg-amber-500/10 text-amber-800 border-amber-500/30",
    icon: <Clock size={12} />,
  },
  accepted: {
    label: "Accepted",
    color: "bg-indigo-500/10 text-indigo-800 border-indigo-500/30",
    icon: <Check size={12} />,
  },
  preparing: {
    label: "Preparing",
    color: "bg-blue-500/10 text-blue-800 border-blue-500/30",
    icon: <ChefHat size={12} />,
  },
  ready: {
    label: "Ready",
    color: "bg-emerald-500/10 text-emerald-800 border-emerald-500/30",
    icon: <CheckCircle size={12} />,
  },
  served: {
    label: "Served",
    color: "bg-teal-500/10 text-teal-800 border-teal-500/30",
    icon: <Utensils size={12} />,
  },
  completed: {
    label: "Completed",
    color: "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9]",
    icon: <CheckCircle size={12} />,
  },
  cancelled: {
    label: "Cancelled",
    color: "bg-rose-500/10 text-rose-800 border-rose-500/30",
    icon: <XCircle size={12} />,
  },
};

const NEXT_STATUS: Record<string, { next: string; label: string }> = {
  pending: { next: "accepted", label: "Accept Order" },
  accepted: { next: "preparing", label: "Start Preparing" },
  preparing: { next: "ready", label: "Mark Ready" },
  ready: { next: "served", label: "Mark Served" },
};

function formatINR(n: number) {
  return `₹${Math.round(n)}`;
}

const ORDER_DATE_FMT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

const ORDER_TIME_FMT = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

function formatOrderDate(dateStr: string) {
  return ORDER_DATE_FMT.format(new Date(dateStr));
}

function formatOrderTime(dateStr: string) {
  return ORDER_TIME_FMT.format(new Date(dateStr));
}

function formatSessionLife(startIso?: string | null, endIso?: string | null, nowMs?: number): string | null {
  if (!startIso) return null;
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return null;
  const endMs = endIso ? new Date(endIso).getTime() : (nowMs ?? Date.now());
  if (!Number.isFinite(endMs)) return null;
  const totalMins = Math.max(0, Math.floor((endMs - startMs) / 60000));
  if (totalMins < 1) return "< 1m";
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

// Audio helper centralized in @/lib/orderSound (plays /sound/order.mp3)

interface SessionGroup {
  groupKey: string;
  tableNumber: string;
  sessionId?: number;
  session?: ActiveTableSessionSummary;
  isCurrentActive: boolean;
  statusLabel?: string;
  orders: Order[];
  visibleOrders?: Order[];
}

type OrderDateRange = "all" | "today" | "yesterday" | "7days" | "30days" | "custom";

function getIndiaDateKey(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return "";
  const ist = new Date(ms + 19_800_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(
    ist.getUTCDate(),
  ).padStart(2, "0")}`;
}

function shiftDateKey(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function csvCell(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

export default function OrdersPage({
  isActive = true,
  currentUser,
}: { isActive?: boolean; currentUser?: AdminUserSession | null } = {}) {
  const queryClient = useQueryClient();
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const { data: meFallback } = useGetMe({ query: { enabled: !currentUser } });
  const resolvedUser = currentUser ?? meFallback?.user;
  const hideTodaySell = !resolvedUser || isCashierRole(resolvedUser);
  const {
    data: orders = [],
    isLoading,
    refetch: refetchOrders,
  } = useListOrders({ query: { refetchInterval: isActive ? 45000 : false } });
  const [activeSessions, setActiveSessions] = useState<ActiveTableSessionSummary[]>([]);
  const [payingSessionId, setPayingSessionId] = useState<number | null>(null);
  const [payAction, setPayAction] = useState<"close" | "print" | null>(null);
  const [payModal, setPayModal] = useState<{
    sessionId: number;
    tableNumber: string;
    totalAmount: number;
    existingDiscount: number;
    paymentMethod: "Cash" | "UPI" | "Partial" | null;
    upiAmount: number;
    cashAmount: number;
    partialOpen: boolean;
    discountInput: string;
  } | null>(null);
  const [closingSessionId, setClosingSessionId] = useState<number | null>(null);
  const [printPreviewTarget, setPrintPreviewTarget] = useState<PrintPreviewTarget | null>(null);
  const [printerStatus, setPrinterStatus] = useState<PrinterStatusResponse | null>(null);
  const [printHistoryModal, setPrintHistoryModal] = useState<{
    open: boolean;
    sessionId?: number;
    tableNumber?: string;
  }>({ open: false });
  const [closeSessionModal, setCloseSessionModal] = useState<{
    isOpen: boolean;
    sessionId: number;
    tableNumber: string;
    unresolvedOrders: Order[];
  } | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<number | null>(null);
  const [filter, setFilter] = useState<string>("active");
  const [dateRange, setDateRange] = useState<OrderDateRange>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [tableFilter, setTableFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "paid" | "unpaid">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [recordLimit, setRecordLimit] = useState<50 | 100 | 200 | "all">(50);
  const [showFilters, setShowFilters] = useState(false);
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [editingSessionName, setEditingSessionName] = useState("");
  const [savingSessionName, setSavingSessionName] = useState(false);
  const [countdownNowMs, setCountdownNowMs] = useState(() => Date.now());
  const prevExpandedGroupKeyRef = useRef<string | null>(null);
  const [manualOrderOpen, setManualOrderOpen] = useState(false);
  const [manualOrderTarget, setManualOrderTarget] = useState<ManualOrderTargetSession | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellTab, setBellTab] = useState<"unseen" | "recent">("unseen");
  const [unseenOrderIds, setUnseenOrderIds] = useState<number[]>([]);
  const [bellSessionHighlightIds, setBellSessionHighlightIds] = useState<number[]>([]);
  const bellOpenRef = useRef(false);
  bellOpenRef.current = bellOpen;
  const baselineMaxOrderIdRef = useRef<number | null>(null);
  const pendingServedItemIdsRef = useRef<Set<number>>(new Set());
  const { toast } = useToast();
  const toggleItemServedHint = useCallback(
    async (orderId: number, itemId: number, currentlyServed: boolean) => {
      if (pendingServedItemIdsRef.current.has(itemId)) return;
      pendingServedItemIdsRef.current.add(itemId);
      const nextServed = !currentlyServed;
      applyOrderItemServedPatchInCache(queryClient, {
        orderId,
        itemId,
        is_served: nextServed,
      });
      try {
        const result = await apiUpdateOrderItemServed(orderId, itemId, nextServed);
        applyOrderItemServedPatchInCache(queryClient, result);
      } catch (err: any) {
        applyOrderItemServedPatchInCache(queryClient, {
          orderId,
          itemId,
          is_served: currentlyServed,
        });
        toast({
          title: "Failed to update item",
          description: err?.message || "Could not sync served status. Please try again.",
          variant: "destructive",
        });
      } finally {
        pendingServedItemIdsRef.current.delete(itemId);
      }
    },
    [queryClient, toast],
  );
  const ordersScopeRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (isLoading) return;
      animateStaggerIn(".orders-stat-card", { y: 8, duration: 0.24, stagger: 0.025 });
    },
    { scope: ordersScopeRef, dependencies: [isLoading] },
  );

  useEffect(() => {
    if (activeSessions.length === 0) return;
    const hasIdleTimer = activeSessions.some(
      (s) => Boolean(s.autoCloseAt) && (s.ordersCount || 0) === 0,
    );
    setCountdownNowMs(Date.now());
    const id = setInterval(() => setCountdownNowMs(Date.now()), hasIdleTimer ? 1000 : 30000);
    return () => clearInterval(id);
  }, [activeSessions]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 767px)");
    const handleViewportChange = () => {
      if (!mq.matches && ordersScopeRef.current) {
        gsap.set(ordersScopeRef.current.querySelectorAll("[data-session-details]"), {
          clearProps: "display,height,overflow,transform,opacity",
        });
      }
    };
    mq.addEventListener("change", handleViewportChange);
    return () => mq.removeEventListener("change", handleViewportChange);
  }, []);

  useGSAP(
    () => {
      const root = ordersScopeRef.current;
      if (!root) {
        prevExpandedGroupKeyRef.current = expandedGroupKey;
        return;
      }

      const isMobile =
        typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
      const detailsEls = Array.from(root.querySelectorAll<HTMLElement>("[data-session-details]"));
      const chevronEls = Array.from(root.querySelectorAll<HTMLElement>("[data-session-chevron]"));

      if (!isMobile) {
        gsap.set(detailsEls, { clearProps: "display,height,overflow,transform,opacity" });
        prevExpandedGroupKeyRef.current = expandedGroupKey;
        return;
      }

      const prevKey = prevExpandedGroupKeyRef.current;
      prevExpandedGroupKeyRef.current = expandedGroupKey;

      const reduced = prefersReducedMotion();
      for (const chev of chevronEls) {
        const open = chev.dataset.sessionChevron === expandedGroupKey;
        if (reduced) {
          gsap.set(chev, { rotation: open ? 180 : 0 });
        } else {
          gsap.to(chev, { rotation: open ? 180 : 0, duration: 0.22, ease: "power2.out", overwrite: true });
        }
      }

      if (prevKey && prevKey !== expandedGroupKey) {
        const prevEl = detailsEls.find((el) => el.dataset.sessionDetails === prevKey);
        if (prevEl) {
          gsap.killTweensOf(prevEl);
          if (reduced) {
            gsap.set(prevEl, { clearProps: "display,height,overflow,transform,opacity" });
          } else {
            const currentHeight = prevEl.offsetHeight;
            gsap.set(prevEl, { display: "block", overflow: "hidden", height: currentHeight, opacity: 1, y: 0 });
            gsap.to(prevEl, {
              height: 0,
              opacity: 0,
              y: -4,
              duration: 0.22,
              ease: "power2.inOut",
              onComplete: () => {
                gsap.set(prevEl, { clearProps: "display,height,overflow,transform,opacity" });
              },
            });
          }
        }
      }

      if (expandedGroupKey) {
        const nextEl = detailsEls.find((el) => el.dataset.sessionDetails === expandedGroupKey);
        if (nextEl) {
          gsap.killTweensOf(nextEl);
          if (reduced) {
            gsap.set(nextEl, { display: "block", opacity: 1, clearProps: "height,overflow,transform" });
          } else {
            gsap.set(nextEl, { display: "block", overflow: "hidden", height: "auto", opacity: 1, y: 0 });
            const targetHeight = nextEl.scrollHeight;
            gsap.fromTo(
              nextEl,
              { height: 0, opacity: 0, y: -6 },
              {
                height: targetHeight,
                opacity: 1,
                y: 0,
                duration: 0.28,
                ease: "power3.out",
                clearProps: "height,overflow,transform,opacity",
              },
            );
          }
        }
      }
    },
    { scope: ordersScopeRef, dependencies: [expandedGroupKey] },
  );

  const refreshTimerRef = useRef<number | null>(null);
  const pendingRefreshRef = useRef<{ orders: boolean; sessions: boolean }>({
    orders: false,
    sessions: false,
  });

  const fetchOrders = useCallback((cancelInFlight = false) => {
    void refetchOrders({ cancelRefetch: cancelInFlight });
  }, [refetchOrders]);

  const fetchSessions = useCallback(async () => {
    try {
      const sessions = await getActiveSessions();
      setActiveSessions(sessions);
    } catch (err) {
      console.error("Failed to load active sessions:", err);
    }
  }, []);

  const scheduleRefresh = useCallback((ordersNeeded: boolean, sessionsNeeded: boolean) => {
    pendingRefreshRef.current.orders = pendingRefreshRef.current.orders || ordersNeeded;
    pendingRefreshRef.current.sessions = pendingRefreshRef.current.sessions || sessionsNeeded;
    if (refreshTimerRef.current !== null) return;
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      const next = pendingRefreshRef.current;
      pendingRefreshRef.current = { orders: false, sessions: false };
      if (next.orders) fetchOrders(true);
      if (next.sessions) void fetchSessions();
    }, 120);
  }, [fetchOrders, fetchSessions]);

  const fetchPrinterStatus = useCallback(async () => {
    try {
      const status = await getPrinterStatus();
      setPrinterStatus(status);
    } catch {
      // Leave prior status or null if unreachable
    }
  }, []);

  function initiateCloseSession(session: ActiveTableSessionSummary, tableOrders: Order[]) {
    const unresolved = tableOrders.filter((o) =>
      o.status !== "cancelled" && !["served", "completed"].includes(o.status)
    );
    setCloseSessionModal({
      isOpen: true,
      sessionId: session.id,
      tableNumber: String(session.tableNumber),
      unresolvedOrders: unresolved,
    });
  }

  async function handleConfirmCloseSession(sessionId: number, tableNumber: string) {
    try {
      setClosingSessionId(sessionId);
      await closeTableSession(sessionId);
      toast({
        title: `Table ${tableNumber} Session Closed (Unpaid)`,
        description: "Guest QR access ended without recording payment. Orders remain active for staff review.",
      });
      setCloseSessionModal(null);
      fetchSessions();
      fetchOrders();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to close table session",
        description: err.message,
      });
    } finally {
      setClosingSessionId(null);
    }
  }

  function openAddItemsForSession(
    session: ActiveTableSessionSummary,
    ordersCount: number,
    totalAmount: number,
    unservedOrdersCount: number,
  ) {
    setManualOrderTarget({
      id: session.id,
      tableNumber: String(session.tableNumber),
      ordersCount,
      totalAmount,
      unservedOrdersCount,
    });
    setManualOrderOpen(true);
  }

  function openPayModal(sessionId: number, tableNumber: string, totalAmount: number, existingDiscount: number) {
    setPayModal({
      sessionId,
      tableNumber,
      totalAmount,
      existingDiscount,
      paymentMethod: null,
      upiAmount: 0,
      cashAmount: 0,
      partialOpen: false,
      discountInput: "",
    });
  }

  async function handleConfirmPayAndGenerateBill(shouldPrintBill = true) {
    if (!payModal || !payModal.paymentMethod) return;
    const extraDiscount = Math.max(0, Number(payModal.discountInput) || 0);
    if (extraDiscount > payModal.totalAmount) {
      toast({
        variant: "destructive",
        title: "Invalid discount",
        description: `Discount cannot exceed payable total (${formatINR(payModal.totalAmount)}).`,
      });
      return;
    }

    const { sessionId, tableNumber, paymentMethod, upiAmount, cashAmount } = payModal;
    const finalCollected = Math.max(0, payModal.totalAmount - extraDiscount);

    if (paymentMethod === "Partial" && Math.abs((upiAmount + cashAmount) - finalCollected) > 0.05) {
      setPayModal((prev) => (prev ? { ...prev, partialOpen: true } : null));
      toast({
        variant: "destructive",
        title: "Adjust split amounts",
        description: `Set UPI + Cash amounts totaling ${formatINR(finalCollected)}.`,
      });
      return;
    }

    const methodSummary =
      paymentMethod === "Partial"
        ? `Partial: UPI ${formatINR(upiAmount)} + Cash ${formatINR(cashAmount)}`
        : paymentMethod;

    try {
      setPayingSessionId(sessionId);
      setPayAction(shouldPrintBill ? "print" : "close");
      await payTableSession(sessionId, {
        paymentMethod,
        discount: extraDiscount,
        ...(paymentMethod === "Partial" ? { upiAmount, cashAmount } : {}),
      });

      if (!shouldPrintBill) {
        setPayModal(null);
        fetchSessions();
        fetchOrders();
        toast({
          title: `Table ${tableNumber} Paid & Closed (${methodSummary})`,
          description: `Collected ${formatINR(finalCollected)} • No bill printed.`,
        });
        return;
      }

      let billRes: Awaited<ReturnType<typeof generateSessionBill>> | null = null;
      let billErrorMsg: string | null = null;
      try {
        billRes = await generateSessionBill(sessionId, false);
      } catch (billErr: any) {
        billErrorMsg = billErr?.message || "Failed to trigger bill print";
      }

      setPayModal(null);
      fetchSessions();
      fetchOrders();

      const jobStatus = billRes?.printJob?.status;
      const isOnline = billRes?.printerOnline ?? Boolean(printerStatus?.serviceOnline && printerStatus?.printer?.online);

      if (billRes && jobStatus === "PRINTED") {
        toast({
          title: `Table ${tableNumber} Paid & Bill Printed (${paymentMethod})`,
          description: `Collected ${formatINR(finalCollected)} • ${billRes.invoice.invoice_number} sent to thermal printer.`,
        });
      } else if (billErrorMsg || jobStatus === "FAILED" || !isOnline) {
        toast({
          variant: jobStatus === "FAILED" || billErrorMsg ? "destructive" : "default",
          title: `Table ${tableNumber} Marked Paid (${paymentMethod})`,
          description:
            billErrorMsg ||
            billRes?.printJob?.error_message ||
            "Printer offline — opening 80mm bill preview for Browser print.",
        });
        setPrintPreviewTarget({
          type: "INVOICE",
          sessionId,
          tableNumber,
        });
      } else {
        toast({
          title: `Table ${tableNumber} Paid & Printing Bill (${paymentMethod})`,
          description: `Collected ${formatINR(finalCollected)} • Printing ${billRes?.invoice?.invoice_number || "customer bill"}...`,
        });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Payment action failed",
        description: err.message,
      });
    } finally {
      setPayingSessionId(null);
      setPayAction(null);
    }
  }

  const lastActiveSyncRef = useRef(0);

  useEffect(() => {
    if (!isActive) return;
    const now = Date.now();
    if (now - lastActiveSyncRef.current > 10_000) {
      lastActiveSyncRef.current = now;
      void fetchSessions();
      void fetchPrinterStatus();
    }
    const statusPoll = setInterval(fetchPrinterStatus, 20000);
    return () => clearInterval(statusPoll);
  }, [isActive, fetchSessions, fetchPrinterStatus]);

  useEffect(() => {
    initOrderNotificationSound();

    // Join admin realtime updates room
    joinAdminRoom();

    // Listen to Socket.IO order events
    const unsubCreated = onOrderCreated((newOrder) => {
      const isPendingGuestOrder = newOrder?.status === "pending";
      if (isPendingGuestOrder) {
        void showHiddenAdminOrderNotification(newOrder);
      }
      if (isActiveRef.current && isPendingGuestOrder) {
        playOrderNotificationSound();
        toast({
          title: "⚡ New Table Order Received!",
          description: `Table ${newOrder.table_number || newOrder.table_id || 1} placed Order #${getOrderDisplayNumber(newOrder)}`,
        });
      }
      if (newOrder?.id) {
        upsertOrderInCache(queryClient, newOrder);
        if (baselineMaxOrderIdRef.current !== null && newOrder.id > baselineMaxOrderIdRef.current) {
          baselineMaxOrderIdRef.current = newOrder.id;
        }
        if (isPendingGuestOrder) {
          if (bellOpenRef.current) {
            setBellSessionHighlightIds((prev) => (prev.includes(newOrder.id) ? prev : [newOrder.id, ...prev]));
          } else {
            setUnseenOrderIds((prev) => (prev.includes(newOrder.id) ? prev : [newOrder.id, ...prev]));
          }
        }
      }
      if (isActiveRef.current) {
        scheduleRefresh(false, true);
      }
    });

    const unsubUpdated = onOrderUpdated((updatedOrder) => {
      void showHiddenAdminOrderNotification(updatedOrder);
      if (isActiveRef.current) {
        playOrderNotificationSound();
        toast({
          title: "⚡ Order Updated!",
          description: `Items added to Table ${updatedOrder.table_number || updatedOrder.table_id || 1} (Order #${getOrderDisplayNumber(updatedOrder)})`,
        });
      }
      if (updatedOrder?.id) {
        upsertOrderInCache(queryClient, updatedOrder);
        if (bellOpenRef.current) {
          setBellSessionHighlightIds((prev) => (prev.includes(updatedOrder.id) ? prev : [updatedOrder.id, ...prev]));
        } else {
          setUnseenOrderIds((prev) => (prev.includes(updatedOrder.id) ? prev : [updatedOrder.id, ...prev]));
        }
      }
      if (isActiveRef.current) {
        scheduleRefresh(false, true);
      }
    });

    const unsubStatus = onOrderStatusChanged((data) => {
      if (data?.id) {
        applyOrderStatusPatchInCache(queryClient, data);
      }
      if (isActiveRef.current) {
        scheduleRefresh(false, true);
      }
    });

    const unsubItemServed = onOrderItemServedChanged((data) => {
      if (data?.orderId && data?.itemId) {
        applyOrderItemServedPatchInCache(queryClient, data);
      }
    });

    const unsubDeleted = onOrderDeleted((data) => {
      if (data?.id) {
        removeOrderFromCache(queryClient, data.id);
      }
      if (isActiveRef.current) {
        scheduleRefresh(false, true);
      }
    });

    // Listen to Socket.IO table session events
    const unsubSessionCreated = onSessionCreated(() => {
      if (isActiveRef.current) scheduleRefresh(false, true);
    });

    const unsubSessionUpdated = onSessionUpdated(() => {
      if (isActiveRef.current) scheduleRefresh(false, true);
    });

    const unsubSessionFinished = onSessionFinished(() => {
      if (isActiveRef.current) scheduleRefresh(true, true);
    });

    const unsubSessionPresence = onSessionPresenceChanged(({ sessionId, autoCloseAt }) => {
      setActiveSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, autoCloseAt } : s)),
      );
      if (autoCloseAt && isActiveRef.current) setCountdownNowMs(Date.now());
    });

    const unsubPrintJob = onPrintJobUpdated((job) => {
      applyPrintJobUpdateInCache(queryClient, job);
      if (isActiveRef.current) {
        fetchPrinterStatus();
        scheduleRefresh(job?.status === "PRINTED", true);
      }
    });

    const unsubReconnect = onSocketConnect(() => {
      joinAdminRoom();
      if (isActiveRef.current) {
        fetchOrders(true);
        void fetchSessions();
      }
    });

    return () => {
      if (refreshTimerRef.current !== null) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      unsubCreated();
      unsubUpdated();
      unsubStatus();
      unsubItemServed();
      unsubDeleted();
      unsubSessionCreated();
      unsubSessionUpdated();
      unsubSessionFinished();
      unsubSessionPresence();
      unsubPrintJob();
      unsubReconnect();
    };
  }, [queryClient, fetchOrders, fetchSessions, scheduleRefresh]);

  async function updateOrderStatus(id: number, status: string) {
    const previousOrders = applyOrderStatusPatchInCache(queryClient, { id, status });
    try {
      setUpdatingOrderId(id);
      const updated = await apiUpdateOrderStatus(id, status);
      if (updated?.id) {
        upsertOrderInCache(queryClient, {
          ...updated,
          ...(updated.autoKot
            ? {
                kot_job_id: updated.autoKot.jobId,
                kot_print_status: updated.autoKot.status,
                kot_print_error: updated.autoKot.errorMessage ?? null,
              }
            : {}),
        });
      }
      const displayNum = getOrderDisplayNumber(updated || orders.find((o) => o.id === id) || { id });
      if (status === "accepted" && updated?.autoKot) {
        const kot = updated.autoKot;
        if (kot.status === "FAILED") {
          toast({
            variant: "destructive",
            title: `Order #${displayNum} Accepted — KOT Print Failed`,
            description: kot.errorMessage || "Check thermal printer or retry from the order card.",
          });
        } else if (kot.status === "PRINTED") {
          toast({
            title: `Order #${displayNum} Accepted & KOT Printed`,
            description: `${kot.kotNumber || "KOT"} printed to 80mm thermal printer.`,
          });
        } else if (kot.printerOnline === false) {
          toast({
            title: `Order #${displayNum} Accepted — KOT Queued`,
            description: "Windows print agent/printer offline — KOT queued for printing.",
          });
        } else {
          toast({
            title: `Order #${displayNum} Accepted — KOT Printing`,
            description: `${kot.kotNumber || "KOT"} sent to thermal printer.`,
          });
        }
      }
      scheduleRefresh(status === "accepted", true);
    } catch (err: any) {
      if (previousOrders) {
        queryClient.setQueryData(getListOrdersQueryKey(), previousOrders);
      }
      toast({
        variant: "destructive",
        title: "Status update failed",
        description: err.message,
      });
    } finally {
      setUpdatingOrderId(null);
    }
  }

  async function handleRetryKotJob(jobId: number, orderId: number) {
    try {
      setRetryingJobId(jobId);
      const res = await retryPrintJob(jobId);
      const displayNum = getOrderDisplayNumber(orders.find((o) => o.id === orderId) || { id: orderId });
      toast({
        variant: res.printJob.status === "FAILED" ? "destructive" : "default",
        title:
          res.printJob.status === "PRINTED"
            ? `Order #${displayNum} KOT Printed`
            : `Order #${displayNum} KOT ${res.printJob.status}`,
        description:
          res.printJob.status === "PRINTED"
            ? "Sent to 80mm thermal printer."
            : res.printJob.error_message || "Retrying KOT print...",
      });
      fetchOrders();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Retry failed",
        description: err.message,
      });
    } finally {
      setRetryingJobId(null);
    }
  }

  async function deleteOrder(id: number) {
    if (!window.confirm("Are you sure you want to delete this order?")) return;
    const previousOrders = removeOrderFromCache(queryClient, id);
    try {
      await apiDeleteOrder(id);
      scheduleRefresh(false, true);
    } catch (err: any) {
      if (previousOrders) {
        queryClient.setQueryData(getListOrdersQueryKey(), previousOrders);
      }
      toast({
        variant: "destructive",
        title: "Delete failed",
        description: err.message,
      });
    }
  }

  function startEditingSessionName(session: ActiveTableSessionSummary) {
    setEditingSessionId(session.id);
    setEditingSessionName(String(session.tableNumber || ""));
  }

  async function saveSessionName(sessionId: number) {
    const trimmed = editingSessionName.trim();
    if (!trimmed || savingSessionName) return;
    try {
      setSavingSessionName(true);
      const res = await updateSessionName(sessionId, trimmed);
      setActiveSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, tableNumber: res.tableNumber } : s)),
      );
      setEditingSessionId(null);
      setEditingSessionName("");
      toast({
        title: "Session Renamed",
        description: `Updated session name to "${res.tableNumber}".`,
      });
      fetchOrders();
      fetchSessions();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Rename failed",
        description: err.message,
      });
    } finally {
      setSavingSessionName(false);
    }
  }

  // Group orders strictly by session ID to prevent cross-session order leakage
  const tableGroups = useMemo<SessionGroup[]>(() => {
    const groups: SessionGroup[] = [];

    // 1. Active table sessions: exactly one group per active session
    activeSessions.forEach((s) => {
      // Filter orders strictly by this active session ID
      const sessionOrders = orders.filter((o) => o.session_id === s.id);
      groups.push({
        groupKey: `active_session_${s.id}`,
        tableNumber: String(s.tableNumber),
        sessionId: s.id,
        session: s,
        isCurrentActive: true,
        orders: sessionOrders,
      });
    });

    // 2. If viewing "all" or specific status tabs, also include past/closed sessions and historical orders
    if (filter !== "active") {
      const activeSessionIds = new Set(activeSessions.map((s) => s.id));
      const pastSessionsMap = new Map<number, Order[]>();
      const standaloneOrders: Order[] = [];

      orders.forEach((ord) => {
        if (ord.session_id && !activeSessionIds.has(ord.session_id)) {
          if (!pastSessionsMap.has(ord.session_id)) {
            pastSessionsMap.set(ord.session_id, []);
          }
          pastSessionsMap.get(ord.session_id)!.push(ord);
        } else if (!ord.session_id) {
          standaloneOrders.push(ord);
        }
      });

      // Add past sessions
      pastSessionsMap.forEach((pastOrders, sessId) => {
        const tNum = String(pastOrders[0]?.table_number || pastOrders[0]?.table_id || "1");
        const allPaid = pastOrders.every((o) => o.is_paid || o.status === "completed");
        groups.push({
          groupKey: `past_session_${sessId}`,
          tableNumber: tNum,
          sessionId: sessId,
          session: undefined,
          isCurrentActive: false,
          statusLabel: allPaid ? "Paid & Closed" : "Past Session",
          orders: pastOrders,
        });
      });

      // Add standalone / pre-session orders grouped by table if any
      if (standaloneOrders.length > 0) {
        const standaloneByTable = new Map<string, Order[]>();
        standaloneOrders.forEach((ord) => {
          const tNum = String(ord.table_number || ord.table_id || "1");
          if (!standaloneByTable.has(tNum)) standaloneByTable.set(tNum, []);
          standaloneByTable.get(tNum)!.push(ord);
        });
        standaloneByTable.forEach((ordList, tNum) => {
          groups.push({
            groupKey: `standalone_${tNum}`,
            tableNumber: tNum,
            sessionId: undefined,
            session: undefined,
            isCurrentActive: false,
            statusLabel: "History / Prior Orders",
            orders: ordList,
          });
        });
      }
    }

    // Sort: active sessions first (by tableNumber), then past sessions (by sessionId DESC)
    return groups.sort((a, b) => {
      if (a.isCurrentActive && !b.isCurrentActive) return -1;
      if (!a.isCurrentActive && b.isCurrentActive) return 1;
      if (a.isCurrentActive && b.isCurrentActive) {
        const numA = parseInt(a.tableNumber, 10);
        const numB = parseInt(b.tableNumber, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.tableNumber.localeCompare(b.tableNumber);
      }
      return (b.sessionId || 0) - (a.sessionId || 0);
    });
  }, [orders, activeSessions, filter]);

  const tableOptions = useMemo(() => {
    const tableNumbers = new Set(
      orders.map((order) => String(order.table_number || order.table_id || "1")),
    );
    return [...tableNumbers].sort((a, b) => {
      const numericDifference = Number(a) - Number(b);
      return Number.isNaN(numericDifference) || numericDifference === 0
        ? a.localeCompare(b)
        : numericDifference;
    });
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const today = getIndiaDateKey(new Date());
    const activeSessionIds = new Set(activeSessions.map((session) => session.id));
    const normalizedSearch = searchQuery.trim().toLowerCase();

    let startDate = "";
    let endDate = "";
    if (dateRange === "today") {
      startDate = endDate = today;
    } else if (dateRange === "yesterday") {
      startDate = endDate = shiftDateKey(today, -1);
    } else if (dateRange === "7days") {
      startDate = shiftDateKey(today, -6);
      endDate = today;
    } else if (dateRange === "30days") {
      startDate = shiftDateKey(today, -29);
      endDate = today;
    } else if (dateRange === "custom") {
      startDate = dateFrom;
      endDate = dateTo;
    }

    const matches = orders.filter((order) => {
      if (filter === "active" && (!order.session_id || !activeSessionIds.has(order.session_id))) return false;
      if (filter !== "active" && filter !== "all" && filter !== "recent" && order.status !== filter) return false;

      const orderDate = getIndiaDateKey(order.created_at);
      if (startDate && orderDate < startDate) return false;
      if (endDate && orderDate > endDate) return false;

      const tableNumber = String(order.table_number || order.table_id || "1");
      if (tableFilter !== "all" && tableNumber !== tableFilter) return false;
      if (paymentFilter === "paid" && !order.is_paid) return false;
      if (paymentFilter === "unpaid" && order.is_paid) return false;

      if (normalizedSearch) {
        const searchable = [
          getOrderDisplayNumber(order),
          order.id,
          tableNumber,
          order.guest_name,
          order.customer_name,
          order.customer_phone,
          order.pickup_time,
          ...(order.order_items ?? []).map((item) => item.item_name),
        ].join(" ").toLowerCase();
        if (!searchable.includes(normalizedSearch)) return false;
      }
      return true;
    });

    if (filter === "recent") {
      return [...matches].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    }
    return matches;
  }, [orders, activeSessions, filter, dateRange, dateFrom, dateTo, tableFilter, paymentFilter, searchQuery]);

  const displayedOrders = useMemo(() => {
    if (recordLimit === "all") return filteredOrders;
    return filteredOrders.slice(0, recordLimit);
  }, [filteredOrders, recordLimit]);

  const visibleTableGroups = useMemo(() => {
    const visibleOrderIds = new Set(displayedOrders.map((order) => order.id));
    const hasAdvancedFilters = dateRange !== "all"
      || tableFilter !== "all"
      || paymentFilter !== "all"
      || Boolean(searchQuery.trim());

    return tableGroups
      .map((group) => ({
        ...group,
        visibleOrders: group.orders.filter((order) => visibleOrderIds.has(order.id)),
      }))
      .filter((group) => {
        if (filter === "active" && !hasAdvancedFilters) return group.isCurrentActive;
        return group.visibleOrders!.length > 0;
      });
  }, [tableGroups, displayedOrders, filter, dateRange, tableFilter, paymentFilter, searchQuery]);

  function exportFilteredOrders() {
    const headers = [
      "Order ID", "Date (India)", "Time (India)", "Table", "Session ID", "Guest",
      "Status", "Payment", "Items", "Subtotal", "Discount", "Tax", "Total", "Notes",
    ];
    const rows = filteredOrders.map((order) => [
      getOrderDisplayNumber(order),
      formatOrderDate(order.created_at),
      formatOrderTime(order.created_at),
      order.table_number || order.table_id || "1",
      order.session_id ?? "",
      order.guest_name || order.customer_name || "Guest",
      order.status,
      order.is_paid ? "Paid" : "Unpaid",
      (order.order_items ?? []).map((item) => `${item.quantity} x ${item.item_name} @ ${formatINR(item.price)}`).join("; "),
      order.subtotal,
      order.discount ?? 0,
      order.tax,
      order.total,
      order.notes ?? "",
    ]);
    const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blobUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `kusum-kunja-orders-${getIndiaDateKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  const orderHeaderStats = useMemo(() => {
    const counts: Record<string, number> = {
      all: orders.length,
      active: activeSessions.length,
    };
    const activeSessionIds = new Set(activeSessions.map((s) => s.id));
    let inProgressOrdersCount = 0;
    let servedReadyForBillCount = 0;

    for (const o of orders) {
      counts[o.status] = (counts[o.status] ?? 0) + 1;
      if (isLiveSessionOrder(o, activeSessionIds)) {
        if (["pending", "accepted", "preparing", "ready"].includes(o.status)) {
          inProgressOrdersCount++;
        } else if (o.status === "served" && !o.bill_generated) {
          servedReadyForBillCount++;
        }
      }
    }

    const todayDateKey = getIndiaDateKey(new Date());
    const todaySell = calculateDaySellTotal(
      orders as any[],
      (o) => getIndiaDateKey(o.created_at || "") === todayDateKey,
    );

    return {
      counts,
      activeSessionIds,
      inProgressOrdersCount,
      servedReadyForBillCount,
      todaySell,
    };
  }, [orders, activeSessions]);

  const pendingGuestOrders = useMemo(
    () => orders.filter((o) => o.status === "pending"),
    [orders],
  );
  const hasPendingOrders = pendingGuestOrders.length > 0;

  // Replay sound alert periodically for newly received pending orders until accepted
  useEffect(() => {
    if (!isActive || !hasPendingOrders) return;
    const recentThresholdMs = 15 * 60 * 1000;
    const hasRecentPending = pendingGuestOrders.some((o) => {
      const ts = new Date(o.created_at).getTime();
      return Number.isFinite(ts) && Date.now() - ts < recentThresholdMs;
    });
    if (!hasRecentPending) return;

    const timer = window.setInterval(() => {
      playOrderNotificationSound();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [isActive, hasPendingOrders, pendingGuestOrders]);

  // Track newly arrived orders across background polls until admin accepts or opens the bell
  useEffect(() => {
    if (orders.length === 0) return;
    const maxId = orders.reduce((m, o) => (o.id > m ? o.id : m), 0);
    if (baselineMaxOrderIdRef.current === null) {
      baselineMaxOrderIdRef.current = maxId;
      return;
    }
    if (maxId > baselineMaxOrderIdRef.current) {
      const prevMax = baselineMaxOrderIdRef.current;
      baselineMaxOrderIdRef.current = maxId;
      const freshOrders = orders.filter((o) => o.id > prevMax);
      const freshPendingIds = freshOrders.filter((o) => o.status === "pending").map((o) => o.id);
      if (freshPendingIds.length > 0) {
        if (isActiveRef.current) {
          playOrderNotificationSound();
        }
        if (bellOpenRef.current) {
          setBellSessionHighlightIds((prev) => Array.from(new Set([...freshPendingIds, ...prev])));
        } else {
          setUnseenOrderIds((prev) => Array.from(new Set([...freshPendingIds, ...prev])));
        }
      }
    }
  }, [orders]);

  const bellAttentionOrders = useMemo(() => {
    const seenSet = new Set(bellSessionHighlightIds);
    return [...orders]
      .filter((o) => o.status === "pending" || seenSet.has(o.id))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [orders, bellSessionHighlightIds]);

  const bellRecentOrders = useMemo(() => {
    return [...orders]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 50);
  }, [orders]);

  const openOrdersBell = () => {
    setBellSessionHighlightIds(unseenOrderIds);
    setUnseenOrderIds([]);
    setBellTab("unseen");
    setBellOpen(true);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const {
    counts,
    activeSessionIds,
    inProgressOrdersCount,
    servedReadyForBillCount,
    todaySell,
  } = orderHeaderStats;

  return (
    <div ref={ordersScopeRef} className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="font-sans text-xl sm:text-2xl font-bold tracking-[-0.02em] leading-tight text-foreground text-balance">
            Table Orders &amp; Kitchen Workflow
          </h1>
          <p className="text-[13px] sm:text-sm text-[#5E544B] leading-snug max-w-[65ch]">
            Accept guest orders, print KOTs &amp; bills, and settle table sessions.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            onClick={() => {
              setManualOrderTarget(null);
              setManualOrderOpen(true);
            }}
            className="bg-[#8E6314] hover:bg-[#755110] text-white font-semibold active:scale-95 transition-all duration-150 shadow-xs"
          >
            <Plus size={14} className="mr-1.5" />
            New KOT / Bill
          </Button>

          {/* Printer Status Pill */}
          <button
            type="button"
            onClick={() => setPrintHistoryModal({ open: true })}
            title={printerStatus?.printer?.reason || "Click to open Print Queue & History"}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
              printerStatus?.serviceOnline && printerStatus?.printer?.online
                ? "bg-emerald-500/10 text-emerald-800 border-emerald-500/30 hover:bg-emerald-500/15"
                : "bg-rose-500/10 text-rose-800 border-rose-500/30 hover:bg-rose-500/15"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                printerStatus?.serviceOnline && printerStatus?.printer?.online
                  ? "bg-emerald-500"
                  : "bg-rose-500 animate-pulse"
              }`}
            />
            <Printer size={13} />
            <span>
              {printerStatus === null
                ? "Checking Printer..."
                : printerStatus.serviceOnline && printerStatus.printer.online
                ? `Printer Online`
                : `Printer Offline`}
            </span>
            {printerStatus && printerStatus.dbQueue.failedCount > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                {printerStatus.dbQueue.failedCount} Failed
              </span>
            )}
          </button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setPrintHistoryModal({ open: true })}
            className="active:scale-95 transition-all duration-150 hover:shadow-md hover:border-primary/50 hover:bg-primary/5"
          >
            <History size={14} className="mr-2" />
            Print History
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={exportFilteredOrders}
            disabled={filteredOrders.length === 0}
            className="active:scale-95 transition-all duration-150 hover:shadow-md hover:border-primary/50 hover:bg-primary/5"
          >
            <Download size={14} className="mr-2" />
            Export CSV ({filteredOrders.length})
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              fetchOrders();
              fetchSessions();
              fetchPrinterStatus();
            }}
            className="active:scale-95 transition-all duration-150 hover:shadow-md hover:border-primary/50 hover:bg-primary/5"
          >
            <RefreshCw size={14} className="mr-2" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Dashboard Stats */}
      <div
        className={`grid grid-cols-2 gap-3 sm:gap-4 ${
          hideTodaySell ? "md:grid-cols-3" : "md:grid-cols-4"
        }`}
      >
        <div className="orders-stat-card bg-card border border-border rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-[#5E544B]">Active Tables</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight tabular-nums leading-none text-foreground">
            {activeSessions.length}
          </p>
        </div>

        <div className="orders-stat-card bg-card border border-border rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-[#5E544B]">In Progress Orders</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight tabular-nums leading-none text-amber-600">
            {inProgressOrdersCount}
          </p>
        </div>

        <div className="orders-stat-card bg-card border border-border rounded-xl px-4 py-3.5">
          <p className="text-xs font-medium text-[#5E544B]">Served (Ready for Bill)</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight tabular-nums leading-none text-teal-700">
            {servedReadyForBillCount}
          </p>
        </div>

        {!hideTodaySell && (
          <div className="orders-stat-card bg-card border border-border rounded-xl px-4 py-3.5">
            <p className="text-xs font-medium text-[#5E544B]">Today&apos;s Sell</p>
            <p className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight tabular-nums leading-none text-foreground">
              ₹{Math.round(todaySell).toLocaleString("en-IN")}
            </p>
          </div>
        )}
      </div>

      {/* Single Collapsible Filter Trigger & Expandable Filter Options */}
      {(() => {
        const activeFilterCount =
          (filter !== "active" ? 1 : 0) +
          (dateRange !== "all" ? 1 : 0) +
          (tableFilter !== "all" ? 1 : 0) +
          (paymentFilter !== "all" ? 1 : 0) +
          (searchQuery.trim() ? 1 : 0);

        const activeStatusLabel =
          filter === "active"
            ? "Active Tables"
            : filter === "recent"
            ? "Recent Orders"
            : filter.charAt(0).toUpperCase() + filter.slice(1);

        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <div
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-0.5"
                  role="group"
                  aria-label="Order view mode"
                >
                  <button
                    type="button"
                    onClick={() => setFilter("active")}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      filter === "active"
                        ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Active Tables
                    {counts.active !== undefined ? (
                      <span className="ml-1 opacity-80">({counts.active})</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={openOrdersBell}
                    aria-label={
                      hasPendingOrders
                        ? `${pendingGuestOrders.length} pending guest order(s) waiting for acceptance`
                        : unseenOrderIds.length > 0
                        ? `Unseen and recent orders (${unseenOrderIds.length} new)`
                        : "Unseen and recent orders"
                    }
                    title={
                      hasPendingOrders
                        ? `${pendingGuestOrders.length} order(s) waiting to be accepted`
                        : "New / unaccepted table orders & recent orders"
                    }
                    className={`relative inline-flex items-center justify-center h-8 w-8 rounded-md transition-all cursor-pointer ${
                      hasPendingOrders
                        ? "bg-rose-600 text-white border border-rose-700 hover:bg-rose-700 shadow-md shadow-rose-500/40 ring-2 ring-rose-400/70 animate-pulse"
                        : bellOpen || filter === "recent"
                        ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                        : unseenOrderIds.length > 0
                        ? "bg-amber-500/10 text-amber-800 hover:bg-amber-500/20"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                    }`}
                  >
                    <Bell
                      size={15}
                      className={hasPendingOrders || unseenOrderIds.length > 0 ? "animate-bounce" : ""}
                    />
                    {(hasPendingOrders || unseenOrderIds.length > 0) && (
                      <span
                        className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs ${
                          hasPendingOrders
                            ? "bg-white text-rose-700 border border-rose-300"
                            : "bg-rose-600 text-white"
                        }`}
                      >
                        {(() => {
                          const displayCount = hasPendingOrders
                            ? pendingGuestOrders.length
                            : unseenOrderIds.length;
                          return displayCount > 99 ? "99+" : displayCount;
                        })()}
                      </span>
                    )}
                  </button>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={showFilters}
                  onClick={() => setShowFilters((prev) => !prev)}
                  className={`h-9 px-3.5 text-xs font-semibold transition-all ${
                    showFilters || activeFilterCount > 0
                      ? "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9] hover:bg-[#f3e6cc]"
                      : "bg-card text-foreground border-border hover:border-[#ECD7A9]"
                  }`}
                >
                  <SlidersHorizontal size={14} className="mr-2" />
                  <span>Filters</span>
                  <span className="ml-1.5 text-[11px] opacity-80">• {activeStatusLabel}</span>
                  {activeFilterCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-[#8E6314] text-white text-[10px] font-bold">
                      {activeFilterCount}
                    </span>
                  )}
                  <ChevronDown
                    size={14}
                    className={`ml-2 transition-transform duration-200 ${showFilters ? "rotate-180" : ""}`}
                  />
                </Button>

                {activeFilterCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setFilter("active");
                      setDateRange("all");
                      setDateFrom("");
                      setDateTo("");
                      setTableFilter("all");
                      setPaymentFilter("all");
                      setSearchQuery("");
                      setRecordLimit(50);
                    }}
                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw size={12} className="mr-1" />
                    Reset
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-3 flex-wrap justify-end">
                <p className="text-xs text-[#5E544B] tabular-nums" aria-live="polite">
                  Showing {displayedOrders.length} of {filteredOrders.length} matching {filteredOrders.length === 1 ? "order" : "orders"}. Export uses filters.
                </p>
                <div
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-0.5"
                  role="group"
                  aria-label="Records to show"
                >
                  <span className="px-2 text-[11px] font-medium text-muted-foreground">Show</span>
                  {([50, 100, 200, "all"] as const).map((opt) => (
                    <button
                      key={String(opt)}
                      type="button"
                      onClick={() => setRecordLimit(opt)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        recordLimit === opt
                          ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt === "all" ? "All" : opt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {showFilters && (
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                {/* Status Filter Pills */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Order Status
                  </p>
                  <div className="flex gap-2 flex-wrap">
                    {["active", "recent", "all", "pending", "accepted", "preparing", "ready", "served", "completed", "cancelled"].map(
                      (s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setFilter(s)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all border ${
                            filter === s
                              ? "bg-[#FAF3E6] text-[#8E6314] border-[#ECD7A9] shadow-2xs font-bold"
                              : "bg-background text-muted-foreground border-border/80 hover:border-[#ECD7A9] hover:text-foreground"
                          }`}
                        >
                          {s === "active" ? "Active Tables" : s === "recent" ? "Recent Orders" : s.charAt(0).toUpperCase() + s.slice(1)}
                          {counts[s] !== undefined ? (
                            <span className="ml-1 opacity-80">({counts[s]})</span>
                          ) : null}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Historical order filters */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 pt-3 border-t border-border/70">
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Date range
                    <select
                      value={dateRange}
                      onChange={(event) => setDateRange(event.target.value as OrderDateRange)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="all">All dates</option>
                      <option value="today">Today</option>
                      <option value="yesterday">Yesterday</option>
                      <option value="7days">Last 7 days</option>
                      <option value="30days">Last 30 days</option>
                      <option value="custom">Custom range</option>
                    </select>
                  </label>

                  {dateRange === "custom" && (
                    <>
                      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                        From
                        <input
                          type="date"
                          value={dateFrom}
                          max={dateTo || undefined}
                          onChange={(event) => setDateFrom(event.target.value)}
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                        To
                        <input
                          type="date"
                          value={dateTo}
                          min={dateFrom || undefined}
                          onChange={(event) => setDateTo(event.target.value)}
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                        />
                      </label>
                    </>
                  )}

                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Table
                    <select
                      value={tableFilter}
                      onChange={(event) => setTableFilter(event.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="all">All tables</option>
                      {tableOptions.map((tableNumber) => (
                        <option key={tableNumber} value={tableNumber}>Table {tableNumber}</option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Payment
                    <select
                      value={paymentFilter}
                      onChange={(event) => setPaymentFilter(event.target.value as "all" | "paid" | "unpaid")}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="all">Paid & unpaid</option>
                      <option value="paid">Paid</option>
                      <option value="unpaid">Unpaid</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:col-span-2 xl:col-span-1">
                    Search orders
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder="Order, guest, phone, or item"
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Grouped Table List or Chronological Recent Orders Feed */}
      <div className="space-y-6">
        {(() => {
          const renderOrderCard = (order: Order, fallbackTable: string, showTableBadge = false) => {
            const cfg = STATUS_CONFIG[order.status] ?? STATUS_CONFIG.pending;
            const nextStep = NEXT_STATUS[order.status];
            const orderTable = String(order.table_number || order.table_id || fallbackTable);
            const tableLabel = /^\d+$/.test(orderTable.trim()) ? `Table ${orderTable.trim()}` : orderTable.trim();

            return (
              <div
                key={order.id}
                className={`rounded-xl border p-4 flex flex-col justify-between space-y-3 shadow-2xs transition-all relative overflow-hidden ${
                  order.status === "cancelled"
                    ? "bg-rose-50/30 border-rose-200/60 opacity-60"
                    : order.status === "served"
                    ? "bg-teal-50/20 border-teal-200"
                    : "bg-card border-border hover:border-[#ECD7A9]"
                }`}
              >
                {/* Order Header */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold tracking-tight tabular-nums text-foreground">
                        Order #{getOrderDisplayNumber(order)}
                      </span>
                      {showTableBadge && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]">
                          {tableLabel}
                        </span>
                      )}
                      <span
                        className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cfg.color}`}
                      >
                        {cfg.icon} {cfg.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {order.status !== "cancelled" && !order.is_paid && !order.session_is_paid && (
                        <button
                          type="button"
                          onClick={() => setEditingOrder(order)}
                          title="Edit order"
                          className="text-muted-foreground/70 hover:text-[#8E6314] transition-colors p-1 rounded-md hover:bg-[#FAF3E6]"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteOrder(order.id)}
                        title="Delete order"
                        className="text-muted-foreground/60 hover:text-destructive transition-colors p-1 rounded-md hover:bg-destructive/10"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Guest identifier & submission time */}
                  <div className="flex items-center justify-between gap-2 text-xs text-[#5E544B] tabular-nums">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="inline-flex items-center gap-1 font-medium text-stone-700 bg-stone-100 px-2 py-0.5 rounded border border-stone-200 text-[11px]">
                        <Users size={11} />
                        {order.guest_name || (order.guest_member_id ? `Guest #${order.guest_member_id}` : order.customer_name || "Guest")}
                      </span>
                      {order.customer_phone && (
                        <a
                          href={`tel:${order.customer_phone}`}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-stone-700 bg-stone-100 hover:bg-stone-200 px-2 py-0.5 rounded border border-stone-200 text-[11px]"
                        >
                          {order.customer_phone}
                        </a>
                      )}
                      {order.pickup_time && (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[11px]">
                          <Clock size={10} />
                          Pickup: {order.pickup_time}
                        </span>
                      )}
                    </div>
                    <span className="flex flex-col items-end leading-tight text-[11px] shrink-0">
                      <span>{formatOrderDate(order.created_at)}</span>
                      <span>{formatOrderTime(order.created_at)}</span>
                    </span>
                  </div>
                </div>

                {/* Order Items */}
                <div className="space-y-1 border-t border-border pt-2 text-xs">
                  {order.order_items && order.order_items.length > 0 ? (
                    order.order_items.map((item) => {
                      const isMarkedServed = Boolean(item.is_served);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleItemServedHint(order.id, item.id, isMarkedServed)}
                          aria-pressed={isMarkedServed}
                          title={
                            isMarkedServed
                              ? "Marked as served — click to reset"
                              : "Click item to mark green (served)"
                          }
                          className={`w-full flex justify-between items-center text-left rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors cursor-pointer select-none ${
                            isMarkedServed
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                              : "text-muted-foreground hover:bg-muted/60"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0 pr-2">
                            <span
                              className={`w-4 h-4 rounded-full font-bold flex items-center justify-center text-[9px] shrink-0 transition-colors ${
                                isMarkedServed
                                  ? "bg-emerald-600 text-white"
                                  : "bg-primary/10 text-primary"
                              }`}
                            >
                              {item.quantity}
                            </span>
                            <span
                              className={`text-xs transition-colors ${
                                isMarkedServed
                                  ? "text-emerald-700 font-semibold"
                                  : "text-foreground font-medium"
                              }`}
                            >
                              {item.item_name}
                            </span>
                            {item.special_instructions === "PACK" ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold uppercase tracking-wide">
                                Pack
                              </span>
                            ) : item.special_instructions === "DINE-IN" ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold uppercase tracking-wide">
                                Dine-in
                              </span>
                            ) : item.special_instructions ? (
                              <span className="text-[10px] text-muted-foreground italic">
                                ({item.special_instructions})
                              </span>
                            ) : null}
                          </div>
                          <span
                            className={`font-semibold text-xs shrink-0 ${
                              isMarkedServed ? "text-emerald-700" : "text-foreground"
                            }`}
                          >
                            ₹{item.price * item.quantity}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <p className="text-xs text-muted-foreground italic">No items recorded</p>
                  )}
                </div>

                {order.notes && (
                  <p className="text-[11px] text-muted-foreground italic border-t border-border pt-1.5">
                    Note: {order.notes}
                  </p>
                )}

                {/* Order Footer with Individual Status Progression Button */}
                <div className="flex items-center justify-between border-t border-border pt-2">
                  <div>
                    {Number(order.discount) > 0 ? (
                      <div>
                        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <span>Subtotal: {formatINR(order.subtotal)}</span>
                          <span className="text-emerald-600 font-semibold">
                            ({order.promo_code ? `${order.promo_code}: ` : ""}-{formatINR(order.discount ?? 0)})
                          </span>
                        </div>
                        <p className="text-sm font-bold text-foreground">
                          {formatINR(order.total)}
                        </p>
                      </div>
                    ) : (
                      <div>
                        <p className="text-xs text-muted-foreground">Subtotal</p>
                        <p className="text-sm font-bold text-foreground">
                          {formatINR(order.total)}
                        </p>
                      </div>
                    )}
                  </div>

                  {nextStep && (
                    <Button
                      size="sm"
                      disabled={updatingOrderId === order.id}
                      onClick={() => updateOrderStatus(order.id, nextStep.next)}
                      className="text-xs font-semibold"
                    >
                      {updatingOrderId === order.id ? (
                        <Loader2 size={12} className="animate-spin mr-1" />
                      ) : null}
                      {nextStep.label}
                    </Button>
                  )}

                  {order.status === "served" && (
                    <span className="text-xs font-semibold text-teal-700 bg-teal-50 px-2.5 py-1 rounded-full border border-teal-200 flex items-center gap-1">
                      <Utensils size={12} /> Served
                    </span>
                  )}

                  {order.status === "completed" && (
                    <span className="text-xs font-semibold text-stone-700 bg-stone-100 px-2.5 py-1 rounded-full border border-stone-200">
                      ✓ Paid & Closed
                    </span>
                  )}
                </div>

                {/* Per-Order KOT Print / Reprint Action */}
                {order.status !== "cancelled" && (order.order_items?.length ?? 0) > 0 && (() => {
                  const items = order.order_items ?? [];
                  const unprintedCount = items.filter((it) => !it.kot_id).length;
                  const hasPrinted = items.some((it) => Boolean(it.kot_id));
                  const kotPrintStatus =
                    order.kot_print_status ||
                    items.find((it) => it.kot_status)?.kot_status ||
                    (hasPrinted ? "PENDING" : null);

                  const statusLabel =
                    unprintedCount > 0
                      ? hasPrinted
                        ? `${unprintedCount} new item(s) unprinted`
                        : "KOT not printed"
                      : kotPrintStatus === "PRINTED"
                      ? "KOT Printed"
                      : kotPrintStatus === "FAILED"
                      ? `KOT Print Failed${order.kot_print_error ? `: ${order.kot_print_error}` : ""}`
                      : kotPrintStatus === "UNCERTAIN"
                      ? "Verify KOT physical print"
                      : kotPrintStatus === "PROCESSING"
                      ? "KOT Sending to printer..."
                      : "KOT Queued for printer...";

                  const statusToneClass =
                    unprintedCount === 0 && kotPrintStatus === "PRINTED"
                      ? "text-emerald-700 font-medium"
                      : unprintedCount === 0 && kotPrintStatus === "FAILED"
                      ? "text-rose-700 font-medium"
                      : unprintedCount === 0 && (kotPrintStatus === "PENDING" || kotPrintStatus === "PROCESSING" || kotPrintStatus === "UNCERTAIN")
                      ? "text-amber-700 font-medium"
                      : "text-muted-foreground";

                  return (
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-dashed border-border/70">
                      <span className={`text-[11px] truncate ${statusToneClass}`} title={statusLabel}>
                        {statusLabel}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {unprintedCount === 0 && kotPrintStatus === "FAILED" && order.kot_job_id && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={retryingJobId === order.kot_job_id}
                            onClick={() => handleRetryKotJob(order.kot_job_id!, order.id)}
                            className="h-7 px-2.5 text-[11px] font-semibold border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                          >
                            {retryingJobId === order.kot_job_id ? (
                              <Loader2 size={11} className="mr-1 animate-spin" />
                            ) : (
                              <RefreshCw size={11} className="mr-1" />
                            )}
                            Retry Print
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPrintPreviewTarget({
                              type: "KOT",
                              orderId: order.id,
                              tableNumber: orderTable,
                            })
                          }
                          className={`h-7 px-2.5 text-[11px] font-semibold ${
                            unprintedCount > 0
                              ? "border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc]"
                              : "border-stone-200 text-stone-700 hover:bg-stone-100"
                          }`}
                        >
                          {unprintedCount > 0 ? (
                            <>
                              <ChefHat size={12} className="mr-1" />
                              {hasPrinted ? `Print KOT (+${unprintedCount})` : "Print KOT"}
                            </>
                          ) : (
                            <>
                              <RotateCcw size={11} className="mr-1" />
                              {kotPrintStatus === "PRINTED" ? "Reprint KOT" : "Preview / Print"}
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          };

          if (filter === "recent") {
            if (displayedOrders.length === 0) {
              return (
                <div className="text-center py-14 px-6 border border-dashed border-border/90 bg-card/70 rounded-xl space-y-2">
                  <div className="w-11 h-11 rounded-full bg-muted/70 text-[#645A50] mx-auto flex items-center justify-center">
                    <Clock size={20} />
                  </div>
                  <p className="font-semibold text-sm text-foreground">No recent orders found</p>
                  <p className="text-xs text-[#5E544B] max-w-sm mx-auto leading-relaxed">
                    Try adjusting your date range, table, or search filters.
                  </p>
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4">
                {displayedOrders.map((order) =>
                  renderOrderCard(order, String(order.table_number || order.table_id || "1"), true),
                )}
              </div>
            );
          }

          const filteredGroups = visibleTableGroups;

          if (filteredGroups.length === 0) {
            return (
              <div className="text-center py-14 px-6 border border-dashed border-border/90 bg-card/70 rounded-xl space-y-2">
                <div className="w-11 h-11 rounded-full bg-muted/70 text-[#645A50] mx-auto flex items-center justify-center">
                  <Utensils size={20} />
                </div>
                <p className="font-semibold text-sm text-foreground">
                  {filter === "active"
                    ? "No active table sessions right now"
                    : `No orders found for '${filter}'`}
                </p>
                {filter === "active" && (
                  <p className="text-xs text-[#5E544B] max-w-sm mx-auto leading-relaxed">
                    When guests scan a table QR code, or when you add one via New KOT / Bill, active sessions appear here.
                  </p>
                )}
              </div>
            );
          }

          return filteredGroups.map((group) => {
            const activeSession = group.session;
            // Orders for this group filtered by current tab if applicable
            const displayedOrders =
              group.visibleOrders ?? group.orders;

            // Calculate true table bill without duplicate joins
            const validSessionOrders = group.orders.filter((o) => o.status !== "cancelled");
            const tableTotal = validSessionOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
            const tableDiscount = validSessionOrders.reduce((sum, o) => sum + Number(o.discount || 0), 0);

            // Check unserved orders count
            const unservedCount = validSessionOrders.filter(
              (o) => !["served", "cancelled", "completed"].includes(o.status)
            ).length;

            const canPay = Boolean(activeSession) && validSessionOrders.length > 0 && unservedCount === 0;
            const autoCloseSec =
              activeSession?.autoCloseAt && group.orders.length === 0
                ? Math.max(0, Math.ceil((new Date(activeSession.autoCloseAt).getTime() - countdownNowMs) / 1000))
                : null;
            const autoCloseLabel =
              autoCloseSec !== null
                ? autoCloseSec === 0
                  ? "Closing..."
                  : `${Math.floor(autoCloseSec / 60)}:${String(autoCloseSec % 60).padStart(2, "0")}`
                : null;
            const sessionOrigin: "qr" | "admin" | "pickup" | null = activeSession
              ? activeSession.createdBy || (activeSession.membersCount > 0 ? "qr" : "admin")
              : group.sessionId
                ? ((group.orders.find((o) => o.session_created_by)?.session_created_by as "qr" | "admin" | "pickup" | undefined) ??
                  (group.orders.some((o) => o.guest_member_id != null) ? "qr" : "admin"))
                : null;
            const sessionStartIso =
              activeSession?.createdAt ??
              group.orders.find((o) => o.session_created_at)?.session_created_at ??
              null;
            const sessionEndIso = activeSession
              ? null
              : group.orders.find((o) => o.session_finished_at)?.session_finished_at ?? null;
            const sessionLifeLabel =
              activeSession && sessionStartIso
                ? formatSessionLife(sessionStartIso, null, countdownNowMs)
                : sessionStartIso && sessionEndIso
                  ? formatSessionLife(sessionStartIso, sessionEndIso)
                  : null;
            const renderOriginBadge = (compact: boolean) => {
              if (!sessionOrigin) return null;
              const iconSize = compact ? 10 : 11;
              const tone =
                sessionOrigin === "qr"
                  ? "bg-sky-50 text-sky-900 border-sky-200"
                  : sessionOrigin === "admin"
                    ? "bg-violet-50 text-violet-900 border-violet-200"
                    : "bg-stone-100 text-stone-800 border-stone-300";
              const label =
                sessionOrigin === "qr" ? "QR Scan" : sessionOrigin === "admin" ? "Admin" : "Pickup";
              return (
                <span
                  className={`shrink-0 inline-flex items-center gap-1 font-semibold rounded-full border ${
                    compact ? "text-[10px] px-2 py-0.5" : "text-[11px] px-2.5 py-0.5"
                  } ${tone}`}
                >
                  {sessionOrigin === "qr" ? (
                    <QrCode size={iconSize} />
                  ) : sessionOrigin === "admin" ? (
                    <UserCheck size={iconSize} />
                  ) : null}
                  {label}
                </span>
              );
            };

            const renderLifeBadge = (compact: boolean) => {
              if (!sessionLifeLabel) return null;
              const iconSize = compact ? 10 : 11;
              return (
                <span
                  title={sessionStartIso ? `Opened at ${formatOrderTime(sessionStartIso)}` : undefined}
                  className={`shrink-0 inline-flex items-center gap-1 font-semibold rounded-full bg-stone-100 text-stone-800 border border-stone-200 tabular-nums ${
                    compact ? "text-[10px] px-2 py-0.5" : "text-[11px] px-2.5 py-0.5"
                  }`}
                >
                  <Clock size={iconSize} />
                  {activeSession ? `Open ${sessionLifeLabel}` : `Lasted ${sessionLifeLabel}`}
                </span>
              );
            };

            const isExpanded = expandedGroupKey === group.groupKey;
            const trimmedTableNum = group.tableNumber.trim();
            const isNumericTable = /^\d+$/.test(trimmedTableNum);
            const sessionTitle = isNumericTable ? `Table ${trimmedTableNum}` : trimmedTableNum;
            const canRenameSession = Boolean(activeSession);
            const isEditingThisName = Boolean(activeSession) && editingSessionId === activeSession!.id;
            const itemSourceOrders = validSessionOrders.length > 0 ? displayedOrders.filter((o) => o.status !== "cancelled") : displayedOrders;
            const compactItems = itemSourceOrders.flatMap((ord) => ord.order_items ?? []);
            const visibleCompactItems = compactItems.slice(0, 4);
            const hiddenItemsCount = Math.max(0, compactItems.length - visibleCompactItems.length);

            const renderSessionActions = (mobile: boolean) => {
              if (activeSession) {
                return (
                  <div className={mobile ? "space-y-2" : "flex flex-col sm:items-end gap-2"}>
                    <div className={mobile ? "grid grid-cols-2 gap-2" : "flex items-center gap-2 flex-wrap"}>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          openAddItemsForSession(
                            activeSession,
                            validSessionOrders.length,
                            tableTotal,
                            unservedCount,
                          )
                        }
                        className="text-xs font-semibold border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc]"
                      >
                        <Plus size={13} className="mr-1.5" />
                        Add Items
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        disabled={validSessionOrders.length === 0}
                        onClick={() =>
                          setPrintPreviewTarget({
                            type: "INVOICE",
                            sessionId: activeSession.id,
                            tableNumber: group.tableNumber,
                          })
                        }
                        className="text-xs font-semibold border-stone-300 bg-white hover:bg-stone-100 text-stone-900 disabled:opacity-50"
                      >
                        <FileText size={13} className="mr-1.5 text-[#8E6314]" />
                        Generate Bill
                      </Button>

                      <Button
                        size="sm"
                        variant={mobile ? "outline" : "ghost"}
                        onClick={() =>
                          setPrintHistoryModal({
                            open: true,
                            sessionId: activeSession.id,
                            tableNumber: group.tableNumber,
                          })
                        }
                        className="text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        <History size={13} className="mr-1" />
                        Prints
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        disabled={closingSessionId === activeSession.id}
                        onClick={() => initiateCloseSession(activeSession, group.orders)}
                        className="text-xs font-medium border-border hover:bg-stone-100 hover:text-stone-900"
                      >
                        <XCircle size={13} className="mr-1.5 text-amber-700" />
                        Close Session
                      </Button>

                      <Button
                        size="sm"
                        disabled={!canPay || payingSessionId === activeSession.id}
                        onClick={() => openPayModal(activeSession.id, group.tableNumber, tableTotal, tableDiscount)}
                        className={`${mobile ? "col-span-2 h-9 " : ""}${
                          canPay
                            ? "bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
                            : "bg-muted text-muted-foreground border border-border text-xs cursor-not-allowed opacity-70"
                        }`}
                      >
                        <Receipt size={14} className="mr-1.5" />
                        {payingSessionId === activeSession.id
                          ? "Processing Payment..."
                          : `Mark Paid & Generate Bill (${formatINR(tableTotal)})`}
                      </Button>
                    </div>

                    {!canPay && (
                      <p className="text-[11px] text-amber-700 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 flex items-center gap-1">
                        <AlertCircle size={11} className="shrink-0" />
                        <span>
                          {validSessionOrders.length === 0
                            ? "No orders placed yet for this session"
                            : `Must serve or cancel all orders before payment (${unservedCount} in progress)`}
                        </span>
                      </p>
                    )}
                  </div>
                );
              }

              if (!group.sessionId) return null;

              return (
                <div className={mobile ? "grid grid-cols-2 gap-2" : "flex items-center gap-2 flex-wrap self-start sm:self-center"}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={validSessionOrders.length === 0}
                    onClick={() =>
                      setPrintPreviewTarget({
                        type: "INVOICE",
                        sessionId: group.sessionId!,
                        tableNumber: group.tableNumber,
                      })
                    }
                    className="text-xs font-semibold border-stone-300 bg-white hover:bg-stone-100 text-stone-900 disabled:opacity-50"
                  >
                    <FileText size={13} className="mr-1.5 text-[#8E6314]" />
                    Generate Bill
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setPrintHistoryModal({
                        open: true,
                        sessionId: group.sessionId,
                        tableNumber: group.tableNumber,
                      })
                    }
                    className="text-xs font-medium"
                  >
                    <History size={13} className="mr-1.5" />
                    {mobile ? "Prints" : "Print History / Reprint"}
                  </Button>
                </div>
              );
            };

            return (
              <div
                key={group.groupKey}
                className={`orders-session-card bg-card border rounded-2xl p-3.5 md:p-5 space-y-3 md:space-y-4 shadow-xs transition-colors ${
                  isExpanded ? "max-md:border-[#D9BA78]" : "border-border"
                }`}
              >
                {/* Mobile Compact Accordion Trigger (always shows table/walk-in, items, and total price) */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedGroupKey((prev) => (prev === group.groupKey ? null : group.groupKey))
                  }
                  className="md:hidden w-full text-left space-y-2 focus:outline-none"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="font-sans text-[15px] font-bold tracking-[-0.01em] text-foreground truncate">
                        {sessionTitle}
                      </span>
                      {renderOriginBadge(true)}
                      {renderLifeBadge(true)}
                      {unservedCount > 0 ? (
                        <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 border border-amber-500/30 tabular-nums">
                          {unservedCount} active
                        </span>
                      ) : activeSession ? (
                        autoCloseLabel ? (
                          <span
                            title="User closed browser with no orders — session auto-closes when timer hits 0"
                            className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 border border-amber-500/30 tabular-nums"
                          >
                            <Clock size={10} />
                            {autoCloseLabel === "Closing..." ? autoCloseLabel : `Closes in ${autoCloseLabel}`}
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-800 border border-teal-500/25">
                            {validSessionOrders.length > 0 ? "Ready" : "Open"}
                          </span>
                        )
                      ) : (
                        <span className="shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 border border-stone-200">
                          {group.statusLabel || "Past"}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-sans text-[15px] font-bold tabular-nums text-foreground">
                        {formatINR(tableTotal)}
                      </span>
                      <ChevronDown
                        size={16}
                        data-session-chevron={group.groupKey}
                        className="text-muted-foreground shrink-0"
                      />
                    </div>
                  </div>

                  {!isExpanded && (
                    <div className="border-t border-border/60 pt-2 space-y-1">
                      {compactItems.length === 0 ? (
                        <p className="text-xs text-muted-foreground italic">
                          No orders placed yet — tap for options
                        </p>
                      ) : (
                        <>
                          {visibleCompactItems.map((item) => {
                            const isMarkedServed = Boolean(item.is_served);
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 text-xs leading-snug"
                              >
                                <span
                                  className={`truncate ${
                                    isMarkedServed
                                      ? "text-emerald-700 font-semibold"
                                      : "text-foreground/90"
                                  }`}
                                >
                                  <span
                                    className={`font-semibold tabular-nums mr-1 ${
                                      isMarkedServed ? "text-emerald-600" : "text-[#8E6314]"
                                    }`}
                                  >
                                    {item.quantity}×
                                  </span>
                                  {item.item_name}
                                </span>
                                <span
                                  className={`font-medium tabular-nums shrink-0 ${
                                    isMarkedServed ? "text-emerald-700" : "text-[#5E544B]"
                                  }`}
                                >
                                  {formatINR(item.price * item.quantity)}
                                </span>
                              </div>
                            );
                          })}
                          {hiddenItemsCount > 0 && (
                            <p className="text-[11px] font-medium text-[#8E6314]">
                              +{hiddenItemsCount} more {hiddenItemsCount === 1 ? "item" : "items"} · Tap to expand
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </button>

                {/* Desktop Table Header with Session Status & Paid Action */}
                <div className="hidden md:flex md:items-center justify-between gap-3 pb-4 border-b border-border">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      {isEditingThisName && activeSession ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveSessionName(activeSession.id);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={editingSessionName}
                            maxLength={50}
                            autoFocus
                            onChange={(e) => setEditingSessionName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setEditingSessionId(null);
                                setEditingSessionName("");
                              }
                            }}
                            placeholder="Session name (e.g. Rahul or 4)"
                            className="h-8 w-44 rounded-lg border border-[#D9BA78] bg-background px-2.5 text-sm font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-[#B58428]/30"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={!editingSessionName.trim() || savingSessionName}
                            className="h-8 px-2.5 text-xs font-semibold"
                          >
                            {savingSessionName ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={savingSessionName}
                            onClick={() => {
                              setEditingSessionId(null);
                              setEditingSessionName("");
                            }}
                            className="h-8 px-2 text-xs text-muted-foreground"
                          >
                            <XCircle size={13} />
                          </Button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="font-sans text-lg sm:text-xl font-bold tracking-[-0.015em] text-foreground">
                            {sessionTitle}
                          </span>
                          {canRenameSession && activeSession && (
                            <button
                              type="button"
                              onClick={() => startEditingSessionName(activeSession)}
                              title="Edit session name"
                              aria-label={`Edit ${sessionTitle} name`}
                              className="p-1 rounded-md text-muted-foreground hover:text-[#8E6314] hover:bg-[#FAF3E6] transition-colors"
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                        </div>
                      )}
                      {activeSession ? (
                        <>
                          {renderOriginBadge(false)}
                          {renderLifeBadge(false)}
                          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9] flex items-center gap-1 tabular-nums">
                            <Users size={12} />
                            {activeSession.membersCount}/{activeSession.partySize} Guests
                          </span>
                          {activeSession.joinCode && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
                              PIN {activeSession.joinCode}
                            </span>
                          )}
                          <span className="text-xs font-medium text-[#5E544B] tabular-nums">
                            Session #{activeSession.id}
                          </span>
                          {autoCloseLabel && (
                            <span
                              title="User closed browser with no orders — session auto-closes when timer hits 0"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 border border-amber-500/30 tabular-nums"
                            >
                              <Clock size={11} />
                              {autoCloseLabel === "Closing..." ? autoCloseLabel : `Closes in ${autoCloseLabel}`}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          {renderOriginBadge(false)}
                          {renderLifeBadge(false)}
                          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-stone-100 text-stone-700 border border-stone-200 tabular-nums">
                            {group.statusLabel || "Past Session"} {group.sessionId ? `(#${group.sessionId})` : ""}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 text-xs text-[#5E544B] tabular-nums">
                      <span>
                        {validSessionOrders.length} {validSessionOrders.length === 1 ? "order" : "orders"} placed
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-foreground">
                        Total Bill: {formatINR(tableTotal)}
                      </span>
                    </div>
                  </div>

                  {renderSessionActions(false)}
                </div>

                {/* Expandable Body (accordion-controlled via GSAP on mobile, always visible on desktop) */}
                <div
                  data-session-details={group.groupKey}
                  data-open={isExpanded ? "true" : "false"}
                  className="max-md:data-[open=false]:hidden space-y-3 md:space-y-4 max-md:border-t max-md:border-border/70 max-md:pt-3"
                >
                  {/* Mobile-only Session Metadata & Controls revealed on expand */}
                  <div className="md:hidden space-y-2.5">
                    {isEditingThisName && activeSession && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          saveSessionName(activeSession.id);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={editingSessionName}
                          maxLength={50}
                          autoFocus
                          onChange={(e) => setEditingSessionName(e.target.value)}
                          placeholder="Session name (e.g. Rahul or 4)"
                          className="h-8 flex-1 min-w-0 rounded-lg border border-[#D9BA78] bg-background px-2.5 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-[#B58428]/30"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={!editingSessionName.trim() || savingSessionName}
                          className="h-8 px-2.5 text-xs font-semibold"
                        >
                          {savingSessionName ? <Loader2 size={12} className="animate-spin" /> : "Save"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={savingSessionName}
                          onClick={() => {
                            setEditingSessionId(null);
                            setEditingSessionName("");
                          }}
                          className="h-8 px-2 text-xs text-muted-foreground"
                        >
                          Cancel
                        </Button>
                      </form>
                    )}

                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[#5E544B] tabular-nums">
                      {activeSession ? (
                        <>
                          {canRenameSession && !isEditingThisName && (
                            <button
                              type="button"
                              onClick={() => startEditingSessionName(activeSession)}
                              className="font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-700 border border-stone-200 inline-flex items-center gap-1 hover:bg-[#FAF3E6] hover:text-[#8E6314] hover:border-[#ECD7A9]"
                            >
                              <Pencil size={10} />
                              Rename
                            </button>
                          )}
                          {renderOriginBadge(true)}
                          {renderLifeBadge(true)}
                          <span className="font-semibold px-2 py-0.5 rounded-full bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9] inline-flex items-center gap-1">
                            <Users size={11} />
                            {activeSession.membersCount}/{activeSession.partySize} Guests
                          </span>
                          {activeSession.joinCode && (
                            <span className="font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                              PIN {activeSession.joinCode}
                            </span>
                          )}
                          <span>Session #{activeSession.id}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : group.sessionId ? (
                        <>
                          <span>Session #{group.sessionId}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : null}
                      <span>
                        {validSessionOrders.length} {validSessionOrders.length === 1 ? "order" : "orders"}
                      </span>
                    </div>

                    {renderSessionActions(true)}
                  </div>

                  {/* Individual Orders for this Table */}
                  {displayedOrders.length === 0 ? (
                    <div className="py-5 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-background/50">
                      {group.isCurrentActive ? (
                        <div className="space-y-2.5">
                          <p>No orders placed yet for {sessionTitle} in this session.</p>
                          {activeSession && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                openAddItemsForSession(
                                  activeSession,
                                  validSessionOrders.length,
                                  tableTotal,
                                  unservedCount,
                                )
                              }
                              className="text-xs font-semibold border-[#ECD7A9] bg-[#FAF3E6] text-[#8E6314] hover:bg-[#f3e6cc]"
                            >
                              <Plus size={13} className="mr-1.5" />
                              Add Items to Session #{activeSession.id}
                            </Button>
                          )}
                        </div>
                      ) : (
                        `No orders matching the current filter for ${sessionTitle}.`
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4 pt-0.5">
                    {[...displayedOrders]
                      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
                      .map((order) => renderOrderCard(order, group.tableNumber))}
                  </div>
                )}
                </div>
              </div>
            );
          });
        })()}
      </div>

      {/* Close Session Confirmation Dialog */}
      <Dialog
        open={Boolean(closeSessionModal?.isOpen)}
        onOpenChange={(open) => {
          if (!open) setCloseSessionModal(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground font-serif text-lg">
              <XCircle className="text-amber-600" size={20} />
              Close Session for Table {closeSessionModal?.tableNumber}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              End guest access for Table {closeSessionModal?.tableNumber} without marking the bill as paid.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2">
            {closeSessionModal?.unresolvedOrders && closeSessionModal.unresolvedOrders.length > 0 ? (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                  <AlertCircle size={15} className="text-amber-700 shrink-0" />
                  <span>
                    ⚠️ {closeSessionModal.unresolvedOrders.length} Unresolved Order(s) in Progress
                  </span>
                </div>
                <p className="text-[11px] text-amber-900/80 leading-relaxed">
                  The following orders have not been served or cancelled yet. They remain open for staff to continue kitchen prep and review:
                </p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {closeSessionModal.unresolvedOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="bg-background/90 border border-amber-300/50 rounded-lg p-2 text-xs flex justify-between items-center"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 font-bold text-foreground">
                          <span>Order #{getOrderDisplayNumber(ord)}</span>
                          <span className="text-[10px] font-normal text-muted-foreground">
                            ({ord.guest_name || "Guest"})
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate max-w-[200px]">
                          {ord.order_items?.map((it) => `${it.quantity}x ${it.item_name}`).join(", ") || "Items"}
                        </p>
                      </div>
                      <div className="text-right space-y-0.5">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase border bg-amber-100 text-amber-800 border-amber-300">
                          {ord.status}
                        </span>
                        <div className="text-[11px] font-bold text-foreground">
                          {formatINR(ord.total)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs text-muted-foreground">
                All placed orders for Table {closeSessionModal?.tableNumber} are already served or cancelled.
              </div>
            )}

            <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-1.5 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground text-xs">When you close this session:</p>
              <ul className="list-disc list-inside space-y-1 text-[11px]">
                <li>Guest QR access will be immediately revoked and disconnected.</li>
                <li>The bill will remain <strong>UNPAID</strong> (payment is not recorded).</li>
                <li>All orders and history are <strong>100% PRESERVED</strong> for kitchen staff review.</li>
              </ul>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCloseSessionModal(null)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={closingSessionId === closeSessionModal?.sessionId}
              onClick={() => {
                if (closeSessionModal) {
                  handleConfirmCloseSession(closeSessionModal.sessionId, closeSessionModal.tableNumber);
                }
              }}
              className="text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white"
            >
              {closingSessionId === closeSessionModal?.sessionId ? (
                <>
                  <Loader2 size={12} className="animate-spin mr-1.5" />
                  Closing Session...
                </>
              ) : (
                `Close Session (Leave Unpaid)`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintHistoryDialog
        open={printHistoryModal.open}
        onOpenChange={(open) => setPrintHistoryModal((prev) => ({ ...prev, open }))}
        sessionId={printHistoryModal.sessionId}
        tableNumber={printHistoryModal.tableNumber}
        onUpdated={() => {
          fetchSessions();
          fetchOrders();
          fetchPrinterStatus();
        }}
      />

      <PrintPreviewDialog
        target={printPreviewTarget}
        onClose={() => setPrintPreviewTarget(null)}
        printerStatus={printerStatus}
        onPrinted={() => {
          fetchOrders();
          fetchSessions();
          fetchPrinterStatus();
        }}
      />

      <ManualOrderDialog
        open={manualOrderOpen}
        onOpenChange={(open) => {
          setManualOrderOpen(open);
          if (!open) setManualOrderTarget(null);
        }}
        activeSessions={activeSessions}
        existingTableNumbers={tableOptions}
        printerStatus={printerStatus}
        targetSession={manualOrderTarget}
        onCompleted={() => {
          fetchOrders();
          fetchSessions();
          fetchPrinterStatus();
        }}
        onOpenBillPreview={(sessionId, tableNumber) =>
          setPrintPreviewTarget({
            type: "INVOICE",
            sessionId,
            tableNumber,
          })
        }
      />

      <EditOrderDialog
        order={editingOrder}
        open={Boolean(editingOrder)}
        onOpenChange={(open) => {
          if (!open) setEditingOrder(null);
        }}
        onSaved={(updated) => {
          upsertOrderInCache(queryClient, updated);
          void fetchSessions();
        }}
      />

      {/* Payment Method & Generate Bill Dialog */}
      <Dialog
        open={Boolean(payModal)}
        onOpenChange={(open) => {
          if (!open && !payingSessionId) setPayModal(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-serif text-lg flex items-center gap-2">
              <Receipt className="text-emerald-700" size={20} />
              Mark Paid & Generate Bill — Table {payModal?.tableNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Select how the customer paid before generating the paid bill.
            </DialogDescription>
          </DialogHeader>

          {payModal && (() => {
            const extraDiscount = Math.max(0, Number(payModal.discountInput) || 0);
            const finalTotal = Math.max(0, payModal.totalAmount - extraDiscount);
            const partialBalanced =
              payModal.paymentMethod === "Partial" &&
              Math.abs((payModal.upiAmount + payModal.cashAmount) - finalTotal) <= 0.05;

            return (
              <div className="space-y-4 py-2">
                {/* Payment Method Selection */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-foreground">Payment Method *</p>
                  <div className="grid grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPayModal((prev) => prev ? { ...prev, paymentMethod: "Cash" } : null)}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3.5 text-sm font-semibold transition-all ${
                        payModal.paymentMethod === "Cash"
                          ? "border-emerald-600 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-500/20"
                          : "border-border bg-card hover:bg-muted/50 text-foreground"
                      }`}
                    >
                      <Banknote size={20} className={payModal.paymentMethod === "Cash" ? "text-emerald-700" : "text-muted-foreground"} />
                      <span>Cash</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayModal((prev) => prev ? { ...prev, paymentMethod: "UPI" } : null)}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3.5 text-sm font-semibold transition-all ${
                        payModal.paymentMethod === "UPI"
                          ? "border-emerald-600 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-500/20"
                          : "border-border bg-card hover:bg-muted/50 text-foreground"
                      }`}
                    >
                      <Smartphone size={20} className={payModal.paymentMethod === "UPI" ? "text-emerald-700" : "text-muted-foreground"} />
                      <span>UPI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPayModal((prev) => (prev ? { ...prev, partialOpen: true } : null))
                      }
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3.5 text-sm font-semibold transition-all ${
                        payModal.paymentMethod === "Partial"
                          ? "border-[#B58428] bg-[#FAF3E6] text-[#8E6314] ring-2 ring-[#B58428]/20"
                          : "border-border bg-card hover:bg-muted/50 text-foreground"
                      }`}
                    >
                      <Split size={20} className={payModal.paymentMethod === "Partial" ? "text-[#8E6314]" : "text-muted-foreground"} />
                      <span>Partial</span>
                    </button>
                  </div>

                  {payModal.paymentMethod === "Partial" && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#ECD7A9] bg-[#FAF3E6]/70 px-3 py-2 text-xs">
                      <span className="font-medium text-[#5E544B] tabular-nums">
                        UPI {formatINR(payModal.upiAmount)} + Cash {formatINR(payModal.cashAmount)}
                        {!partialBalanced && (
                          <span className="ml-1.5 text-rose-700 font-semibold">(Needs update)</span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPayModal((prev) => (prev ? { ...prev, partialOpen: true } : null))
                        }
                        className="font-semibold text-[#8E6314] hover:underline shrink-0"
                      >
                        Edit split
                      </button>
                    </div>
                  )}
                </div>

                {/* Optional Additional Discount */}
                <div className="space-y-1.5">
                  <label htmlFor="sessionDiscount" className="text-xs font-semibold text-foreground block">
                    Additional Discount (₹, optional)
                  </label>
                  <input
                    id="sessionDiscount"
                    type="number"
                    min="0"
                    max={payModal.totalAmount}
                    step="0.01"
                    value={payModal.discountInput}
                    onChange={(e) => setPayModal((prev) => prev ? { ...prev, discountInput: e.target.value } : null)}
                    placeholder="0"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  />
                  {payModal.existingDiscount > 0 && (
                    <p className="text-[11px] text-emerald-700">
                      Order offer discount already applied: -{formatINR(payModal.existingDiscount)}
                    </p>
                  )}
                </div>

                {/* Summary Box */}
                <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-1 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Session Bill Amount</span>
                    <span>{formatINR(payModal.totalAmount)}</span>
                  </div>
                  {extraDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-medium">
                      <span>Additional Discount</span>
                      <span>-{formatINR(extraDiscount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm text-foreground pt-1 border-t border-border">
                    <span>Amount Paid</span>
                    <span>{formatINR(finalTotal)}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          <DialogFooter className="gap-2 sm:gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(payingSessionId)}
              onClick={() => setPayModal(null)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!payModal?.paymentMethod || Boolean(payingSessionId)}
              onClick={() => handleConfirmPayAndGenerateBill(false)}
              className="text-xs font-semibold border-emerald-600/40 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/80"
            >
              {payingSessionId && payAction === "close" ? (
                <>
                  <Loader2 size={13} className="mr-1.5 animate-spin" />
                  Closing...
                </>
              ) : (
                <>
                  <CheckCircle size={13} className="mr-1.5 text-emerald-700" />
                  Pay &amp; Close
                </>
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!payModal?.paymentMethod || Boolean(payingSessionId)}
              onClick={() => handleConfirmPayAndGenerateBill(true)}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              {payingSessionId && payAction === "print" ? (
                <>
                  <Loader2 size={13} className="mr-1.5 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Receipt size={13} className="mr-1.5" />
                  Pay &amp; Print Bill
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PartialPaymentModal
        open={Boolean(payModal?.partialOpen)}
        onOpenChange={(open) =>
          setPayModal((prev) => (prev ? { ...prev, partialOpen: open } : null))
        }
        totalAmount={
          payModal ? Math.max(0, payModal.totalAmount - (Math.max(0, Number(payModal.discountInput) || 0))) : 0
        }
        initialUpiAmount={payModal?.upiAmount}
        initialCashAmount={payModal?.cashAmount}
        onApply={({ upiAmount, cashAmount }) =>
          setPayModal((prev) =>
            prev
              ? {
                  ...prev,
                  paymentMethod: "Partial",
                  upiAmount,
                  cashAmount,
                  partialOpen: false,
                }
              : null,
          )
        }
      />

      {/* Order Bell Dialog: Unseen / Unaccepted Orders + Recent Orders */}
      <Dialog open={bellOpen} onOpenChange={setBellOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-serif text-lg">
              <Bell size={18} className="text-[#8E6314]" />
              <span>Order Alerts &amp; Recent Orders</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Review unseen arrivals and unaccepted table orders, or switch to recent orders.
            </DialogDescription>
          </DialogHeader>

          {/* Modal Tabs */}
          <div className="flex items-center justify-between gap-2 flex-wrap border-b border-border pb-2.5">
            <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setBellTab("unseen")}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  bellTab === "unseen"
                    ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Unseen &amp; Unaccepted ({bellAttentionOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setBellTab("recent")}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  bellTab === "recent"
                    ? "bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Recent Orders ({bellRecentOrders.length})
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFilter("recent");
                setBellOpen(false);
              }}
              className="h-8 text-xs font-semibold"
            >
              Open Full Recent Orders View
            </Button>
          </div>

          {/* Orders List */}
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 py-1">
            {(() => {
              const list = bellTab === "unseen" ? bellAttentionOrders : bellRecentOrders;
              const highlightSet = new Set(bellSessionHighlightIds);

              if (list.length === 0) {
                return (
                  <div className="py-12 text-center space-y-2.5">
                    <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-700 mx-auto flex items-center justify-center border border-emerald-200">
                      <CheckCircle size={18} />
                    </div>
                    <p className="text-sm font-semibold text-foreground">
                      {bellTab === "unseen"
                        ? "No unseen or unaccepted orders"
                        : "No recent orders found"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {bellTab === "unseen"
                        ? "All new table orders have been seen and accepted."
                        : "Orders will appear here as soon as guests place them."}
                    </p>
                    {bellTab === "unseen" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setBellTab("recent")}
                        className="mt-1 text-xs font-semibold"
                      >
                        See Recent Orders
                      </Button>
                    )}
                  </div>
                );
              }

              return list.map((order) => {
                const cfg = STATUS_CONFIG[order.status] ?? STATUS_CONFIG.pending;
                const orderTable = String(order.table_number || order.table_id || "1").trim();
                const tableLabel = /^\d+$/.test(orderTable) ? `Table ${orderTable}` : orderTable;
                const isNew = highlightSet.has(order.id);
                const isPending = order.status === "pending";

                return (
                  <div
                    key={order.id}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      isPending
                        ? "bg-amber-50/50 border-amber-300/70"
                        : "bg-card border-border"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold tabular-nums text-foreground">
                          Order #{getOrderDisplayNumber(order)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FAF3E6] text-[#8E6314] border border-[#ECD7A9]">
                          {tableLabel}
                        </span>
                        {isNew && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-600 text-white">
                            New
                          </span>
                        )}
                        <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cfg.color}`}>
                          {cfg.icon} {cfg.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {formatOrderDate(order.created_at)} · {formatOrderTime(order.created_at)}
                      </span>
                    </div>

                    <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">
                        {order.guest_name || order.customer_name || "Guest"}:
                      </span>
                      <span>
                        {(order.order_items ?? [])
                          .map((it) => `${it.quantity}× ${it.item_name}`)
                          .join(", ") || "No items recorded"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                      <span className="text-sm font-bold tabular-nums text-foreground">
                        {formatINR(order.total)}
                        {Number(order.discount) > 0 && (
                          <span className="ml-1.5 text-[11px] font-semibold text-emerald-700">
                            (-{formatINR(order.discount ?? 0)})
                          </span>
                        )}
                      </span>

                      <div className="flex items-center gap-2">
                        {isPending && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={updatingOrderId === order.id}
                            onClick={() => updateOrderStatus(order.id, "accepted")}
                            className="h-7 px-3 text-xs font-semibold bg-[#8E6314] hover:bg-[#755110] text-white"
                          >
                            {updatingOrderId === order.id ? (
                              <Loader2 size={12} className="animate-spin mr-1" />
                            ) : null}
                            Accept Order
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
