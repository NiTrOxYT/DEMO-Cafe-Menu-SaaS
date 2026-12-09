import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { gsap, prefersReducedMotion, useGSAP } from "@/lib/gsap";

interface QrOpeningLoaderProps {
  isGateReady: boolean;
  tableNumber?: string | null;
  restaurantName?: string;
  logoUrl?: string | null;
  tagline?: string | null;
  revealTargetRef?: React.RefObject<HTMLDivElement | null>;
  onComplete: () => void;
}

const DEFAULT_ADMIN_LOGO = "/kusum-kunja-cafe-logo.png";

/**
 * Single-stage Botanical Emerald launch choreography for Kusum Kunja:
 * 1. Animated Splash on #214734: Admin logo scales in crisply inside a
 *    360-degree drawing antique-gold crest arc + expanding halo pulse, while the
 *    serif café name masks smoothly upward above an expanding gold hairline & table line.
 * 2. Wise-style Swipe Opening: Slim rounded-top keyhole led by a concentric #214734
 *    upward-arrow medallion sweeps vertically up revealing the rising home page,
 *    then parts the flanking green curtains wide horizontally.
 */
export function QrOpeningLoader({
  isGateReady,
  tableNumber,
  restaurantName = "Kusum Kunja",
  logoUrl,
  tagline,
  revealTargetRef,
  onComplete,
}: QrOpeningLoaderProps) {
  const [lockedName] = useState(() => restaurantName.trim() || "Kusum Kunja");
  const [lockedLogo, setLockedLogo] = useState(
    () => logoUrl?.trim() || DEFAULT_ADMIN_LOGO
  );
  const [lockedSubtitle] = useState(() => {
    if (tableNumber) return `Table ${tableNumber}`;
    return tagline?.trim() || "Crafted with passion, served with love";
  });

  const [splashDone, setSplashDone] = useState(false);

  const scopeRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLDivElement>(null);
  const logoWrapRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const ruleRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLParagraphElement>(null);

  const centerShutterRef = useRef<HTMLDivElement>(null);
  const darkHoodRef = useRef<HTMLDivElement>(null);
  const medallionRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLDivElement>(null);
  const leftCurtainRef = useRef<HTMLDivElement>(null);
  const rightCurtainRef = useRef<HTMLDivElement>(null);

  const startedOpeningRef = useRef(false);

  // Act 1: Animated splash directly on the #214734 screen.
  useGSAP(
    () => {
      if (prefersReducedMotion()) {
        const t = window.setTimeout(() => setSplashDone(true), 160);
        return () => window.clearTimeout(t);
      }

      const ringEl = ringRef.current;
      const circumference = 2 * Math.PI * 54;

      gsap.set(logoWrapRef.current, { scale: 0.78, opacity: 0, force3D: true });
      gsap.set(haloRef.current, { scale: 0.85, opacity: 0, force3D: true });
      if (ringEl) {
        gsap.set(ringEl, {
          strokeDasharray: circumference,
          strokeDashoffset: circumference,
          rotation: -90,
          transformOrigin: "50% 50%",
        });
      }
      gsap.set(titleRef.current, { yPercent: 108, opacity: 0, force3D: true });
      gsap.set(ruleRef.current, { scaleX: 0, transformOrigin: "50% 50%", force3D: true });
      gsap.set(subRef.current, { y: 8, opacity: 0, force3D: true });

      gsap.set(centerShutterRef.current, { xPercent: -50, y: 72, yPercent: 0, force3D: true });
      gsap.set(darkHoodRef.current, { y: 0, opacity: 1, force3D: true });
      gsap.set(medallionRef.current, { xPercent: -50, yPercent: -50, y: 16, scale: 0.9, force3D: true });
      gsap.set(arrowRef.current, { y: 8, opacity: 0.7, force3D: true });
      gsap.set(leftCurtainRef.current, { xPercent: 0, force3D: true });
      gsap.set(rightCurtainRef.current, { xPercent: 0, force3D: true });

      const splashTl = gsap.timeline({
        defaults: { force3D: true },
        onComplete: () => setSplashDone(true),
      });

      splashTl
        .to(
          logoWrapRef.current,
          { scale: 1, opacity: 1, duration: 0.4, ease: "back.out(1.25)" },
          0.02
        )
        .to(
          ringEl,
          { strokeDashoffset: 0, duration: 0.72, ease: "power2.out" },
          0.06
        )
        .fromTo(
          haloRef.current,
          { scale: 0.85, opacity: 0.48 },
          { scale: 1.26, opacity: 0, duration: 0.68, ease: "power2.out" },
          0.1
        )
        .to(
          titleRef.current,
          { yPercent: 0, opacity: 1, duration: 0.44, ease: "power3.out" },
          0.26
        )
        .to(
          ruleRef.current,
          { scaleX: 1, duration: 0.34, ease: "power2.out" },
          0.46
        )
        .to(
          subRef.current,
          { y: 0, opacity: 1, duration: 0.32, ease: "power2.out" },
          0.54
        )
        .to({}, { duration: 0.25 });
    },
    { scope: scopeRef }
  );

  // Act 2: Wait for fonts & layout settle behind the loader, then glide curtains open.
  useEffect(() => {
    if (!splashDone || !isGateReady || startedOpeningRef.current) return;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let activeTl: gsap.core.Timeline | null = null;
    const targetEl = revealTargetRef?.current ?? null;

    const launchSwipe = () => {
      if (cancelled || startedOpeningRef.current) return;
      startedOpeningRef.current = true;

      const root = scopeRef.current;
      if (!root || prefersReducedMotion()) {
        gsap.to(root, {
          opacity: 0,
          duration: 0.24,
          ease: "power2.out",
          onComplete,
        });
        return;
      }

      if (targetEl) {
        gsap.set(targetEl, {
          y: 16,
          willChange: "transform",
          force3D: true,
        });
      }

      const tl = gsap.timeline({
        defaults: { force3D: true },
        onComplete: () => {
          if (targetEl) {
            gsap.set(targetEl, { clearProps: "transform,willChange" });
          }
          onComplete();
        },
      });
      activeTl = tl;

      if (targetEl) {
        tl.to(
          targetEl,
          {
            y: 0,
            duration: 0.54,
            ease: "power3.out",
          },
          0.04
        );
      }

      tl.fromTo(
        darkHoodRef.current,
        { y: 12, opacity: 1 },
        { y: -16, opacity: 0.95, duration: 0.22, ease: "power2.out" },
        0
      );

      tl.to(
        medallionRef.current,
        {
          y: 0,
          scale: 1,
          duration: 0.26,
          ease: "back.out(1.2)",
        },
        0.02
      );

      tl.to(
        arrowRef.current,
        {
          y: -2,
          opacity: 1,
          duration: 0.2,
          ease: "power2.out",
        },
        0.02
      ).to(
        arrowRef.current,
        {
          y: 0,
          duration: 0.16,
          ease: "power2.inOut",
        },
        0.22
      );

      tl.to(
        centerShutterRef.current,
        {
          y: -140,
          yPercent: -86,
          duration: 0.56,
          ease: "power3.inOut",
        },
        0
      );

      tl.to(
        darkHoodRef.current,
        {
          y: 0,
          opacity: 0,
          duration: 0.2,
          ease: "power2.out",
        },
        0.2
      );

      tl.to(
        brandRef.current,
        {
          opacity: 0,
          y: -16,
          scale: 0.94,
          duration: 0.18,
          ease: "power2.in",
        },
        0.12
      );

      tl.to(
        leftCurtainRef.current,
        {
          xPercent: -102,
          duration: 0.42,
          ease: "expo.inOut",
        },
        0.38
      );

      tl.to(
        rightCurtainRef.current,
        {
          xPercent: 102,
          duration: 0.42,
          ease: "expo.inOut",
        },
        0.38
      );
    };

    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    const waitFonts = fonts?.ready
      ? Promise.race([fonts.ready.catch(() => {}), new Promise<void>((r) => window.setTimeout(r, 350))])
      : Promise.resolve();

    void waitFonts.then(() => {
      if (cancelled) return;
      raf1 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        raf2 = window.requestAnimationFrame(launchSwipe);
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (targetEl) {
        gsap.set(targetEl, { clearProps: "transform,willChange" });
      }
      activeTl?.kill();
    };
  }, [splashDone, isGateReady, onComplete, revealTargetRef]);

  return (
    <div
      ref={scopeRef}
      role="status"
      aria-live="polite"
      aria-label={`Opening ${lockedName} menu`}
      className="fixed inset-0 z-[210] overflow-hidden select-none"
      style={
        {
          "--portal-w": "clamp(94px, 25vw, 124px)",
        } as React.CSSProperties
      }
    >
      {/* Flanking Botanical Green Curtains framing the central rising keyhole */}
      <div
        ref={leftCurtainRef}
        aria-hidden="true"
        className="absolute top-0 bottom-0 left-0 z-10"
        style={{
          width: "calc(50% - var(--portal-w) * 0.5 + 1px)",
          backgroundColor: "#214734",
          willChange: "transform",
        }}
      />
      <div
        ref={rightCurtainRef}
        aria-hidden="true"
        className="absolute top-0 bottom-0 right-0 z-10"
        style={{
          width: "calc(50% - var(--portal-w) * 0.5 + 1px)",
          backgroundColor: "#214734",
          willChange: "transform",
        }}
      />

      {/* Rising Center Shutter carving a transparent live keyhole opening */}
      <div
        ref={centerShutterRef}
        aria-hidden="true"
        className="absolute bottom-0 left-1/2 z-20 flex flex-col pointer-events-none"
        style={{
          width: "var(--portal-w)",
          height: "150%",
          willChange: "transform",
        }}
      >
        <div className="flex-1 w-full bg-[#214734] -mb-px" />

        <div className="relative w-full aspect-[2/1] shrink-0">
          <div
            ref={darkHoodRef}
            className="absolute inset-0 pointer-events-none"
            style={{ willChange: "transform, opacity" }}
          >
            <svg
              viewBox="0 0 100 50"
              preserveAspectRatio="none"
              className="w-full h-full block"
            >
              <path
                d="M0,50 A50,50 0 0,1 100,50 A50,42 0 0,0 0,50 Z"
                fill="#13291E"
              />
            </svg>
          </div>

          <svg
            viewBox="0 0 100 50"
            preserveAspectRatio="none"
            className="relative w-full h-full block"
          >
            <path d="M0,0 H100 V50 A50,50 0 0,0 0,50 Z" fill="#214734" />
          </svg>

          <div
            ref={medallionRef}
            className="absolute left-1/2 top-full w-[78%] aspect-square rounded-full flex items-center justify-center"
            style={{
              backgroundColor: "#214734",
              border: "1px solid rgba(215, 170, 90, 0.34)",
              willChange: "transform",
            }}
          >
            <div ref={arrowRef} style={{ willChange: "transform, opacity" }}>
              <ArrowUp
                className="w-8 h-8 sm:w-9 sm:h-9"
                strokeWidth={1.75}
                style={{ color: "#F8F5EF" }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Animated Brand Splash directly on #214734 Emerald */}
      <div
        ref={brandRef}
        className="absolute inset-0 z-30 flex flex-col items-center justify-center px-6 text-center pointer-events-none"
        style={{ willChange: "transform, opacity" }}
      >
        <div className="relative flex flex-col items-center">
          <div className="relative w-28 h-28 sm:w-32 sm:h-32 flex items-center justify-center">
            <div
              ref={haloRef}
              aria-hidden="true"
              className="absolute inset-0 rounded-full pointer-events-none"
              style={{
                border: "1px solid rgba(215, 170, 90, 0.45)",
                willChange: "transform, opacity",
              }}
            />
            <svg
              aria-hidden="true"
              viewBox="0 0 120 120"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="rgba(248, 245, 239, 0.14)"
                strokeWidth="1.5"
              />
              <circle
                ref={ringRef}
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="#D7AA5A"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            <div
              ref={logoWrapRef}
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden"
              style={{ willChange: "transform, opacity" }}
            >
              <img
                src={lockedLogo}
                alt={`${lockedName} logo`}
                decoding="sync"
                loading="eager"
                onError={() => {
                  if (lockedLogo !== DEFAULT_ADMIN_LOGO) {
                    setLockedLogo(DEFAULT_ADMIN_LOGO);
                  }
                }}
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          <div className="overflow-hidden mt-3.5">
            <h1
              ref={titleRef}
              className="text-[clamp(24px,7.2vw,32px)] sm:text-4xl font-semibold tracking-tight"
              style={{
                fontFamily: "var(--font-serif, 'Playfair Display', Georgia, serif)",
                color: "#F8F5EF",
                willChange: "transform, opacity",
              }}
            >
              {lockedName}
            </h1>
          </div>

          <div
            ref={ruleRef}
            aria-hidden="true"
            className="mt-2.5 h-px w-14"
            style={{ backgroundColor: "rgba(215, 170, 90, 0.72)", willChange: "transform" }}
          />

          <p
            ref={subRef}
            className="mt-2 text-xs sm:text-sm font-medium max-w-[260px]"
            style={{
              fontFamily: "var(--font-sans, 'Plus Jakarta Sans', sans-serif)",
              color: "#D7AA5A",
              willChange: "transform, opacity",
            }}
          >
            {lockedSubtitle}
          </p>
        </div>
      </div>
    </div>
  );
}
