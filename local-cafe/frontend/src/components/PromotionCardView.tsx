import { useEffect, useId, useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, Globe, Hand, RotateCw, Sparkles } from "lucide-react";
import type { SocialLinkItem } from "@/lib/api";
import Lanyard from "./Lanyard";

const FALLBACK_LOGO_URL = "/kusum-kunja-cafe-logo.webp";

interface PromotionCardTextures {
  frontImage: string;
  backImage: string;
  strapImage: string;
}

export type SocialPlatform = "facebook" | "instagram" | "google" | "youtube" | "whatsapp" | "x" | "other";

export interface ResolvedSocialEntry {
  kind: SocialPlatform;
  label: string;
  url: string;
  handle: string;
}

const TEXTURE_CACHE = new Map<string, Promise<PromotionCardTextures>>();

function canvasToUrl(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(URL.createObjectURL(blob));
          } else {
            resolve(canvas.toDataURL("image/png"));
          }
        },
        "image/webp",
        0.92,
      );
      return;
    }
    resolve(canvas.toDataURL("image/png"));
  });
}

function loadBitmap(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function detectPlatform(url: string, label?: string): SocialPlatform {
  const s = `${label || ""} ${url}`.toLowerCase();
  if (s.includes("instagram") || s.includes("instagr.am")) return "instagram";
  if (s.includes("facebook") || s.includes("fb.com") || s.includes("fb.me")) return "facebook";
  if (s.includes("g.page") || s.includes("google.") || s.includes("share.google") || s.includes("maps.app.goo.gl")) return "google";
  if (s.includes("youtube") || s.includes("youtu.be")) return "youtube";
  if (s.includes("whatsapp") || s.includes("wa.me")) return "whatsapp";
  if (s.includes("twitter.com") || s.includes("x.com")) return "x";
  return "other";
}

function formatSocialHandle(url: string, kind: SocialPlatform): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "");
    const rawPath = parsed.pathname.replace(/\/+$/, "");
    const segments = rawPath.split("/").filter(Boolean);

    if (kind === "instagram" && segments[0]) {
      return segments[0].startsWith("@") ? segments[0] : `@${segments[0]}`;
    }
    if (kind === "facebook") {
      if (!segments[0] || segments[0] === "profile.php" || segments[0] === "share" || segments[0] === "pages") {
        return "Tap below to visit our page";
      }
      return `fb.com/${segments[0]}`;
    }
    if (kind === "google") {
      return "Tap below to leave a review";
    }
    if (segments.length > 0) {
      return `${host}/${segments.slice(0, 2).join("/")}`;
    }
    return host;
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
  }
}

export function buildResolvedSocials(
  facebookUrl?: string | null,
  instagramUrl?: string | null,
  googleReviewUrl?: string | null,
  socialLinks?: SocialLinkItem[],
): ResolvedSocialEntry[] {
  const entries: ResolvedSocialEntry[] = [];
  if (facebookUrl?.trim()) {
    const url = facebookUrl.trim();
    entries.push({
      kind: "facebook",
      label: "Facebook",
      url,
      handle: formatSocialHandle(url, "facebook"),
    });
  }
  if (instagramUrl?.trim()) {
    const url = instagramUrl.trim();
    entries.push({
      kind: "instagram",
      label: "Instagram",
      url,
      handle: formatSocialHandle(url, "instagram"),
    });
  }
  if (googleReviewUrl?.trim()) {
    const url = googleReviewUrl.trim();
    entries.push({
      kind: "google",
      label: "Rate Us on Google",
      url,
      handle: "Tap below to leave a review",
    });
  }
  if (Array.isArray(socialLinks)) {
    for (const item of socialLinks) {
      if (!item?.url?.trim()) continue;
      const url = item.url.trim();
      const kind = detectPlatform(url, item.label);
      const label = item.label?.trim() || formatSocialHandle(url, kind);
      entries.push({
        kind,
        label,
        url,
        handle: formatSocialHandle(url, kind),
      });
    }
  }
  return entries;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2,
) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((l, i) => ctx.fillText(l, x, startY + i * lineHeight));
}

