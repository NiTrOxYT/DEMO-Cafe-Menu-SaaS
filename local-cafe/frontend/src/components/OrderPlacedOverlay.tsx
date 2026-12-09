import { useEffect, useRef } from "react";
import { ArrowRight, CheckCircle2, ChefHat, Utensils } from "lucide-react";
import { gsap, prefersReducedMotion, useGSAP } from "@/lib/gsap";

export interface PlacedOrderSummary {
  orderId: number | string;
  tableNumber?: string | number | null;
  orderType?: "dine_in" | "pickup";
  pickupTime?: string | null;
  itemCount: number;
  total: number;
}

const SPARKS = [
  { x: -72, y: -48, color: "#24963F", size: 8, rot: 25 },
  { x: 76, y: -44, color: "#D4A84D", size: 9, rot: -35 },
  { x: -86, y: 12, color: "#E8BA60", size: 7, rot: 50 },
  { x: 88, y: 18, color: "#24963F", size: 7, rot: -45 },
  { x: -56, y: -78, color: "#7B4E35", size: 6, rot: 15 },
  { x: 58, y: -76, color: "#2E8540", size: 7, rot: -20 },
  { x: -48, y: 62, color: "#D4A84D", size: 6, rot: 40 },
  { x: 52, y: 58, color: "#7B4E35", size: 7, rot: -30 },
];

