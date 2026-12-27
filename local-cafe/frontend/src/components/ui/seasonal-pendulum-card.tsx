import * as React from "react";
import { ArrowRight } from "lucide-react";

/**
 * SeasonalPendulumCard
 *
 * Compact cafe Seasonal Specials banner powered by the PendulumWipeHero
 * 240 Hz damped double-pendulum wipe physics: swinging the hanging dish
 * charm sweeps a hard diagonal clip boundary between deep garden green and
 * warm parchment cream, swapping sarcastic headlines only while each face is
 * fully hidden behind the wipe.
 */

export interface SeasonalPendulumCardProps {
  ctaLabel?: string;
  onAction: () => void;
  charmImage: string;
  autoplay?: boolean;
  paused?: boolean;
  className?: string;
}

const GREEN_BG = "#2A3828";
const GREEN_INK = "#F8F5EF";
const GREEN_MUTED = "#D0DEC8";

const CREAM_BG = "#EFE7DA";
const CREAM_INK = "#29231F";
const CREAM_MUTED = "#6D5A4B";

const QUESTIONS = [
  "HUNGRY\nAGAIN?",
  "STILL READING\nTHE MENU?",
  "ANOTHER\nSNACK BREAK?",
];

const ANSWERS = [
  "WE PRETEND\nWE'RE SURPRISED.",
  "YOUR DIET\nCAN WAIT.",
  "ZERO JUDGMENT.\nMOSTLY.",
];

type Swing = { a1: number; w1: number; a2: number; w2: number };
type Pt = [number, number];
type Fit = { q: number[]; a: number[]; w: number; h: number };

const SWING = {
  g: 4.6,
  l1: 1,
  l2: 0.08,
  m1: 1.5,
  m2: 1,
  c1: 0.2,
  c2: 3,
  hand: 70,
  lagMax: 1.05,
  stop: 900,
  dt: 1 / 240,
};

function swingAcc(s: Swing, torque: number): [number, number] {
  const { g, l1, l2, m1, m2, c1, c2 } = SWING;
  const d = s.a1 - s.a2;
  const den = 2 * m1 + m2 - m2 * Math.cos(2 * d);
  const acc1 =
    (-g * (2 * m1 + m2) * Math.sin(s.a1) -
      m2 * g * Math.sin(s.a1 - 2 * s.a2) -
      2 * Math.sin(d) * m2 * (s.w2 * s.w2 * l2 + s.w1 * s.w1 * l1 * Math.cos(d))) /
    (l1 * den);
  const acc2 =
    (2 *
      Math.sin(d) *
      (s.w1 * s.w1 * l1 * (m1 + m2) +
        g * (m1 + m2) * Math.cos(s.a1) +
        s.w2 * s.w2 * l2 * m2 * Math.cos(d))) /
    (l2 * den);
  return [acc1 - c1 * s.w1 + torque, acc2 - c2 * (s.w2 - s.w1)];
}

function charmAcc(s: Swing, acc1: number): number {
  const { g, l1, l2, c2 } = SWING;
  const ax = l1 * (acc1 * Math.cos(s.a1) - s.w1 * s.w1 * Math.sin(s.a1));
  const ay = l1 * (acc1 * Math.sin(s.a1) + s.w1 * s.w1 * Math.cos(s.a1));
  return -((g + ay) * Math.sin(s.a2) + ax * Math.cos(s.a2)) / l2 - c2 * (s.w2 - s.w1);
}

function stepSwing(s: Swing, torque: number, dragTo: number | null): void {
  const dt = SWING.dt;
  let acc1: number;
  let acc2: number;
  if (dragTo === null) {
    [acc1, acc2] = swingAcc(s, torque);
  } else {
    acc1 = SWING.hand * (dragTo - s.a1) - 2 * Math.sqrt(SWING.hand) * s.w1;
    acc2 = charmAcc(s, acc1);
  }
  const lag = s.a2 - s.a1;
  const over = Math.abs(lag) - SWING.lagMax;
  if (over > 0) acc2 -= Math.sign(lag) * (SWING.stop * over + 14 * Math.abs(s.w2 - s.w1));
  s.w1 += acc1 * dt;
  s.w2 += acc2 * dt;
  const lim = 1.2;
  if (s.a1 > lim && s.w1 > 0) s.w1 *= 0.9;
  if (s.a1 < -lim && s.w1 < 0) s.w1 *= 0.9;
  s.a1 += s.w1 * dt;
  s.a2 += s.w2 * dt;
}