function drawBrandBadgeOnCanvas(
  ctx: CanvasRenderingContext2D,
  kind: SocialPlatform,
  cx: number,
  cy: number,
  radius: number,
) {
  ctx.save();
  if (kind === "facebook") {
    // Official Facebook Blue circle + vector lowercase 'f'
    ctx.fillStyle = "#1877F2";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    const s = radius / 24;
    ctx.translate(cx - 24 * s, cy - 24 * s);
    ctx.fillStyle = "#FFFFFF";
    const f = new Path2D(
      "M32.4 25.8l1-6.5h-6.2v-4.2c0-1.8.9-3.5 3.7-3.5H34V6.1s-2.6-.4-5-.4c-5.1 0-8.5 3.1-8.5 8.7v4.9h-5.7v6.5h5.7v15.8c1.1.2 2.3.3 3.5.3s2.4-.1 3.5-.3V25.8h4.9z",
    );
    ctx.scale(s, s);
    ctx.fill(f);
  } else if (kind === "instagram") {
    // Authentic Instagram rounded square gradient + camera glyph
    const size = radius * 1.95;
    const x = cx - size / 2;
    const y = cy - size / 2;
    const grad = ctx.createRadialGradient(x + size * 0.25, y + size * 0.95, size * 0.08, x + size * 0.4, y + size * 0.6, size * 1.15);
    grad.addColorStop(0, "#FDF497");
    grad.addColorStop(0.22, "#FD5949");
    grad.addColorStop(0.55, "#D6249F");
    grad.addColorStop(1, "#285AEB");

    ctx.fillStyle = grad;
    drawRoundedRectPath(ctx, x, y, size, size, size * 0.27);
    ctx.fill();

    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = radius * 0.14;
    const inner = size * 0.6;
    drawRoundedRectPath(ctx, cx - inner / 2, cy - inner / 2, inner, inner, inner * 0.28);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, inner * 0.25, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx + inner * 0.27, cy - inner * 0.27, radius * 0.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === "google") {
    // Crisp white badge with authentic 4-color Google 'G' mark
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#E5DDD1";
    ctx.lineWidth = Math.max(1.5, radius * 0.08);
    ctx.stroke();

    const s = radius / 18;
    ctx.save();
    ctx.translate(cx - 12 * s, cy - 12 * s);
    ctx.scale(s, s);
    ctx.fillStyle = "#4285F4";
    ctx.fill(new Path2D("M21.8 12.23c0-.71-.06-1.4-.18-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.47Z"));
    ctx.fillStyle = "#34A853";
    ctx.fill(new Path2D("M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64A10 10 0 0 0 12 22Z"));
    ctx.fillStyle = "#FBBC05";
    ctx.fill(new Path2D("M6.3 13.75a5.98 5.98 0 0 1 0-3.5V7.61H2.89a10 10 0 0 0 0 8.78l3.41-2.64Z"));
    ctx.fillStyle = "#EA4335";
    ctx.fill(new Path2D("M12 5.98c1.5 0 2.84.51 3.9 1.52l2.92-2.92C17.05 2.95 14.74 2 12 2A10 10 0 0 0 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.27 5.7-4.27Z"));
    ctx.restore();
  } else if (kind === "youtube") {
    const w = radius * 2.1;
    const h = radius * 1.5;
    ctx.fillStyle = "#FF0000";
    drawRoundedRectPath(ctx, cx - w / 2, cy - h / 2, w, h, h * 0.28);
    ctx.fill();

    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    const t = radius * 0.42;
    ctx.moveTo(cx - t * 0.65, cy - t);
    ctx.lineTo(cx + t * 1.05, cy);
    ctx.lineTo(cx - t * 0.65, cy + t);
    ctx.closePath();
    ctx.fill();
  } else if (kind === "whatsapp") {
    ctx.fillStyle = "#25D366";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = radius * 0.14;
    ctx.beginPath();
    ctx.arc(cx, cy - radius * 0.03, radius * 0.52, 0.35 * Math.PI, 2.08 * Math.PI);
    ctx.stroke();
  } else if (kind === "x") {
    ctx.fillStyle = "#14171A";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = radius * 0.16;
    ctx.lineCap = "round";
    const d = radius * 0.42;
    ctx.beginPath();
    ctx.moveTo(cx - d, cy - d);
    ctx.lineTo(cx + d, cy + d);
    ctx.moveTo(cx + d, cy - d);
    ctx.lineTo(cx - d, cy + d);
    ctx.stroke();
  } else {
    ctx.fillStyle = "#7B4E35";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#FFFDF9";
    ctx.lineWidth = radius * 0.12;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * 0.22, radius * 0.48, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - radius * 0.48, cy);
    ctx.lineTo(cx + radius * 0.48, cy);
    ctx.stroke();
  }
  ctx.restore();
}

