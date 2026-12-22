import { useEffect, useRef, useState } from "react";
import { getOrder, getOrderDisplayNumber } from "@/lib/api";
import { joinOrderRoom, onOrderUpdated, onOrderStatusChanged, onSocketConnect, onSessionFinished } from "@/lib/socket";
import { ArrowLeft, Clock, ChefHat, CheckCircle, Sparkles, Receipt } from "lucide-react";
import { animateStaggerIn, gsap, prefersReducedMotion, useGSAP } from "@/lib/gsap";

const DARK = "#FAF8F5";
const DARK_CARD = "#FFFFFF";
const DARK_ELEVATED = "#F5F0E8";
const CREAM = "#1C1815";
const MUTED = "#78716A";
const AMBER = "#B58428";
const AMBER_LIGHT = "#9C6F1E";
const BORDER = "#E8E2D8";
const GOLD_GRADIENT = "linear-gradient(135deg, #B58428 0%, #D4A84D 45%, #9C6F1E 100%)";

const STATUS_META: Record<string, { label: string; icon: React.ReactNode; color: string; bg: string; step: number }> = {
  pending: {
    label: "Order received",
    icon: <Clock size={16} />,
    color: "#D97706",
    bg: "#FEF6E7",
    step: 1,
  },
  accepted: {
    label: "Accepted by staff",
    icon: <CheckCircle size={16} />,
    color: "#4F46E5",
    bg: "#EEF2FF",
    step: 2,
  },
  preparing: {
    label: "Being prepared",
    icon: <ChefHat size={16} />,
    color: "#2563EB",
    bg: "#EFF6FF",
    step: 3,
  },
  ready: {
    label: "Ready to serve",
    icon: <Sparkles size={16} />,
    color: "#B58428",
    bg: "#FAF4E8",
    step: 4,
  },
  served: {
    label: "Served at table",
    icon: <CheckCircle size={16} />,
    color: "#0D9488",
    bg: "#F0FDFA",
    step: 5,
  },
  completed: {
    label: "Served & Completed",
    icon: <CheckCircle size={16} />,
    color: "#2E8540",
    bg: "#EDF5EE",
    step: 5,
  },
};

const STEPS = [
  { key: "pending", label: "Received" },
  { key: "accepted", label: "Accepted" },
  { key: "preparing", label: "Preparing" },
  { key: "ready", label: "Ready" },
  { key: "served", label: "Served" },
];

function formatINR(amount: number) {
  return `₹${Math.round(amount)}`;
}

