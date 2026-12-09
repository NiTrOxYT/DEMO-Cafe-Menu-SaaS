import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { X } from "lucide-react";
import GiftBox, { type GiftBoxHandle } from "@/components/ui/gift-box/GiftBox";

gsap.registerPlugin(useGSAP);

interface OffersGiftOverlayProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

export default function OffersGiftOverlay({
  open,
  onClose,
  children,
}: OffersGiftOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const giftRef = useRef<GiftBoxHandle>(null);

  const [boxReady, setBoxReady] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [skipped, setSkipped] = useState(false);

  const isReducedMotion =
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    if (!open) {
      setBoxReady(false);
      setRevealed(false);
      setSkipped(false);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    // Fallback safety timer in case WebGL warm-up takes longer than expected
    const readyTimer = window.setTimeout(() => setBoxReady(true), 150);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(readyTimer);
    };
  }, [open, onClose]);

  useGSAP(
    () => {
      if (!open || !backdropRef.current) return;
      gsap.fromTo(
        backdropRef.current,
        { opacity: 0 },
        {
          opacity: 1,
          duration: isReducedMotion ? 0.15 : 0.28,
          ease: "power2.out",
        }
      );
    },
    { dependencies: [open], scope: rootRef, revertOnUpdate: true }
  );

  useGSAP(
    (_context, contextSafe) => {
      if (!open || !boxReady || skipped) return;

      if (isReducedMotion) {
        setRevealed(true);
        return;
      }

      if (!stageRef.current) return;

      const triggerOpen = contextSafe(() => {
        giftRef.current?.open();
      });

      gsap.fromTo(
        stageRef.current,
        { y: "100vh", scale: 0.8, opacity: 1 },
        {
          y: 0,
          scale: 1,
          duration: 0.65,
          ease: "power3.out",
          force3D: true,
          clearProps: "transform",
          onComplete: () => {
            gsap.delayedCall(0.08, triggerOpen);
          },
        }
      );
    },
    { dependencies: [open, boxReady, skipped], scope: rootRef }
  );

  if (!open) return null;

  const boxSize =
    typeof window !== "undefined" && window.innerWidth < 640 ? 240 : 300;
  const showDirectCard = isReducedMotion || skipped;

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Offers & Combos"
      className="fixed inset-0 z-[100] overflow-hidden"
    >
      {/* Dimmed Backdrop (no full-screen blur filter so 3D WebGL stays 60fps) */}
      <div
        ref={backdropRef}
        className="absolute inset-0 bg-[#191410]/72"
        onClick={() => {
          if (revealed || showDirectCard) onClose();
        }}
      />

      {/* Slide-up Gift Box Stage */}
      {showDirectCard ? (
        <div
          className="relative z-10 flex h-full w-full items-center justify-center p-4"
          onClick={onClose}
        >
          <div
            className="w-full max-w-md max-h-[85vh] overflow-y-auto bg-[#FFFDF9] rounded-2xl border border-[#E5DDD1] shadow-2xl p-5 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {children}
          </div>
        </div>
      ) : (
        <div
          ref={stageRef}
          className="relative z-10 h-full w-full will-change-transform"
          style={{ transform: "translate3d(0, 100vh, 0) scale(0.8)" }}
        >
          <GiftBox
            ref={giftRef}
            theme="dark"
            size={boxSize}
            grow={1.2}
            boxColor="#FAF2E4"
            ribbonColor="#C98A2E"
            openOnClick={false}
            label="Opening active offers"
            onReady={() => setBoxReady(true)}
            onReveal={() => setRevealed(true)}
          >
            <div
              className="flex h-full w-full items-center justify-center p-4"
              onClick={() => {
                if (revealed) onClose();
              }}
            >
              <div
                className="w-full max-w-md max-h-[85vh] overflow-y-auto bg-[#FFFDF9] rounded-2xl border border-[#E5DDD1] shadow-2xl p-5 sm:p-6 space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                {children}
              </div>
            </div>
          </GiftBox>

          {/* Subtle Skip / Close controls while sliding & unwrapping */}
          {!revealed && (
            <div className="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex items-center justify-center gap-2.5 px-4">
              <button
                type="button"
                onClick={() => {
                  setSkipped(true);
                  setRevealed(true);
                }}
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF9]/95 border border-[#E5DDD1] px-4 py-1.5 text-[11px] font-semibold text-[#29231F] shadow-sm hover:bg-[#EFE7DA] transition-colors cursor-pointer"
              >
                <span>Skip to Offers</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Offers"
                className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#FFFDF9]/95 border border-[#E5DDD1] text-[#29231F] shadow-sm hover:bg-[#EFE7DA] transition-colors cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