function BrandBadgeSvg({ kind }: { kind: SocialPlatform }) {
  const gradId = useId();
  if (kind === "facebook") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill="#1877F2" />
        <path
          d="M15.9 12.8l.5-3.1h-3v-2c0-.9.4-1.7 1.8-1.7h1.4V3.4s-1.2-.2-2.4-.2c-2.5 0-4.1 1.5-4.1 4.2v2.3H7.4v3.1h2.7v7.5a11.4 11.4 0 0 0 3.3 0v-7.5h2.5Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }
  if (kind === "instagram") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <defs>
          <radialGradient id={gradId} cx="30%" cy="107%" r="150%">
            <stop offset="0%" stopColor="#FDF497" />
            <stop offset="10%" stopColor="#FDF497" />
            <stop offset="45%" stopColor="#FD5949" />
            <stop offset="65%" stopColor="#D6249F" />
            <stop offset="90%" stopColor="#285AEB" />
          </radialGradient>
        </defs>
        <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill={`url(#${gradId})`} />
        <rect x="6" y="6" width="12" height="12" rx="3.6" fill="none" stroke="#FFFFFF" strokeWidth="1.7" />
        <circle cx="12" cy="12" r="2.9" fill="none" stroke="#FFFFFF" strokeWidth="1.7" />
        <circle cx="15.8" cy="8.2" r="1" fill="#FFFFFF" />
      </svg>
    );
  }
  if (kind === "google") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <path fill="#4285F4" d="M21.8 12.23c0-.71-.06-1.4-.18-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.47Z" />
        <path fill="#34A853" d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64A10 10 0 0 0 12 22Z" />
        <path fill="#FBBC05" d="M6.3 13.75a5.98 5.98 0 0 1 0-3.5V7.61H2.89a10 10 0 0 0 0 8.78l3.41-2.64Z" />
        <path fill="#EA4335" d="M12 5.98c1.5 0 2.84.51 3.9 1.52l2.92-2.92C17.05 2.95 14.74 2 12 2A10 10 0 0 0 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.27 5.7-4.27Z" />
      </svg>
    );
  }
  if (kind === "youtube") {
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <rect x="1.5" y="4.5" width="21" height="15" rx="4.2" fill="#FF0000" />
        <path d="M10 9.1v5.8l5.1-2.9L10 9.1Z" fill="#FFFFFF" />
      </svg>
    );
  }
  return <Globe size={14} className="shrink-0 text-[#7B4E35]" aria-hidden="true" />;
}