function amplitudeOf(s: Swing): number {
  const w0sq = SWING.g / (SWING.l1 + SWING.l2);
  const e = (s.w1 * s.w1) / (2 * w0sq) + (1 - Math.cos(s.a1));
  return Math.acos(Math.max(-1, 1 - e));
}

function pumpTorque(s: Swing, target: number): number {
  const err = target - amplitudeOf(s);
  const k = Math.max(-0.7, Math.min(0.9, 9 * err));
  return (k * s.w1) / (Math.abs(s.w1) + 0.25);
}

function angleFrom(p: Pt, x: Pt): number {
  return Math.atan2(x[0] - p[0], x[1] - p[1]);
}

const HALF_CLIP = 1600;

function spanOf(p: Pt, x0: number, y0: number, x1: number, y1: number): [number, number] {
  const as = [
    angleFrom(p, [x0, y0]),
    angleFrom(p, [x1, y0]),
    angleFrom(p, [x1, y1]),
    angleFrom(p, [x0, y1]),
  ];
  return [Math.min(...as), Math.max(...as)];
}

function hiddenSide(a: number, span: [number, number]): "L" | "R" | null {
  if (a < span[0]) return "L";
  if (a > span[1]) return "R";
  return null;
}

function splitLines(s: string) {
  return s.split("\n");
}

function dropIn(t: number) {
  const u = Math.max(0, t - 0.12);
  if (u <= 0) return 0.58;
  const k = 1 - Math.exp(-5.2 * u) * Math.cos(7.5 * u);
  return 0.58 + 0.42 * Math.min(1.04, k);
}