export default function CurrentOrder() {
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const orderScopeRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (!order) return;
      animateStaggerIn(".order-stagger", { y: 12, duration: 0.38, stagger: 0.05 });
      animateStaggerIn(".order-item-row", { y: 8, duration: 0.3, stagger: 0.035, delay: 0.1 });

      if (!prefersReducedMotion()) {
        gsap.to(".order-step-halo", {
          scale: 1.38,
          opacity: 0,
          duration: 1.4,
          repeat: -1,
          ease: "power2.out",
        });
      }
    },
    { scope: orderScopeRef, dependencies: [order?.id, order?.status], revertOnUpdate: true },
  );

  const getOrderContext = () => {
    if (typeof window === "undefined") {
      return { tableNumber: "1", orderId: null, token: "", guestToken: "" };
    }
    const params = new URLSearchParams(window.location.search);
    const tableParam = params.get("table");
    const orderParam = params.get("orderId") || params.get("order");

    const tableNumber = tableParam || "1";
    const storedOrderId = localStorage.getItem(`activeOrderId_${tableNumber}`) || localStorage.getItem("lastKnownOrderId");
    const orderId = orderParam || storedOrderId;

    return { tableNumber, orderId: orderId ? Number(orderId) : null, token: "", guestToken: "" };
  };

  async function fetchLatestOrder() {
    const { tableNumber, orderId, token, guestToken } = getOrderContext();

    if (!orderId) {
      setOrder(null);
      setLoading(false);
      return;
    }

    try {
      const data = await getOrder(orderId, token, guestToken);
      if (!data || data.is_paid || data.is_active === false) {
        localStorage.removeItem(`activeOrderId_${tableNumber}`);
        setOrder(null);
        setLoading(false);
        return;
      }
      setOrder(data);
    } catch {
      setOrder(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchLatestOrder();

    const { orderId, token } = getOrderContext();
    if (orderId) {
      joinOrderRoom(orderId, token);
    }

    // Immediately update order state when status change arrives via WebSocket
    const unsubStatus = onOrderStatusChanged((payload) => {
      const { tableNumber, orderId: activeId } = getOrderContext();
      if (activeId && payload.id === activeId) {
        if (!payload.is_active || payload.is_paid) {
          localStorage.removeItem(`activeOrderId_${tableNumber}`);
          setOrder(null);
        } else {
          // Instant optimistic local update
          setOrder((prev: any) =>
            prev
              ? {
                  ...prev,
                  status: payload.status,
                  is_active: payload.is_active,
                  is_paid: payload.is_paid,
                }
              : prev
          );
          // Background fetch to ensure full line items and bill details stay in sync
          fetchLatestOrder();
        }
      }
    });

    const unsubUpdated = onOrderUpdated((updatedOrder) => {
      const { tableNumber, orderId: activeId } = getOrderContext();
      if (activeId && updatedOrder.id === activeId) {
        if (!updatedOrder.is_active || updatedOrder.is_paid) {
          localStorage.removeItem(`activeOrderId_${tableNumber}`);
          setOrder(null);
        } else {
          setOrder(updatedOrder);
        }
      }
    });

    // On reconnect, re-join order room and fetch freshest status from backend
    const unsubConnect = onSocketConnect(() => {
      const current = getOrderContext();
      if (current.orderId) {
        joinOrderRoom(current.orderId, current.token);
      }
      fetchLatestOrder();
    });

    const unsubSessionFinished = onSessionFinished(({ tableNumber: finishedTable }) => {
      const current = getOrderContext();
      if (current.tableNumber === finishedTable) {
        localStorage.removeItem(`activeOrderId_${current.tableNumber}`);
        localStorage.removeItem(`table_guest_token_${current.tableNumber}`);
        setOrder(null);
      }
    });

    return () => {
      unsubStatus();
      unsubUpdated();
      unsubConnect();
      unsubSessionFinished();
    };
  }, []);

  if (loading) {
    return (
      <div style={{ background: DARK, minHeight: "100dvh" }} className="flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center animate-pulse"
            style={{ background: "rgba(201,169,110,0.15)", border: `1px solid rgba(201,169,110,0.3)` }}
          >
            <span style={{ color: AMBER, fontSize: 20 }}>☕</span>
          </div>
          <p className="text-xs uppercase tracking-[0.2em] font-semibold" style={{ color: MUTED }}>
            Loading order...
          </p>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div
        style={{ background: DARK, minHeight: "100dvh" }}
        className="flex flex-col items-center justify-center px-6 text-center"
      >
        <div
          className="w-20 h-20 rounded-full flex items-center justify-center mb-6"
          style={{ background: "rgba(201,169,110,0.1)", border: `1px solid rgba(201,169,110,0.2)` }}
        >
          <Receipt size={28} style={{ color: AMBER }} />
        </div>
        <p className="text-[10px] uppercase tracking-[0.25em] font-semibold mb-3" style={{ color: AMBER }}>
          No Active Order
        </p>
        <h1 className="font-serif text-2xl font-bold mb-3" style={{ color: CREAM }}>
          Nothing brewing yet
        </h1>
        <p className="text-sm mb-8" style={{ color: MUTED }}>
          Place an order from the menu and it'll appear here.
        </p>
        <button
          onClick={() => (window.location.href = "/")}
          className="flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition-all hover:brightness-110"
          style={{ background: GOLD_GRADIENT, color: DARK }}
        >
          Back to Menu
        </button>
      </div>
    );
  }

  const status = order.status || "pending";
  const meta = STATUS_META[status] ?? STATUS_META.pending;
  const currentStep = meta.step;

  const subtotal = order.subtotal ?? order.order_items?.reduce((s: number, i: any) => s + i.price * i.quantity, 0) ?? 0;
  const discount = Number(order.discount || 0);
  const tax = order.tax ?? 0;
  const total = order.total ?? Math.max(0, subtotal - discount + tax);

  return (
    <div ref={orderScopeRef} style={{ background: DARK, minHeight: "100dvh", color: CREAM }} className="pb-24">
      {/* Ambient glow */}
      <div
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background: `radial-gradient(ellipse 70% 40% at 50% -10%, rgba(201,169,110,0.08), transparent 70%)`,
        }}
      />

      {/* Header */}
      <header
        className="sticky top-0 z-20 flex items-center gap-4 px-5 h-16 border-b shadow-2xs"
        style={{
          background: "rgba(250,248,245,0.97)",
          borderColor: BORDER,
        }}
      >
        <button
          onClick={() => window.history.back()}
          className="flex items-center justify-center w-9 h-9 rounded-full transition-all hover:bg-muted/70"
          style={{ background: "#FFFFFF", border: `1px solid ${BORDER}` }}
        >
          <ArrowLeft size={16} style={{ color: AMBER }} />
        </button>
        <div className="flex-1">
          <p className="text-[10px] uppercase tracking-[0.2em] font-semibold" style={{ color: AMBER }}>
            Live Order
          </p>
          <h1 className="font-serif text-base font-bold" style={{ color: CREAM }}>
            Order #{getOrderDisplayNumber(order)}
          </h1>
        </div>
        <div
          className="flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-bold"
          style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.color}40` }}
        >
          {meta.icon}
          {meta.label}
        </div>
      </header>

      <div className="relative z-10 max-w-lg mx-auto px-5 pt-6 space-y-5">
        {/* Progress tracker */}
        <div
          className="order-stagger rounded-2xl p-5 shadow-xs"
          style={{ background: DARK_CARD, border: `1px solid ${BORDER}` }}
        >
          <p className="text-[10px] uppercase tracking-[0.2em] font-semibold mb-4" style={{ color: MUTED }}>
            Order Progress
          </p>
          <div className="flex items-center gap-0">
            {STEPS.map((step, i) => {
              const stepMeta = STATUS_META[step.key];
              const done = stepMeta.step <= currentStep;
              const active = stepMeta.step === currentStep;
              const isLast = i === STEPS.length - 1;

              return (
                <div key={step.key} className="flex items-center flex-1">
                  <div className="flex flex-col items-center gap-2">
                    <div className="relative flex items-center justify-center">
                      {active && (
                        <span
                          aria-hidden="true"
                          className="order-step-halo absolute inset-0 rounded-full pointer-events-none"
                          style={{ border: `2px solid ${AMBER}`, opacity: 0.55 }}
                        />
                      )}
                      <div
                        className="relative w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-300"
                        style={{
                          background: done ? (active ? GOLD_GRADIENT : "#FAF3E6") : "#F5F1EB",
                          border: `2px solid ${done ? AMBER : "#E8E2D8"}`,
                          transform: active ? "scale(1.06)" : "scale(1)",
                        }}
                      >
                        {done ? (
                          active ? (
                            <span style={{ color: "#FFFFFF", fontSize: 14 }}>{stepMeta.icon}</span>
                          ) : (
                            <CheckCircle size={14} style={{ color: AMBER }} />
                          )
                        ) : (
                          <span className="w-2 h-2 rounded-full" style={{ background: "#D0C9BE" }} />
                        )}
                      </div>
                    </div>
                    <span
                      className="text-[9px] uppercase tracking-[0.12em] font-semibold whitespace-nowrap"
                      style={{ color: done ? AMBER_LIGHT : MUTED }}
                    >
                      {step.label}
                    </span>
                  </div>
                  {!isLast && (
                    <div
                      className="flex-1 h-0.5 mb-5 mx-1"
                      style={{
                        background: stepMeta.step < currentStep
                          ? `linear-gradient(to right, ${AMBER}, ${AMBER}88)`
                          : "#E8E2D8",
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Table info */}
        {order.table_id && (
          <div
            className="order-stagger flex items-center justify-between px-5 py-3 rounded-xl shadow-2xs"
            style={{ background: "#FAF3E6", border: `1px solid #ECD7A9` }}
          >
            <span className="text-xs font-semibold uppercase tracking-[0.15em]" style={{ color: MUTED }}>Table</span>
            <span className="font-serif font-bold text-lg" style={{ color: AMBER_LIGHT }}>{order.table_id}</span>
          </div>
        )}

        {/* Order items */}
        <div
          className="order-stagger rounded-2xl overflow-hidden shadow-xs"
          style={{ background: DARK_CARD, border: `1px solid ${BORDER}` }}
        >
          <div className="px-5 py-4 border-b" style={{ borderColor: BORDER }}>
            <p className="text-[10px] uppercase tracking-[0.2em] font-semibold" style={{ color: MUTED }}>
              Your Items
            </p>
          </div>
          <div className="divide-y" style={{ borderColor: BORDER }}>
            {order.order_items?.map((item: any) => (
              <div
                key={item.id}
                className="order-item-row flex items-center justify-between px-5 py-4 gap-4"
                style={{ borderColor: BORDER }}
              >
                <div className="flex items-center gap-3">
                  <span
                    className="flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black"
                    style={{ background: GOLD_GRADIENT, color: "#FFFFFF" }}
                  >
                    {item.quantity}
                  </span>
                  <span className="text-sm font-medium" style={{ color: CREAM }}>
                    {item.item_name}
                  </span>
                </div>
                <span className="text-sm font-semibold font-serif flex-shrink-0" style={{ color: AMBER_LIGHT }}>
                  {formatINR(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bill summary */}
        <div
          className="order-stagger rounded-2xl p-5 space-y-3 shadow-xs"
          style={{ background: DARK_CARD, border: `1px solid ${BORDER}` }}
        >
          <p className="text-[10px] uppercase tracking-[0.2em] font-semibold mb-4" style={{ color: MUTED }}>
            Summary
          </p>
          <div className="flex justify-between items-center text-sm">
            <span style={{ color: MUTED }}>Subtotal</span>
            <span style={{ color: CREAM }} className="font-medium">{formatINR(subtotal)}</span>
          </div>
          {discount > 0 && (
            <div className="flex justify-between items-center text-sm text-emerald-700 font-medium">
              <span>Discount{order.promo_code ? ` (${order.promo_code})` : ""}</span>
              <span>-{formatINR(discount)}</span>
            </div>
          )}
          {tax > 0 && (
            <div className="flex justify-between items-center text-sm">
              <span style={{ color: MUTED }}>Tax</span>
              <span style={{ color: CREAM }} className="font-medium">{formatINR(tax)}</span>
            </div>
          )}
          <div
            className="flex justify-between items-center pt-3 border-t"
            style={{ borderColor: BORDER }}
          >
            <span className="font-serif text-lg font-bold" style={{ color: AMBER }}>Grand Total</span>
            <span className="font-serif text-2xl font-bold" style={{ color: AMBER_LIGHT }}>
              {formatINR(total)}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="order-stagger flex flex-col gap-3">
          <button
            onClick={() => (window.location.href = `/bill?id=${order.id}`)}
            className="w-full py-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 btn-smooth-press hover:brightness-105"
            style={{
              background: GOLD_GRADIENT,
              color: "#FFFFFF",
              boxShadow: "0 6px 20px rgba(181,132,40,0.25)",
            }}
          >
            <Receipt size={16} />
            View Full Bill
          </button>
          <button
            onClick={() => (window.location.href = "/")}
            className="w-full py-3.5 rounded-xl font-semibold text-sm btn-smooth-press hover:bg-muted/60"
            style={{
              background: "#FFFFFF",
              border: `1px solid ${BORDER}`,
              color: CREAM,
            }}
          >
            Add More Items
          </button>
        </div>
      </div>
    </div>
  );
}