async function renderFrontArtwork(
  logoImg: HTMLImageElement | null,
  cafeName: string,
  tagline?: string | null,
): Promise<string> {
  const W = 1024;
  const H = 1440;
  const SCALE = 0.85;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.scale(SCALE, SCALE);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#FFFFFF");
  bg.addColorStop(0.55, "#FBF6ED");
  bg.addColorStop(1, "#F1E5D3");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W / 2, 560, 40, W / 2, 560, 500);
  glow.addColorStop(0, "rgba(232, 186, 96, 0.22)");
  glow.addColorStop(0.55, "rgba(184, 134, 45, 0.08)");
  glow.addColorStop(1, "rgba(255, 253, 249, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const goldGrad = ctx.createLinearGradient(48, 48, W - 48, H - 48);
  goldGrad.addColorStop(0, "#D4A03E");
  goldGrad.addColorStop(0.5, "#9C6B19");
  goldGrad.addColorStop(1, "#C8953D");

  ctx.strokeStyle = goldGrad;
  ctx.lineWidth = 4.5;
  drawRoundedRectPath(ctx, 42, 42, W - 84, H - 84, 52);
  ctx.stroke();

  ctx.strokeStyle = "rgba(184, 134, 45, 0.35)";
  ctx.lineWidth = 1.8;
  drawRoundedRectPath(ctx, 60, 60, W - 120, H - 120, 40);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.fillStyle = "#8E6314";
  ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText("ARTISAN CAFÉ & KITCHEN", W / 2, 240);

  ctx.strokeStyle = "rgba(142, 99, 20, 0.35)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 130, 278);
  ctx.lineTo(W / 2 + 130, 278);
  ctx.stroke();

  const cx = W / 2;
  const cy = 575;
  const rOuter = 236;
  const rInner = 214;

  ctx.save();
  ctx.strokeStyle = goldGrad;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(232, 186, 96, 0.36)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter + 14, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
  ctx.fill();

  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rInner - 6, 0, Math.PI * 2);
    ctx.clip();
    const scale = Math.min((rInner * 2) / logoImg.width, (rInner * 2) / logoImg.height) * 0.96;
    const dw = logoImg.width * scale;
    const dh = logoImg.height * scale;
    ctx.drawImage(logoImg, cx - dw / 2, cy - dh / 2, dw, dh);
    ctx.restore();
  }
  ctx.restore();

  ctx.fillStyle = "#1E1713";
  ctx.font = '700 84px "Playfair Display", Georgia, serif';
  drawWrappedText(ctx, cafeName, W / 2, 920, W - 160, 88, 2);

  ctx.fillStyle = "#4A3B31";
  ctx.font = '500 29px "Plus Jakarta Sans", system-ui, sans-serif';
  drawWrappedText(
    ctx,
    tagline?.trim() || "Freshly brewed coffee, comfort food & warm hospitality.",
    W / 2,
    1042,
    W - 210,
    40,
    2,
  );

  ctx.fillStyle = "rgba(142, 99, 20, 0.32)";
  ctx.fillRect(160, 1215, W - 320, 2);

  ctx.fillStyle = "#7B4E35";
  ctx.font = 'italic 700 26px "Playfair Display", Georgia, serif';
  ctx.fillText("Tap card to flip & connect", W / 2, 1288);

  return canvasToUrl(canvas);
}