export function SeasonalPendulumCard({
  ctaLabel = "Fine, Show Me",
  onAction,
  charmImage,
  autoplay = true,
  paused = false,
  className = "",
}: SeasonalPendulumCardProps) {
  const rootRef = React.useRef<HTMLElement>(null);
  const clipperRef = React.useRef<HTMLDivElement>(null);
  const faceRRef = React.useRef<HTMLDivElement>(null);
  const shadeRef = React.useRef<HTMLDivElement>(null);
  const ropeRef = React.useRef<SVGLineElement>(null);
  const ropeShRef = React.useRef<SVGLineElement>(null);
  const ropeHiRef = React.useRef<SVGLineElement>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const charmRef = React.useRef<HTMLButtonElement>(null);

  const [faces, setFaces] = React.useState({ L: 0, R: 0 });
  const [fit, setFit] = React.useState<Fit | null>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });

  const live = React.useRef({
    s: { a1: -0.45, w1: 0, a2: -0.45, w2: 0 } as Swing,
    faces: { L: 0, R: 0 },
    armed: { L: false, R: false },
    w: 0,
    h: 0,
    fit: null as Fit | null,
    drag: null as null | { id: number; to: number; hist: [number, number][]; moved: number; x0: number; y0: number },
    lastUser: -1e9,
    t0: 0,
    reduced: false,
    autoplay,
    paused,
    hover: null as null | [number, number, number],
  });
  live.current.autoplay = autoplay;
  live.current.paused = paused;

  const geo = React.useCallback((w: number, h: number, reduced: boolean) => {
    const base = Math.max(1.05 * h, Math.min(1.9 * h, 0.92 * w));
    const px = reduced ? Math.max(18, w * 0.06) : w / 2;
    const py = Math.min(0.73 * h - base, -(w / 2) / Math.tan(0.68));
    const L = 0.73 * h - py;
    const charmSize = Math.max(46, Math.min(62, h * 0.21, w * 0.14));
    return { L, p: [px, py] as Pt, charm: charmSize };
  }, []);

  React.useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let alive = true;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = r.width;
      const h = r.height;
      if (!w || !h) return;
      const g = Math.max(16, Math.min(32, w * 0.04));
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) return;
      ctx.font = '800 100px "Playfair Display", Georgia, serif';
      const avail = w - 2 * g - 12;
      const sizeOf = (t: string) => {
        const ls = splitLines(t);
        let widest = 0;
        for (const l of ls) widest = Math.max(widest, ctx.measureText(l).width);
        const s = Math.max(22, Math.min((avail / Math.max(1, widest)) * 100, w * 0.088, (h * 0.34) / (ls.length * 0.96)));
        return { s, w: (widest * s) / 100, h: ls.length * 0.96 * s };
      };
      const q = QUESTIONS.map(sizeOf);
      const a = ANSWERS.map(sizeOf);
      const all = q.concat(a);
      const out: Fit = {
        q: q.map((x) => x.s),
        a: a.map((x) => x.s),
        w: Math.max(...all.map((x) => x.w)),
        h: Math.max(...all.map((x) => x.h)),
      };
      if (!alive) return;
      live.current.fit = out;
      live.current.w = w;
      live.current.h = h;
      setFit(out);
      setSize({ w, h });
    };
    measure();
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    fonts?.ready.then(measure).catch(() => {});
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, []);

  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const st = live.current;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    st.reduced = mq.matches;
    const onMq = () => {
      st.reduced = mq.matches;
    };
    mq.addEventListener("change", onMq);

    let raf = 0;
    let last = performance.now();
    st.t0 = last;
    let acc = 0;
    let visible = true;
    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const startLoop = () => {
      if (!raf && visible && !document.hidden && !st.paused) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    const io = new IntersectionObserver((es) => {
      visible = es[0] ? es[0].isIntersecting : true;
      if (visible) startLoop();
      else stopLoop();
    });
    io.observe(el);

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener("visibilitychange", onVisibility);

    if (st.reduced) {
      st.s.a1 = 0;
      st.s.a2 = 0;
    }

    const frame = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || st.paused) return;
      const dtw = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = st.w;
      const h = st.h;
      const f = st.fit;
      if (!w || !h || !f) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const { L, p, charm: cs } = geo(w, h, st.reduced);
      const s = st.s;
      const t = (now - st.t0) / 1000;

      const cx = w / 2;
      const cy = h * 0.42;
      const zone = spanOf(p, cx - f.w / 2, cy - f.h / 2, cx + f.w / 2, cy + f.h / 2);
      const copyAmp = Math.max(-zone[0], zone[1]) + 0.05;
      const idle = now - st.lastUser > 3000 && !st.drag;
      let torque = 0;
      if (!st.reduced && !st.drag && st.autoplay && idle && t > 1.2) {
        torque = pumpTorque(s, Math.min(1.0, copyAmp + 0.04));
      }

      acc += dtw;
      let steps = 0;
      while (acc >= SWING.dt && steps < 40) {
        stepSwing(s, torque, st.drag ? st.drag.to : null);
        acc -= SWING.dt;
        steps++;
      }
      if (steps >= 40) acc = 0;

      const a = s.a1;
      const hid = hiddenSide(a, zone);
      let changed = false;
      if (hid === "L") {
        if (st.armed.L) {
          st.faces = { L: (st.faces.L + 1) % ANSWERS.length, R: st.faces.R };
          st.armed.L = false;
          changed = true;
        }
      } else st.armed.L = true;
      if (hid === "R") {
        if (st.armed.R) {
          st.faces = { L: st.faces.L, R: (st.faces.R + 1) % QUESTIONS.length };
          st.armed.R = false;
          changed = true;
        }
      } else st.armed.R = true;
      if (changed) setFaces({ ...st.faces });

      const drop = st.reduced ? 1 : dropIn(t);
      const rl = L * drop;
      const rx = p[0] + rl * Math.sin(a);
      const ry = p[1] + rl * Math.cos(a);
      const cl = clipperRef.current;
      const fr = faceRRef.current;
      if (cl && fr) {
        cl.style.transform = `translate3d(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px,0) rotate(${(-a).toFixed(5)}rad) translate3d(0,${-HALF_CLIP}px,0)`;
        fr.style.transform = `translate3d(0,${HALF_CLIP}px,0) rotate(${a.toFixed(5)}rad) translate3d(${(-p[0]).toFixed(1)}px,${(-p[1]).toFixed(1)}px,0)`;
      }
      const sh = shadeRef.current;
      if (sh) {
        sh.style.height = `${(L + h * 2).toFixed(0)}px`;
        sh.style.transform = `translate3d(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px,0) rotate(${(-a).toFixed(5)}rad) translateX(-100%)`;
      }
      const rope = ropeRef.current;
      const ropeSh = ropeShRef.current;
      const ropeHi = ropeHiRef.current;
      if (rope && ropeSh && ropeHi) {
        const hx = -0.7 * Math.cos(a);
        const hy = 0.7 * Math.sin(a);
        for (const [ln, dx, dy] of [
          [rope, 0, 0],
          [ropeSh, 6, 9],
          [ropeHi, hx, hy],
        ] as [SVGLineElement, number, number][]) {
          ln.setAttribute("x1", (p[0] + dx).toFixed(1));
          ln.setAttribute("y1", (p[1] + dy).toFixed(1));
          ln.setAttribute("x2", (rx + dx).toFixed(1));
          ln.setAttribute("y2", (ry + dy).toFixed(1));
        }
      }
      const box = boxRef.current;
      const ch = charmRef.current;
      if (box && ch) {
        box.style.transform = `translate3d(${(rx - cs / 2).toFixed(1)}px,${(ry - cs * 0.1).toFixed(1)}px,0)`;
        ch.style.transform = `rotate(${(-s.a2).toFixed(5)}rad)`;
      }
      if (visible && !document.hidden && !st.paused) {
        raf = requestAnimationFrame(frame);
      }
    };
    startLoop();
    return () => {
      stopLoop();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      mq.removeEventListener("change", onMq);
    };
  }, [geo, paused]);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = rootRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const kick = (dir: number, amount: number) => {
    const st = live.current;
    st.s.w1 += dir * amount;
    st.lastUser = performance.now();
  };

  const tugDir = () => {
    const s = live.current.s;
    return s.w1 !== 0 ? Math.sign(s.w1) : -Math.sign(s.a1 || 1);
  };

  const onCharmDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current;
    if (!st.w) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { p } = geo(st.w, st.h, st.reduced);
    const q = local(e);
    const a = angleFrom(p, q);
    st.drag = { id: e.pointerId, to: a, hist: [[performance.now(), a]], moved: 0, x0: q[0], y0: q[1] };
    st.lastUser = performance.now();
  };

  const onCharmMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current;
    const d = st.drag;
    if (!d || d.id !== e.pointerId) return;
    const { p } = geo(st.w, st.h, st.reduced);
    const q = local(e);
    const a = Math.max(-1.15, Math.min(1.15, angleFrom(p, q)));
    d.to = a;
    d.moved = Math.max(d.moved, Math.hypot(q[0] - d.x0, q[1] - d.y0));
    const now = performance.now();
    d.hist.push([now, a]);
    while (d.hist.length > 2 && now - d.hist[0][0] > 90) d.hist.shift();
    st.lastUser = now;
  };

  const onCharmUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current;
    const d = st.drag;
    if (!d || d.id !== e.pointerId) return;
    st.drag = null;
    st.lastUser = performance.now();
    if (d.moved < 6) {
      kick(tugDir(), 0.75);
      return;
    }
    const h0 = d.hist[0];
    const h1 = d.hist[d.hist.length - 1];
    const dt = (h1[0] - h0[0]) / 1000;
    if (dt > 0.008) st.s.w1 = Math.max(-3.0, Math.min(3.0, (h1[1] - h0[1]) / dt));
  };

  const onRootMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = live.current;
    if (st.drag || e.pointerType !== "mouse" || !st.w) return;
    const { L, p } = geo(st.w, st.h, st.reduced);
    const q = local(e);
    const prev = st.hover;
    const now = performance.now();
    st.hover = [q[0], q[1], now];
    if (!prev || now - prev[2] > 80) return;
    const a = st.s.a1;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const along = (q[0] - p[0]) * s + (q[1] - p[1]) * c;
    const across = (q[0] - p[0]) * c - (q[1] - p[1]) * s;
    if (along < 0 || along > L * 1.08 || Math.abs(across) > 26) return;
    const mv = (q[0] - prev[0]) * c - (q[1] - prev[1]) * s;
    st.s.w1 += Math.max(-0.12, Math.min(0.12, (mv / L) * 1.6));
    st.lastUser = now;
  };

  const onCharmKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      kick(e.key === "ArrowLeft" ? -1 : 1, 0.6);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      kick(tugDir(), 0.75);
    }
  };

  const { charm: charmSize } = geo(size.w || 640, size.h || 280, false);

  const renderFace = (side: "L" | "R") => {
    const isCream = side === "L";
    const bg = isCream ? CREAM_BG : GREEN_BG;
    const fg = isCream ? CREAM_INK : GREEN_INK;
    const muted = isCream ? CREAM_MUTED : GREEN_MUTED;
    const list = isCream ? ANSWERS : QUESTIONS;
    const idx = faces[side] % list.length;
    const fs = fit ? (isCream ? fit.a : fit.q)[idx] : 0;
    const tab = isCream ? -1 : undefined;

    const content = (
      <div
        ref={isCream ? undefined : faceRRef}
        aria-hidden={isCream ? true : undefined}
        className={
          isCream
            ? "absolute inset-0 overflow-hidden flex flex-col justify-between p-4 sm:p-6"
            : "absolute left-0 top-0 overflow-hidden flex flex-col justify-between p-4 sm:p-6 origin-top-left will-change-transform pointer-events-auto"
        }
        style={
          isCream
            ? { background: bg, color: fg, zIndex: 0 }
            : {
                background: bg,
                color: fg,
                width: size.w ? `${size.w}px` : "100%",
                height: size.h ? `${size.h}px` : "100%",
              }
        }
      >
        <div className="flex items-center justify-between gap-2 text-[clamp(8.5px,2.3vw,10px)] font-bold uppercase tracking-[0.12em] sm:tracking-[0.18em] whitespace-nowrap" style={{ color: muted }}>
          <span>{isCream ? "Wait for it..." : "Seasonal Specials"}</span>
          <span>{isCream ? "Zero regrets" : "Chef ran out of patience"}</span>
        </div>

        <h3
          className="font-serif font-black uppercase text-center leading-[0.94] tracking-tight pointer-events-none select-none my-auto"
          style={{
            fontSize: fs ? `${fs.toFixed(2)}px` : "clamp(24px, 5vw, 42px)",
            visibility: fit ? "visible" : "hidden",
          }}
        >
          {splitLines(list[idx]).map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
        </h3>

        <div className="flex items-center justify-between gap-2.5 sm:gap-3 pt-1">
          <p className="text-[clamp(10px,2.8vw,11.5px)] font-medium leading-snug flex-1 min-w-0 max-w-[52%] sm:max-w-[54%]" style={{ color: muted }}>
            {isCream
              ? "Go on, blame the weather like everyone else."
              : "For people who came \"just to look.\""}
          </p>
          <button
            type="button"
            tabIndex={tab}
            onClick={onAction}
            className="shrink-0 px-[clamp(11px,3.2vw,16px)] py-[clamp(6px,1.9vw,8px)] rounded-full font-semibold text-[clamp(10px,2.8vw,11.5px)] inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs transition-transform active:scale-95 cursor-pointer"
            style={{ background: fg, color: bg }}
          >
            <span>{ctaLabel}</span>
            <ArrowRight size={12} />
          </button>
        </div>
      </div>
    );

    if (isCream) return content;
    return (
      <div
        ref={clipperRef}
        className="pointer-events-none absolute left-0 top-0 overflow-hidden origin-top-left will-change-transform"
        style={{
          width: HALF_CLIP * 2,
          height: HALF_CLIP * 2,
          zIndex: 2,
        }}
      >
        {content}
      </div>
    );
  };

  return (
    <section
      ref={rootRef}
      onPointerMove={onRootMove}
      aria-label="Seasonal Specials"
      className={`relative overflow-hidden rounded-[24px] sm:rounded-[28px] border border-[#E5DDD1] shadow-md my-2 h-[clamp(228px,64vw,274px)] sm:h-[290px] w-full select-none isolate ${className}`}
      style={{ background: GREEN_BG, color: GREEN_INK }}
    >
      {renderFace("L")}
      <div
        ref={shadeRef}
        className="pointer-events-none absolute left-0 top-0 w-14 origin-top-left"
        style={{
          zIndex: 1,
          background:
            "linear-gradient(to left, rgba(0,0,0,0.22), rgba(0,0,0,0.06) 40%, rgba(0,0,0,0))",
        }}
      />
      {renderFace("R")}

      {/* Swinging Cord */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible z-[4]" aria-hidden="true">
        <line ref={ropeShRef} stroke="rgba(0,0,0,0.18)" strokeWidth={3} strokeLinecap="round" />
        <line ref={ropeRef} stroke="#C8953D" strokeWidth={2} strokeLinecap="round" />
        <line ref={ropeHiRef} stroke="rgba(255,253,249,0.55)" strokeWidth={0.9} strokeLinecap="round" />
      </svg>

      {/* Swinging Dish Charm */}
      <div
        ref={boxRef}
        className="absolute left-0 top-0 z-[5] pointer-events-auto will-change-transform"
        style={{
          width: charmSize,
          height: charmSize,
        }}
      >
        <button
          ref={charmRef}
          type="button"
          aria-label="Swing the seasonal specials pendulum"
          onPointerDown={onCharmDown}
          onPointerMove={onCharmMove}
          onPointerUp={onCharmUp}
          onPointerCancel={onCharmUp}
          onKeyDown={onCharmKey}
          className="relative block h-full w-full rounded-full border-2 border-[#E8BA60] bg-[#FFFDF9] p-0.5 shadow-[0_10px_18px_-4px_rgba(0,0,0,0.38)] cursor-grab active:cursor-grabbing touch-none origin-top focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8BA60]"
        >
          <img
            src={charmImage}
            alt=""
            draggable={false}
            className="h-full w-full rounded-full object-cover pointer-events-none"
          />
        </button>
      </div>
    </section>
  );
}

export default SeasonalPendulumCard;
