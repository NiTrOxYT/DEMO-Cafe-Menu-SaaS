import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ScrollToPlugin } from "gsap/ScrollToPlugin";

gsap.registerPlugin(useGSAP, ScrollTrigger, ScrollToPlugin);

ScrollTrigger.config({
  ignoreMobileResize: true,
});

gsap.defaults({
  ease: "power3.out",
  duration: 0.42,
});
gsap.ticker.lagSmoothing(500, 33);

export { gsap, useGSAP, ScrollTrigger };

const CART_DROP_TOKEN_SIZE = 46;
const HALF_CART_TOKEN = CART_DROP_TOKEN_SIZE / 2;

function resolveCartOriginRect(sourceEl: HTMLElement): { rect: DOMRect; imageUrl?: string } {
  const card = sourceEl.closest(".menu-food-card, [role='dialog']");
  const img = card?.querySelector<HTMLImageElement>("img");
  if (img && img.complete && img.naturalWidth > 0) {
    const imgRect = img.getBoundingClientRect();
    if (imgRect.width > 0 && imgRect.height > 0) {
      return { rect: imgRect, imageUrl: img.currentSrc || img.src };
    }
  }
  return { rect: sourceEl.getBoundingClientRect() };
}

function resolveCartDropTargetCenter(): { x: number; y: number } {
  const pill = document.querySelector<HTMLElement>("[data-cafe-cart-drop-target='true']");
  if (pill) {
    const rect = pill.getBoundingClientRect();
    const dock = pill.closest<HTMLElement>("[data-cafe-cart-dock='true']");
    let activeOffsetY = 0;
    if (dock) {
      const tf = getComputedStyle(dock).transform;
      if (tf && tf !== "none") {
        activeOffsetY = new DOMMatrix(tf).m42 || 0;
      }
    }
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2 - activeOffsetY,
      };
    }
  }

  const headerBag = document.querySelector<HTMLElement>("[data-cafe-cart-fallback-target='true']");
  if (headerBag) {
    const rect = headerBag.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }

  return {
    x: window.innerWidth / 2,
    y: window.innerHeight - 96,
  };
}

function createCartDropToken(imageUrl?: string): HTMLDivElement {
  const token = document.createElement("div");
  token.setAttribute("aria-hidden", "true");
  token.style.cssText = [
    "position:fixed",
    "left:0",
    "top:0",
    `width:${CART_DROP_TOKEN_SIZE}px`,
    `height:${CART_DROP_TOKEN_SIZE}px`,
    "border-radius:14px",
    "overflow:hidden",
    "pointer-events:none",
    "z-index:160",
    "border:2px solid #FFFDF9",
    "background:#7B4E35",
    "box-shadow:0 12px 26px -6px rgba(41,35,31,0.45)",
    "will-change:transform,opacity",
    "display:flex",
    "align-items:center",
    "justify-content:center",
  ].join(";");

  if (imageUrl) {
    const img = document.createElement("img");
    img.src = imageUrl;
    img.alt = "";
    img.decoding = "async";
    img.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
    token.appendChild(img);
  } else {
    const dot = document.createElement("span");
    dot.style.cssText =
      "width:16px;height:16px;border-radius:9999px;background:#FFFDF9;display:block;";
    token.appendChild(dot);
  }

  return token;
}

/**
 * Animates a GPU-composited dish token along a smooth parabolic gravity arc
 * from the selected menu card or modal into the floating order dock.
 */
export function triggerCartDropAnimation(
  sourceEl?: HTMLElement | null,
  fallbackImageUrl?: string | null,
) {
  if (typeof window === "undefined" || !sourceEl) return;
  if (prefersReducedMotion()) return;

  // Read source DOM geometry synchronously before React closes modals or updates layout
  const { rect: originRect, imageUrl: domImageUrl } = resolveCartOriginRect(sourceEl);
  if (originRect.width === 0 && originRect.height === 0) return;

  const startX = originRect.left + originRect.width / 2;
  const startY = originRect.top + originRect.height / 2;
  const imgSrc = domImageUrl || fallbackImageUrl || undefined;

  window.requestAnimationFrame(() => {
    const end = resolveCartDropTargetCenter();
    const dx = end.x - startX;
    const token = createCartDropToken(imgSrc);
    document.body.appendChild(token);

    const startLeft = startX - HALF_CART_TOKEN;
    const startTop = startY - HALF_CART_TOKEN;
    const endLeft = end.x - HALF_CART_TOKEN;
    const endTop = end.y - HALF_CART_TOKEN;
    const liftY = Math.min(startTop, endTop) - 24;
    const tilt = dx >= 0 ? 12 : -12;

    gsap.set(token, {
      x: startLeft,
      y: startTop,
      scale: 0.92,
      rotation: 0,
      opacity: 1,
      force3D: true,
    });

    const tl = gsap.timeline({
      defaults: { force3D: true },
      onComplete: () => {
        token.remove();
      },
    });

    tl.to(
      token,
      {
        x: endLeft,
        duration: 0.52,
        ease: "sine.inOut",
      },
      0,
    )
      .to(
        token,
        {
          y: liftY,
          scale: 1.08,
          rotation: -tilt * 0.65,
          duration: 0.14,
          ease: "power2.out",
        },
        0,
      )
      .to(
        token,
        {
          y: endTop,
          scale: 0.4,
          rotation: tilt,
          duration: 0.38,
          ease: "power2.in",
        },
        0.14,
      )
      .to(
        token,
        {
          opacity: 0,
          duration: 0.1,
          ease: "power1.in",
        },
        0.43,
      )
      .call(
        () => {
          const cartBar = document.querySelector<HTMLElement>("[data-cafe-cart-bar='true']");
          if (!cartBar) return;
          gsap.fromTo(
            cartBar,
            { scaleX: 1.025, scaleY: 0.94, y: 2 },
            {
              scaleX: 1,
              scaleY: 1,
              y: 0,
              duration: 0.28,
              ease: "back.out(2.4)",
              overwrite: "auto",
              force3D: true,
              clearProps: "transform",
            },
          );
        },
        [],
        0.46,
      );
  });
}

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Smooth, interruptible compositor-friendly scroll to an element selector or Y offset.
 * Cancels cleanly if the user scrolls manually (autoKill: true).
 */