async function renderBackArtwork(
  logoImg: HTMLImageElement | null,
  cafeName: string,
  socials: ResolvedSocialEntry[],
): Promise<string> {
  const W = 1024;
  const H = 1440;
  const SCALE = 0.85;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.scale(SCALE, SCALE);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#FFFFFF");
  bg.addColorStop(1, "#F6EDE0");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "#7B4E35";
  ctx.lineWidth = 4;
  drawRoundedRectPath(ctx, 42, 42, W - 84, H - 84, 52);
  ctx.stroke();

  ctx.strokeStyle = "#D4A84D";
  ctx.lineWidth = 1.8;
  drawRoundedRectPath(ctx, 60, 60, W - 120, H - 120, 40);
  ctx.stroke();

  // Top compact emblem (below punch slot)
  const cx = W / 2;
  const cy = 278;
  const r = 78;
  ctx.save();
  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#D4A84D";
  ctx.lineWidth = 3;
  ctx.stroke();
  if (logoImg) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    const scale = Math.min((r * 2) / logoImg.width, (r * 2) / logoImg.height) * 0.96;
    const dw = logoImg.width * scale;
    const dh = logoImg.height * scale;
    ctx.drawImage(logoImg, cx - dw / 2, cy - dh / 2, dw, dh);
  }
  ctx.restore();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.fillStyle = "#7B4E35";
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(cafeName.toUpperCase(), W / 2, 400);

  ctx.fillStyle = "#29231F";
  ctx.font = '700 52px "Playfair Display", Georgia, serif';
  ctx.fillText("Follow & Connect", W / 2, 464);

  ctx.fillStyle = "#D4A84D";
  ctx.fillRect(W / 2 - 90, 512, 180, 3);

  const visibleSocials = socials.slice(0, 4);
  if (visibleSocials.length > 0) {
    const count = visibleSocials.length;
    const rowH = count === 4 ? 126 : 156;
    const gap = count === 4 ? 22 : 28;
    const totalH = count * rowH + (count - 1) * gap;
    const availableTop = 550;
    const availableBottom = 1145;
    let y = availableTop + Math.max(0, (availableBottom - availableTop - totalH) / 2);
    const badgeR = count === 4 ? 29 : 34;

    for (const entry of visibleSocials) {
      ctx.save();
      ctx.fillStyle = "#FFFFFF";
      ctx.shadowColor = "rgba(41, 35, 31, 0.06)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      drawRoundedRectPath(ctx, 108, y, W - 216, rowH, 26);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = "#E5DDD1";
      ctx.lineWidth = 2;
      drawRoundedRectPath(ctx, 108, y, W - 216, rowH, 26);
      ctx.stroke();

      drawBrandBadgeOnCanvas(ctx, entry.kind, 184, y + rowH / 2, badgeR);

      ctx.textAlign = "left";
      ctx.fillStyle = "#1E1713";
      ctx.font = count === 4
        ? '700 30px "Playfair Display", Georgia, serif'
        : '700 32px "Playfair Display", Georgia, serif';
      drawWrappedText(ctx, entry.label, 246, y + rowH * 0.37, W - 384, 34, 1);

      ctx.fillStyle = "#4A3B31";
      ctx.font = '500 22px "Plus Jakarta Sans", system-ui, sans-serif';
      drawWrappedText(ctx, entry.handle, 246, y + rowH * 0.68, W - 384, 26, 1);

      y += rowH + gap;
    }
  } else {
    ctx.fillStyle = "#FFFFFF";
    drawRoundedRectPath(ctx, 108, 700, W - 216, 190, 28);
    ctx.fill();
    ctx.strokeStyle = "#E5DDD1";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#29231F";
    ctx.font = '700 32px "Playfair Display", Georgia, serif';
    ctx.fillText("Stay Connected", W / 2, 768);

    ctx.fillStyle = "#766B61";
    ctx.font = '500 23px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText("Social links can be added in Admin Settings", W / 2, 822);
  }

  ctx.fillStyle = "#29231F";
  drawRoundedRectPath(ctx, 108, 1185, W - 216, 128, 28);
  ctx.fill();

  ctx.textAlign = "center";
  ctx.fillStyle = "#E8BA60";
  ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText("SHARE YOUR MOMENT  •  TAG US", W / 2, 1232);

  ctx.fillStyle = "rgba(255, 253, 249, 0.82)";
  ctx.font = '500 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`Thank you for visiting ${cafeName}`, W / 2, 1276);

  return canvasToUrl(canvas);
}