export function OrderPlacedOverlay({
  summary,
  cafeName = "Kusum Kunja Café",
  onTrackOrder,
  onClose,
}: {
  summary: PlacedOrderSummary | null;
  cafeName?: string;
  onTrackOrder: () => void;
  onClose: () => void;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!summary) return;
    const timer = window.setTimeout(() => {
      onClose();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [summary, onClose]);

  useGSAP(
    () => {
      if (!summary || !scopeRef.current) return;

      const checkPath = scopeRef.current.querySelector<SVGPathElement>(".op-check-path");
      if (checkPath) {
        const len = checkPath.getTotalLength();
        gsap.set(checkPath, { strokeDasharray: len, strokeDashoffset: len });
      }

      if (prefersReducedMotion()) {
        if (checkPath) gsap.set(checkPath, { strokeDashoffset: 0 });
        return;
      }

      const tl = gsap.timeline();

      tl.fromTo(".op-backdrop", { opacity: 0 }, { opacity: 1, duration: 0.22, ease: "power2.out" })
        .fromTo(
          ".op-card-shell",
          { opacity: 0, scale: 0.94, y: 16 },
          { opacity: 1, scale: 1, y: 0, duration: 0.34, ease: "power3.out" },
          0.04,
        )
        .fromTo(
          ".op-badge-circle",
          { scale: 0.25, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(2)" },
          0.1,
        )
        .fromTo(
          ".op-pulse-ring",
          { scale: 0.6, opacity: 0.65 },
          { scale: 1.95, opacity: 0, duration: 0.95, stagger: 0.14, ease: "power2.out" },
          0.16,
        );

      if (checkPath) {
        tl.to(checkPath, { strokeDashoffset: 0, duration: 0.4, ease: "power2.out" }, 0.24);
      }

      const sparkNodes = scopeRef.current.querySelectorAll<HTMLElement>(".op-spark");
      sparkNodes.forEach((node, idx) => {
        const sp = SPARKS[idx % SPARKS.length];
        tl.fromTo(
          node,
          { x: 0, y: 0, scale: 0, opacity: 1, rotation: 0 },
          {
            x: sp.x,
            y: sp.y,
            scale: 1,
            rotation: sp.rot,
            opacity: 0,
            duration: 0.72,
            ease: "power3.out",
          },
          0.26 + idx * 0.015,
        );
      });

      tl.fromTo(
        ".op-stagger",
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.36, stagger: 0.06, ease: "power3.out" },
        0.34,
      );

      tl.fromTo(
        ".op-progress-fill",
        { scaleX: 1 },
        { scaleX: 0, duration: 4.1, ease: "none" },
        0.35,
      );
    },
    { scope: scopeRef, dependencies: [summary?.orderId], revertOnUpdate: true },
  );

  if (!summary) return null;

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Order Placed Confirmation"
      className="fixed inset-0 z-[160] flex items-center justify-center px-5"
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="op-backdrop absolute inset-0 bg-[#1C1612]/72"
      />

      {/* Center Confirmation Card */}
      <div className="op-card-shell relative z-10 w-full max-w-sm rounded-3xl border border-[#E5DDD1] bg-[#FFFDF9] p-6 sm:p-7 text-center shadow-2xl overflow-hidden will-change-transform">
        {/* Top Animated Badge Stage */}
        <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
          {/* Concentric Pulse Rings */}
          <span className="op-pulse-ring pointer-events-none absolute inset-2 rounded-full border-2 border-[#24963F]/60 will-change-transform" />
          <span className="op-pulse-ring pointer-events-none absolute inset-2 rounded-full border-2 border-[#D4A84D]/60 will-change-transform" />

          {/* Confetti Sparks */}
          {SPARKS.map((sp, i) => (
            <span
              key={i}
              aria-hidden="true"
              style={{ width: sp.size, height: sp.size, backgroundColor: sp.color }}
              className="op-spark pointer-events-none absolute rounded-full will-change-transform"
            />
          ))}

          {/* Solid Emerald Check Circle */}
          <div className="op-badge-circle relative flex h-20 w-20 items-center justify-center rounded-full bg-[#24963F] text-white shadow-lg will-change-transform">
            <svg viewBox="0 0 48 48" className="h-11 w-11" fill="none" aria-hidden="true">
              <path
                d="M13 24.5L20.5 32L35 16.5"
                stroke="currentColor"
                strokeWidth="4.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="op-check-path"
              />
            </svg>
          </div>
        </div>

        {/* Copy */}
        <div className="op-stagger mt-3 space-y-1">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#1F7A34]">
            <ChefHat size={12} /> Sent to Kitchen
          </p>
          <h2 className="font-serif text-2xl sm:text-[28px] font-bold text-[#29231F] leading-tight pt-1">
            Order Placed!
          </h2>
          <p className="text-xs text-[#766B61]">
            {cafeName} has received your order.
          </p>
        </div>

        {/* Receipt Summary Pill Box */}
        <div className="op-stagger mt-5 rounded-2xl border border-[#E5DDD1] bg-[#FAF6EF] p-4 text-left space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#766B61] font-medium">Order Ticket</span>
            <span className="font-bold text-[#29231F] tabular-nums">#{summary.orderId}</span>
          </div>
          {(summary.orderType === "pickup" || summary.tableNumber) && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#766B61] font-medium">
                {summary.orderType === "pickup" ? "Order Type" : "Serving At"}
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#7B4E35]">
                <Utensils size={11} />
                {summary.orderType === "pickup"
                  ? `Pickup${summary.pickupTime ? ` • ${summary.pickupTime}` : ""}`
                  : `Table ${summary.tableNumber}`}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-dashed border-[#DED4C7] pt-2 text-xs">
            <span className="text-[#766B61]">
              {summary.itemCount} {summary.itemCount === 1 ? "item" : "items"}
            </span>
            <span className="font-sans text-base font-extrabold text-[#29231F] tabular-nums">
              ₹{Math.round(summary.total)}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="op-stagger mt-5 space-y-2">
          <button
            type="button"
            onClick={onTrackOrder}
            className="w-full h-11 rounded-xl bg-[#24963F] hover:bg-[#1E7E34] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors btn-smooth-press"
          >
            <CheckCircle2 size={16} />
            <span>Track Live Order</span>
            <ArrowRight size={15} />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full h-9 rounded-xl text-xs font-semibold text-[#766B61] hover:text-[#29231F] hover:bg-[#F2EBE0] transition-colors"
          >
            Continue Browsing Menu
          </button>
        </div>

        {/* Smooth GPU ScaleX Auto-Dismiss Bar */}
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-[#EDE6DA]">
          <div className="op-progress-fill h-full w-full bg-[#24963F] origin-left will-change-transform" />
        </div>
      </div>
    </div>
  );
}