export function scrollToTarget(target: string | number | Element, offsetY = 72) {
  if (typeof window === "undefined") return;
  const resolved =
    typeof target === "string" ? document.querySelector(target) : target;
  if (typeof target === "string" && !resolved) return;

  if (prefersReducedMotion()) {
    if (typeof resolved === "number") {
      window.scrollTo(0, resolved);
    } else if (resolved instanceof Element) {
      const top = resolved.getBoundingClientRect().top + window.scrollY - offsetY;
      window.scrollTo(0, Math.max(0, top));
    }
    return;
  }

  gsap.to(window, {
    duration: 0.55,
    ease: "power3.out",
    overwrite: "auto",
    scrollTo:
      typeof resolved === "number"
        ? { y: resolved, autoKill: true }
        : { y: resolved as Element, offsetY, autoKill: true },
  });
}

/**
 * Batch scroll-reveal for grids/lists using compositor-only transform + opacity.
 * Clears inline transforms on completion so CSS press/hover physics stay sharp.
 */
export function setupBatchReveal(
  selector: string,
  options?: {
    y?: number;
    duration?: number;
    stagger?: number;
    batchMax?: number;
    start?: string;
  },
) {
  const {
    y = 14,
    duration = 0.36,
    stagger = 0.04,
    batchMax = 6,
    start = "top 95%",
  } = options ?? {};

  const targets = gsap.utils.toArray<HTMLElement>(selector);
  if (targets.length === 0) return;

  if (prefersReducedMotion()) {
    gsap.set(targets, { clearProps: "transform,opacity,willChange" });
    return;
  }

  const mm = gsap.matchMedia();
  mm.add("(prefers-reduced-motion: no-preference)", () => {
    const vh = window.innerHeight || 800;
    const aboveFold: HTMLElement[] = [];
    const belowFold: HTMLElement[] = [];

    for (const el of targets) {
      if (el.dataset.gsapRevealed === "1") continue;
      const rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.95) {
        aboveFold.push(el);
      } else {
        belowFold.push(el);
      }
    }

    if (aboveFold.length > 0) {
      aboveFold.forEach((el) => {
        el.dataset.gsapRevealed = "1";
      });
      gsap.fromTo(
        aboveFold,
        { opacity: 0, y },
        {
          opacity: 1,
          y: 0,
          duration,
          stagger,
          ease: "power3.out",
          overwrite: true,
          clearProps: "transform,opacity",
        },
      );
    }

    if (belowFold.length > 0) {
      gsap.set(belowFold, { opacity: 0, y });
      ScrollTrigger.batch(belowFold, {
        start,
        interval: 0.05,
        batchMax,
        once: true,
        onEnter: (batch) => {
          (batch as HTMLElement[]).forEach((el) => {
            el.dataset.gsapRevealed = "1";
          });
          gsap.to(batch, {
            opacity: 1,
            y: 0,
            duration,
            stagger,
            ease: "power3.out",
            overwrite: true,
            clearProps: "transform,opacity",
          });
        },
      });
    }
  });
}

/**
 * Staggered compositor-only entrance helper for hero, headers, cards, or tab panels.
 */
export function animateStaggerIn(
  target: gsap.TweenTarget,
  options?: { y?: number; duration?: number; stagger?: number; delay?: number },
) {
  const { y = 10, duration = 0.36, stagger = 0.045, delay = 0 } = options ?? {};

  if (prefersReducedMotion()) {
    gsap.fromTo(
      target,
      { opacity: 0 },
      { opacity: 1, duration: 0.16, stagger: 0, clearProps: "opacity" },
    );
    return;
  }

  gsap.fromTo(
    target,
    { opacity: 0, y },
    {
      opacity: 1,
      y: 0,
      duration,
      stagger,
      delay,
      ease: "power3.out",
      overwrite: true,
      clearProps: "transform,opacity",
    },
  );
}