async function renderStrapArtwork(cafeName: string): Promise<string> {
  const W = 600;
  const H = 160;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = "#3A2318";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "rgba(123, 78, 53, 0.25)";
  ctx.fillRect(0, 18, W, H - 36);

  ctx.fillStyle = "#D4A84D";
  for (let x = 8; x < W; x += 26) {
    ctx.fillRect(x, 12, 14, 4);
    ctx.fillRect(x, H - 16, 14, 4);
  }

  ctx.fillStyle = "#E8BA60";
  ctx.font = '700 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(cafeName.toUpperCase(), W / 2, H / 2 + 2);

  return canvasToUrl(canvas);
}

export interface WarmPromotionOptions {
  restaurantName?: string;
  tagline?: string | null;
  logoUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  googleReviewUrl?: string | null;
  socialLinks?: SocialLinkItem[];
}

export function warmPromotionAssets(opts: WarmPromotionOptions): Promise<PromotionCardTextures> {
  const restaurantName = opts.restaurantName || "Kusum Kunja Café";
  const socials = buildResolvedSocials(
    opts.facebookUrl,
    opts.instagramUrl,
    opts.googleReviewUrl,
    opts.socialLinks,
  );
  const socialKey = socials.map((s) => `${s.label}:${s.url}`).join("|");
  const cacheKey = `${opts.logoUrl || ""}|${restaurantName}|${opts.tagline || ""}|${socialKey}`;

  const existing = TEXTURE_CACHE.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready.catch(() => {});
    }
    const primaryUrl = opts.logoUrl?.trim() || FALLBACK_LOGO_URL;
    let img = await loadBitmap(primaryUrl);
    if (!img && primaryUrl !== FALLBACK_LOGO_URL) {
      img = await loadBitmap(FALLBACK_LOGO_URL);
    }
    const [frontImage, backImage, strapImage] = await Promise.all([
      renderFrontArtwork(img, restaurantName, opts.tagline),
      renderBackArtwork(img, restaurantName, socials),
      renderStrapArtwork(restaurantName),
    ]);
    return { frontImage, backImage, strapImage };
  })();

  TEXTURE_CACHE.set(cacheKey, task);
  return task;
}

export function PromotionCardView({
  open,
  onClose,
  restaurantName = "Kusum Kunja Café",
  tagline,
  logoUrl,
  facebookUrl,
  instagramUrl,
  googleReviewUrl,
  socialLinks,
}: {
  open: boolean;
  onClose: () => void;
  restaurantName?: string;
  tagline?: string | null;
  logoUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  googleReviewUrl?: string | null;
  socialLinks?: SocialLinkItem[];
}) {
  const [textures, setTextures] = useState<PromotionCardTextures | null>(null);
  const [isFlippedToBack, setIsFlippedToBack] = useState(false);

  const socials = useMemo(
    () => buildResolvedSocials(facebookUrl, instagramUrl, googleReviewUrl, socialLinks),
    [facebookUrl, instagramUrl, googleReviewUrl, socialLinks],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    let cancelled = false;
    warmPromotionAssets({
      restaurantName,
      tagline,
      logoUrl,
      facebookUrl,
      instagramUrl,
      googleReviewUrl,
      socialLinks,
    }).then((result) => {
      if (!cancelled) setTextures(result);
    });
    return () => {
      cancelled = true;
    };
  }, [logoUrl, restaurantName, tagline, facebookUrl, instagramUrl, googleReviewUrl, socialLinks]);

  const showRedirectOptions = isFlippedToBack && socials.length > 0;

  return (
    <div
      role="region"
      aria-label={`${restaurantName} Promotion`}
      aria-hidden={!open}
      className={`fixed inset-0 z-30 flex flex-col overflow-hidden pb-[calc(76px+env(safe-area-inset-bottom))] transition-opacity duration-200 motion-reduce:transition-none ${
        open ? "opacity-100 visible pointer-events-auto" : "opacity-0 invisible pointer-events-none"
      }`}
      style={{
        background:
          "radial-gradient(circle at 50% 42%, #FFFDF9 0%, #F8F5EF 58%, #EFE7DA 100%)",
      }}
    >
      {/* Floating Full-Page Header */}
      <div className="pointer-events-none relative z-10 flex items-center justify-between px-4 sm:px-6 pt-[max(0.875rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onClose}
          tabIndex={open ? 0 : -1}
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF9]/92 border border-[#E5DDD1] px-3.5 py-2 text-xs font-semibold text-[#29231F] hover:bg-[#EFE7DA] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7B4E35] transition-colors cursor-pointer"
        >
          <ArrowLeft size={14} className="text-[#7B4E35]" />
          <span>Back</span>
        </button>

        <div className="inline-flex items-center gap-2 rounded-full bg-[#FFFDF9]/92 border border-[#E5DDD1] px-3.5 py-2 text-xs font-semibold text-[#29231F]">
          <Sparkles size={14} className="text-[#8E6314]" />
          <span className="font-serif">{restaurantName}</span>
        </div>
      </div>

      {/* Full-Viewport Interactive Lanyard Stage */}
      <div className="relative flex-1 min-h-0 w-full">
        {textures ? (
          <Lanyard
            frontImage={textures.frontImage}
            backImage={textures.backImage}
            strapImage={textures.strapImage}
            imageFit="cover"
            cardColor="#F3E9D8"
            strapColor="#3A2318"
            orientation="portrait"
            finish="glossy"
            cornerRadius={0.35}
            size={0.58}
            anchor="center"
            strapLength={0.34}
            strapWidth={0.7}
            metal="gold"
            gravity={1}
            damping={0.5}
            elasticity={0.55}
            breeze={0.5}
            interactive
            intro
            paused={!open}
            onFlipChange={setIsFlippedToBack}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 text-[#766B61]">
            <Sparkles size={26} className="text-[#8E6314] animate-pulse" />
            <p className="text-xs font-medium text-[#29231F]">Loading Promotion…</p>
          </div>
        )}
      </div>

      {/* Interactive Footer Overlay: Pinned over bottom margin so toggling social links never resizes/shrinks the 3D Lanyard stage */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom)+10px)] z-10 flex flex-col items-center gap-2 px-4">
        <div
          className={`flex flex-wrap items-center justify-center gap-2 transition-[opacity,transform] duration-250 ease-out motion-reduce:transition-none ${
            showRedirectOptions
              ? "opacity-100 translate-y-0"
              : "opacity-0 translate-y-2"
          }`}
          aria-hidden={!showRedirectOptions}
        >
          {socials.map((item, idx) => (
            <a
              key={`${item.label}-${idx}`}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={open && showRedirectOptions ? 0 : -1}
              className={`inline-flex items-center gap-2 rounded-full bg-[#FFFDF9]/95 border border-[#E5DDD1] px-4 py-2 text-xs font-semibold text-[#29231F] hover:bg-[#EFE7DA] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7B4E35] transition-colors shadow-xs ${
                showRedirectOptions ? "pointer-events-auto" : "pointer-events-none"
              }`}
            >
              <BrandBadgeSvg kind={item.kind} />
              <span>{item.kind === "google" ? item.label : `Visit ${item.label}`}</span>
              <ExternalLink size={12} className="text-[#766B61]" />
            </a>
          ))}
        </div>

        <div className="pointer-events-none inline-flex items-center gap-4 rounded-full bg-[#FFFDF9]/92 border border-[#E5DDD1] px-4 py-2 text-[11px] font-medium text-[#29231F]">
          <span className="inline-flex items-center gap-1.5">
            <Hand size={13} className="text-[#7B4E35]" />
            Drag to swing
          </span>
          <span className="h-3 w-px bg-[#E5DDD1]" aria-hidden="true" />
          <span className="inline-flex items-center gap-1.5">
            <RotateCw size={13} className="text-[#7B4E35]" />
            {isFlippedToBack ? "Tap card to flip front" : "Tap card to flip"}
          </span>
        </div>
      </div>
    </div>
  );
}

export default PromotionCardView;
