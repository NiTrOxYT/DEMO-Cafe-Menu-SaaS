import React, { useState, useEffect, useRef } from "react";
import {
  Download,
  Printer,
  FileText,
  Plus,
  Trash2,
  Globe,
  Check,
  Coffee,
  ExternalLink,
  Scissors,
  Layers,
} from "lucide-react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getSettings, RestaurantSettings } from "@/lib/api";
import QRCode from "qrcode";

gsap.registerPlugin(useGSAP);

const QR_BASE_URL_KEY = "local_cafe_qr_base_url";
const QR_THEME_KEY = "local_cafe_qr_cafe_theme";
const QR_TABLES_KEY = "local_cafe_qr_tables_list";

type TableEntry = { id: string; number: string };
type ThemeOption = "latte" | "espresso";

interface CafeThemeColors {
  name: string;
  swatch: string;
  cardBg: string;
  bandBg: string;
  outerBorder: string;
  innerBorder: string;
  badgeBg: string;
  badgeText: string;
  qrDark: string;
  qrFrameBorder: string;
  textHeading: string;
  textSub: string;
  textBody: string;
  accent: string;
  divider: string;
}

const CAFE_THEMES: Record<ThemeOption, CafeThemeColors> = {
  latte: {
    name: "Warm Crema",
    swatch: "#FBF7F0",
    cardBg: "#FBF7F0",
    bandBg: "#F2E9DB",
    outerBorder: "#CBB89E",
    innerBorder: "#DFD2BF",
    badgeBg: "#6F432B",
    badgeText: "#FFFDF9",
    qrDark: "#241914",
    qrFrameBorder: "#DFD2BF",
    textHeading: "#241914",
    textSub: "#7B4E35",
    textBody: "#5F4D42",
    accent: "#9E6644",
    divider: "#E3D6C4",
  },
  espresso: {
    name: "Dark Roast",
    swatch: "#221914",
    cardBg: "#221914",
    bandBg: "#2D211B",
    outerBorder: "#564034",
    innerBorder: "#45332A",
    badgeBg: "#D8A46F",
    badgeText: "#221914",
    qrDark: "#221914",
    qrFrameBorder: "#45332A",
    textHeading: "#F7EFE5",
    textSub: "#D8A46F",
    textBody: "#CFC0B3",
    accent: "#D8A46F",
    divider: "#3E2E26",
  },
};

/** Minimal geometric espresso cup & steam emblem matching the canvas renderer */
function CafeCupCrest({ accent, ink }: { accent: string; ink: string }) {
  return (
    <div className="flex items-center justify-center gap-2.5 w-full">
      <span className="h-px flex-1 max-w-[46px]" style={{ backgroundColor: accent, opacity: 0.45 }} />
      <svg
        viewBox="0 0 36 28"
        className="w-7 h-5 shrink-0"
        fill="none"
        aria-hidden="true"
      >
        {/* Rising steam */}
        <path
          d="M12.5 7C11.5 5 13.5 3.5 12.5 1.8M17.5 6.5C16.5 4.5 18.5 3 17.5 1.2M22.5 7C21.5 5 23.5 3.5 22.5 1.8"
          stroke={accent}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        {/* Cup body */}
        <path
          d="M9 11H25V17C25 20.5 21.8 23 17 23C12.2 23 9 20.5 9 17V11Z"
          stroke={ink}
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        {/* Cup handle */}
        <path
          d="M25 12.5H27.2C28.8 12.5 30 13.7 30 15.2C30 16.8 28.8 18 27.2 18H25"
          stroke={ink}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {/* Saucer */}
        <path
          d="M6.5 25.5H28.5"
          stroke={accent}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      <span className="h-px flex-1 max-w-[46px]" style={{ backgroundColor: accent, opacity: 0.45 }} />
    </div>
  );
}

/**
 * Artisanal Café Table QR Card Preview
 * Matches the offscreen 1200x1680 print canvas 1:1.
 */
function CafeTableQRCard({
  tableNumber,
  url,
  restaurantName,
  tagline,
  theme = "latte",
  size = "normal",
  className = "",
}: {
  tableNumber?: string;
  url: string;
  restaurantName: string;
  tagline?: string;
  theme?: ThemeOption;
  size?: "normal" | "compact";
  className?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>("");
  const activeTheme = CAFE_THEMES[theme] || CAFE_THEMES.latte;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(url, {
      width: 640,
      margin: 2,
      color: { dark: activeTheme.qrDark, light: "#FFFFFF" },
      errorCorrectionLevel: "H",
    })
      .then((qrUrl) => {
        if (active) setDataUrl(qrUrl);
      })
      .catch((err) => console.error("QR render error:", err));

    return () => {
      active = false;
    };
  }, [url, activeTheme]);

  const isCompact = size === "compact";

  return (
    <div
      style={{
        backgroundColor: activeTheme.cardBg,
        borderColor: activeTheme.outerBorder,
      }}
      className={`relative rounded-2xl border-[1.5px] flex flex-col justify-between overflow-hidden select-none ${
        isCompact ? "w-64 p-4" : "w-[300px] sm:w-[324px] p-5"
      } ${className}`}
    >
      {/* Single crisp inner hairline frame */}
      <div
        className="absolute inset-2.5 rounded-xl pointer-events-none border"
        style={{ borderColor: activeTheme.innerBorder }}
      />

      {/* Corner registration ticks like a printed café tasting card */}
      <span
        className="absolute top-3.5 left-3.5 w-2.5 h-2.5 border-t border-l pointer-events-none"
        style={{ borderColor: activeTheme.accent }}
      />
      <span
        className="absolute top-3.5 right-3.5 w-2.5 h-2.5 border-t border-r pointer-events-none"
        style={{ borderColor: activeTheme.accent }}
      />
      <span
        className="absolute bottom-3.5 left-3.5 w-2.5 h-2.5 border-b border-l pointer-events-none"
        style={{ borderColor: activeTheme.accent }}
      />
      <span
        className="absolute bottom-3.5 right-3.5 w-2.5 h-2.5 border-b border-r pointer-events-none"
        style={{ borderColor: activeTheme.accent }}
      />

      {/* Card Content */}
      <div className="relative z-10 flex flex-col items-center text-center gap-3 py-1">
        {/* Café Crest + Brand */}
        <div className="w-full space-y-1.5 pt-0.5">
          <CafeCupCrest accent={activeTheme.accent} ink={activeTheme.textHeading} />

          <h3
            className="font-serif font-bold tracking-wide text-lg sm:text-[19px] leading-tight text-balance px-2"
            style={{ color: activeTheme.textHeading }}
          >
            {restaurantName}
          </h3>

          <p
            className="text-[10px] font-medium tracking-[0.16em] uppercase px-2"
            style={{ color: activeTheme.textSub }}
          >
            {tagline || "Artisanal Roastery & Café"}
          </p>
        </div>

        {/* High-contrast Table Number Stamp */}
        {tableNumber && (
          <div className="flex items-center justify-center w-full">
            <span
              style={{
                backgroundColor: activeTheme.badgeBg,
                color: activeTheme.badgeText,
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1 rounded-full text-xs font-mono font-bold tracking-[0.14em] uppercase"
            >
              <Coffee size={12} />
              {`Table ${tableNumber}`}
            </span>
          </div>
        )}

        {/* Clean High-Contrast QR Placard */}
        <div
          className="p-3 bg-white rounded-xl border flex items-center justify-center"
          style={{ borderColor: activeTheme.qrFrameBorder }}
        >
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={tableNumber ? `Table ${tableNumber} QR Code` : "Menu QR Code"}
              className={
                isCompact
                  ? "w-36 h-36 object-contain rounded"
                  : "w-44 h-44 sm:w-46 sm:h-46 object-contain rounded"
              }
            />
          ) : (
            <div
              className={`${
                isCompact ? "w-36 h-36" : "w-44 h-44 sm:w-46 sm:h-46"
              } flex items-center justify-center bg-black/5 rounded animate-pulse`}
            >
              <span className="text-xs" style={{ color: activeTheme.textSub }}>
                Generating...
              </span>
            </div>
          )}
        </div>

        {/* Warm Café Invitation */}
        <div className="space-y-1 px-1">
          <h4
            className="font-serif font-bold text-base sm:text-[17px] leading-snug"
            style={{ color: activeTheme.textHeading }}
          >
            Scan to Order
          </h4>
          <p
            className="text-[11px] leading-relaxed max-w-[215px] mx-auto"
            style={{ color: activeTheme.textBody }}
          >
            Browse freshly brewed coffee & kitchen favorites right from your table.
          </p>
        </div>

        {/* Clean 3-part Ritual Strip */}
        <div
          style={{
            backgroundColor: activeTheme.bandBg,
            borderColor: activeTheme.divider,
            color: activeTheme.textHeading,
          }}
          className="w-full py-1.5 px-2.5 rounded-lg border grid grid-cols-3 text-[10px] font-medium divide-x"
        >
          <span className="truncate px-1" style={{ borderColor: activeTheme.divider }}>
            1. Scan QR
          </span>
          <span className="truncate px-1" style={{ borderColor: activeTheme.divider }}>
            2. Order Fresh
          </span>
          <span className="truncate px-1" style={{ borderColor: activeTheme.divider }}>
            3. Served Hot
          </span>
        </div>

        {/* Minimal Footer */}
        <div
          className="pt-2 border-t w-full text-center"
          style={{ borderColor: activeTheme.divider }}
        >
          <p
            className="text-[9.5px] uppercase tracking-[0.18em] font-semibold"
            style={{ color: activeTheme.textSub }}
          >
            Freshly Brewed Table Service
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Offscreen 1200x1680 Canvas Renderer matching CafeTableQRCard 1:1
 */
async function renderCafeCardToCanvas(options: {
  restaurantName: string;
  tableNumber?: string;
  url: string;
  tagline?: string;
  theme?: ThemeOption;
}): Promise<string> {
  const {
    restaurantName,
    tableNumber,
    url,
    tagline = "Artisanal Roastery & Café",
    theme = "latte",
  } = options;

  const activeTheme = CAFE_THEMES[theme] || CAFE_THEMES.latte;

  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const qrDataUrl = await QRCode.toDataURL(url, {
    width: 720,
    margin: 2,
    color: { dark: activeTheme.qrDark, light: "#FFFFFF" },
    errorCorrectionLevel: "H",
  });

  const qrImg = new Image();
  qrImg.src = qrDataUrl;
  await new Promise((resolve, reject) => {
    qrImg.onload = resolve;
    qrImg.onerror = reject;
  });

  const W = 1200;
  const H = 1680;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const wrapLines = (text: string, maxWidth: number): string[] => {
    const words = text.trim().split(/\s+/);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  // Card background & crisp rounded edges
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, 52);
  ctx.clip();
  ctx.fillStyle = activeTheme.cardBg;
  ctx.fillRect(0, 0, W, H);

  // Outer card border
  ctx.strokeStyle = activeTheme.outerBorder;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(3, 3, W - 6, H - 6, 50);
  ctx.stroke();

  // Single crisp inner hairline frame
  ctx.strokeStyle = activeTheme.innerBorder;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(36, 36, W - 72, H - 72, 36);
  ctx.stroke();

  // 4 Corner registration L-ticks
  const drawCornerTick = (x: number, y: number, dx: number, dy: number) => {
    ctx.strokeStyle = activeTheme.accent;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(x + dx * 28, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * 28);
    ctx.stroke();
  };
  drawCornerTick(60, 60, 1, 1);
  drawCornerTick(W - 60, 60, -1, 1);
  drawCornerTick(60, H - 60, 1, -1);
  drawCornerTick(W - 60, H - 60, -1, -1);

  // Header Crest (espresso cup + saucer + steam + flanking lines)
  const crestY = 122;
  ctx.strokeStyle = activeTheme.accent;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 220, crestY);
  ctx.lineTo(W / 2 - 68, crestY);
  ctx.moveTo(W / 2 + 68, crestY);
  ctx.lineTo(W / 2 + 220, crestY);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Draw crisp espresso cup crest centered at (W/2, crestY)
  ctx.save();
  ctx.translate(W / 2 - 54, crestY - 40);
  ctx.scale(3, 3);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = activeTheme.accent;
  ctx.lineWidth = 1.5;
  ctx.stroke(
    new Path2D(
      "M12.5 7C11.5 5 13.5 3.5 12.5 1.8M17.5 6.5C16.5 4.5 18.5 3 17.5 1.2M22.5 7C21.5 5 23.5 3.5 22.5 1.8"
    )
  );
  ctx.strokeStyle = activeTheme.textHeading;
  ctx.lineWidth = 1.7;
  ctx.stroke(new Path2D("M9 11H25V17C25 20.5 21.8 23 17 23C12.2 23 9 20.5 9 17V11Z"));
  ctx.stroke(new Path2D("M25 12.5H27.2C28.8 12.5 30 13.7 30 15.2C30 16.8 28.8 18 27.2 18H25"));
  ctx.strokeStyle = activeTheme.accent;
  ctx.lineWidth = 1.6;
  ctx.stroke(new Path2D("M6.5 25.5H28.5"));
  ctx.restore();

  // Café Name & Tagline
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const nameY = 210;
  ctx.font = "700 64px 'Playfair Display', Georgia, serif";
  ctx.fillStyle = activeTheme.textHeading;
  ctx.fillText(restaurantName, W / 2, nameY);

  ctx.font = "600 26px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillStyle = activeTheme.textSub;
  ctx.fillText(tagline.toUpperCase().split("").join(" "), W / 2, nameY + 56);

  // Table Number Stamp
  let qrBoxY = nameY + 110;
  if (tableNumber) {
    const pillText = `TABLE ${tableNumber.toUpperCase()}`;
    ctx.font = "700 34px 'JetBrains Mono', monospace";
    const textW = ctx.measureText(pillText).width;
    const pillW = Math.max(330, textW + 132);
    const pillH = 72;
    const pillX = W / 2 - pillW / 2;
    const pillY = nameY + 94;

    ctx.fillStyle = activeTheme.badgeBg;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();

    // Mini coffee cup icon inside stamp
    const iconX = W / 2 - textW / 2 - 22;
    const iconY = pillY + pillH / 2;
    ctx.strokeStyle = activeTheme.badgeText;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(iconX - 13, iconY - 10, 22, 20, [2, 2, 7, 7]);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(iconX + 11, iconY - 1, 5.5, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();

    ctx.fillStyle = activeTheme.badgeText;
    ctx.fillText(pillText, W / 2 + 18, pillY + pillH / 2 + 1);
    qrBoxY = pillY + pillH + 46;
  }

  // Clean White High-Contrast QR Placard
  const qrBoxSize = 710;
  const qrBoxX = (W - qrBoxSize) / 2;

  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = activeTheme.qrFrameBorder;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 36);
  ctx.fill();
  ctx.stroke();

  const qrPad = 42;
  ctx.drawImage(
    qrImg,
    qrBoxX + qrPad,
    qrBoxY + qrPad,
    qrBoxSize - qrPad * 2,
    qrBoxSize - qrPad * 2
  );

  // "Scan to Order" Invitation
  const ctaY = qrBoxY + qrBoxSize + 62;
  ctx.font = "700 54px 'Playfair Display', Georgia, serif";
  ctx.fillStyle = activeTheme.textHeading;
  ctx.fillText("Scan to Order", W / 2, ctaY);

  ctx.font = "500 30px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillStyle = activeTheme.textBody;
  const subLines = wrapLines(
    "Browse freshly brewed coffee & kitchen favorites right from your table.",
    780
  );
  let subY = ctaY + 56;
  for (const line of subLines) {
    ctx.fillText(line, W / 2, subY);
    subY += 42;
  }

  // Clean 3-column ritual strip
  const stripY = subY + 22;
  const stripW = 900;
  const stripX = W / 2 - stripW / 2;
  const stripH = 74;

  ctx.fillStyle = activeTheme.bandBg;
  ctx.strokeStyle = activeTheme.divider;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(stripX, stripY, stripW, stripH, 20);
  ctx.fill();
  ctx.stroke();

  // Column dividers
  ctx.beginPath();
  ctx.moveTo(stripX + stripW / 3, stripY + 14);
  ctx.lineTo(stripX + stripW / 3, stripY + stripH - 14);
  ctx.moveTo(stripX + (stripW * 2) / 3, stripY + 14);
  ctx.lineTo(stripX + (stripW * 2) / 3, stripY + stripH - 14);
  ctx.stroke();

  ctx.font = "600 26px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillStyle = activeTheme.textHeading;
  ctx.fillText("1. Scan QR", stripX + stripW / 6, stripY + stripH / 2 + 1);
  ctx.fillText("2. Order Fresh", stripX + stripW / 2, stripY + stripH / 2 + 1);
  ctx.fillText("3. Served Hot", stripX + (stripW * 5) / 6, stripY + stripH / 2 + 1);

  // Footer hairline & note
  const footerDividerY = stripY + stripH + 40;
  ctx.strokeStyle = activeTheme.divider;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(100, footerDividerY);
  ctx.lineTo(W - 100, footerDividerY);
  ctx.stroke();

  ctx.font = "600 24px 'Plus Jakarta Sans', system-ui, sans-serif";
  ctx.fillStyle = activeTheme.textSub;
  ctx.fillText("FRESHLY BREWED TABLE SERVICE", W / 2, footerDividerY + 46);

  ctx.restore();
  return canvas.toDataURL("image/png");
}

export default function QRPage() {
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [theme, setTheme] = useState<ThemeOption>(() => {
    const saved = localStorage.getItem(QR_THEME_KEY);
    return saved === "espresso" || saved === "latte" ? saved : "latte";
  });
  const [tables, setTables] = useState<TableEntry[]>(() => {
    try {
      const saved = localStorage.getItem(QR_TABLES_KEY);
      if (saved) return JSON.parse(saved);
    } catch (_) {}
    return [
      { id: "1", number: "1" },
      { id: "2", number: "2" },
      { id: "3", number: "3" },
      { id: "4", number: "4" },
      { id: "5", number: "5" },
    ];
  });
  const [newTable, setNewTable] = useState("");
  const [publicBaseUrl, setPublicBaseUrl] = useState(() => {
    return localStorage.getItem(QR_BASE_URL_KEY) || window.location.origin;
  });
  const [urlSavedNotice, setUrlSavedNotice] = useState(false);
  const [downloadingBatch, setDownloadingBatch] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pickupCopied, setPickupCopied] = useState(false);

  const cardsGridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getSettings().then(setSettings).catch(() => {});
  }, []);

  useGSAP(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const cards = cardsGridRef.current?.querySelectorAll(".qr-table-card");
      if (!cards || cards.length === 0) return;
      gsap.fromTo(
        cards,
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.35,
          stagger: 0.04,
          ease: "power2.out",
          clearProps: "transform,opacity",
        }
      );
    },
    { scope: cardsGridRef, dependencies: [tables.length] }
  );

  const handleBaseUrlChange = (val: string) => {
    setPublicBaseUrl(val);
    localStorage.setItem(QR_BASE_URL_KEY, val);
    setUrlSavedNotice(true);
    setTimeout(() => setUrlSavedNotice(false), 2000);
  };

  const handleThemeChange = (newTheme: ThemeOption) => {
    setTheme(newTheme);
    localStorage.setItem(QR_THEME_KEY, newTheme);
  };

  const getMenuUrl = (table?: string) => {
    let cleanBase = publicBaseUrl.trim();
    if (!cleanBase) cleanBase = window.location.origin;
    if (!cleanBase.endsWith("/")) cleanBase += "/";
    return table ? `${cleanBase}?table=${encodeURIComponent(table)}` : cleanBase;
  };

  const getPickupUrl = () => `${getMenuUrl()}pickup`;

  const restaurantName = settings?.restaurantName ?? "Kusum Kunja Café";
  const tagline = settings?.tagline ?? "Artisanal Roastery & Café";
  const cafeSlug =
    restaurantName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "cafe";

  const addTable = () => {
    const num = newTable.trim();
    if (!num || tables.some((t) => t.number === num)) return;
    const updated = [...tables, { id: String(Date.now()), number: num }];
    setTables(updated);
    localStorage.setItem(QR_TABLES_KEY, JSON.stringify(updated));
    setNewTable("");
  };

  const removeTable = (id: string) => {
    const updated = tables.filter((t) => t.id !== id);
    setTables(updated);
    localStorage.setItem(QR_TABLES_KEY, JSON.stringify(updated));
  };

  const downloadCardPNG = async (tableNumber?: string) => {
    const url = getMenuUrl(tableNumber);
    try {
      const dataUrl = await renderCafeCardToCanvas({
        restaurantName,
        tableNumber,
        url,
        tagline,
        theme,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = tableNumber
        ? `${cafeSlug}-table-${tableNumber}-qr-card.png`
        : `${cafeSlug}-menu-qr-card.png`;
      a.click();
    } catch (err) {
      console.error("Failed to render card PNG:", err);
      alert("Failed to render card image. Please try again.");
    }
  };

  const downloadRawQR = async (tableNumber?: string) => {
    const url = getMenuUrl(tableNumber);
    try {
      const dataUrl = await QRCode.toDataURL(url, {
        width: 1024,
        margin: 2,
        color: { dark: CAFE_THEMES[theme].qrDark, light: "#FFFFFF" },
        errorCorrectionLevel: "H",
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = tableNumber
        ? `${cafeSlug}-table-${tableNumber}-qr.png`
        : `${cafeSlug}-menu-qr.png`;
      a.click();
    } catch (err) {
      console.error("Failed to download raw QR:", err);
    }
  };

  const downloadAllCardsBatch = async () => {
    if (tables.length === 0) return;
    try {
      setDownloadingBatch(true);
      for (const table of tables) {
        await downloadCardPNG(table.number);
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      setDownloadingBatch(false);
    }
  };

  const downloadMultiCardSheetPDF = async () => {
    if (tables.length === 0) return;
    try {
      setGeneratingPdf(true);
      const { default: jsPDF } = await import("jspdf");
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      const cardW = 90;
      const cardH = 126;
      const marginX = 10;
      const marginY = 16;
      const gapX = 10;
      const gapY = 12;

      let currentPage = 1;

      for (let i = 0; i < tables.length; i++) {
        const table = tables[i];
        const pageIndex = i % 4;

        if (i > 0 && pageIndex === 0) {
          doc.addPage();
          currentPage++;
        }

        const col = pageIndex % 2;
        const row = Math.floor(pageIndex / 2);

        const x = marginX + col * (cardW + gapX);
        const y = marginY + row * (cardH + gapY);

        if (pageIndex === 0) {
          doc.setFont("times", "bold");
          doc.setFontSize(10);
          doc.setTextColor(36, 25, 20);
          doc.text(
            `${restaurantName} — Table QR Cards Sheet (A4 Cut-Ready • Page ${currentPage})`,
            105,
            10,
            { align: "center" }
          );
        }

        const cardPng = await renderCafeCardToCanvas({
          restaurantName,
          tableNumber: table.number,
          url: getMenuUrl(table.number),
          tagline,
          theme,
        });

        doc.addImage(cardPng, "PNG", x, y, cardW, cardH);

        doc.setDrawColor(195, 178, 156);
        doc.setLineWidth(0.3);
        doc.setLineDashPattern([2, 2], 0);
        doc.rect(x - 1, y - 1, cardW + 2, cardH + 2);
      }

      doc.save(`${cafeSlug}-table-qr-cards-sheet.pdf`);
    } catch (err) {
      console.error("PDF generation failed:", err);
      alert("Failed to generate PDF sheet. Please try again.");
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <div className="space-y-8 max-w-6xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-border/80">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-900/10 border border-amber-900/20 text-[#7B4E35] dark:text-amber-400 flex items-center justify-center">
            <Coffee className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl sm:text-2xl font-serif font-bold tracking-tight text-foreground">
                Table-Specific QR Codes
              </h2>
              <Badge className="bg-[#7B4E35] text-white border-0 text-[10px] font-semibold">
                {tables.length} {tables.length === 1 ? "Table" : "Tables"}
              </Badge>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Artisanal table cards tuned for each table. Scanning locks the guest to that table automatically.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.print()}
            disabled={tables.length === 0}
            className="text-xs gap-1.5"
            title="Print cut-ready 4-up A4 sheet of all table QR cards"
          >
            <Printer size={14} /> Print All Tables
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={downloadMultiCardSheetPDF}
            disabled={generatingPdf || tables.length === 0}
            className="text-xs gap-1.5"
          >
            <FileText size={14} /> {generatingPdf ? "Generating PDF..." : "Download PDF Sheet (4-up)"}
          </Button>

          <Button
            size="sm"
            onClick={downloadAllCardsBatch}
            disabled={downloadingBatch || tables.length === 0}
            className="text-xs gap-1.5 bg-[#7B4E35] hover:bg-[#643E29] text-white"
          >
            <Download size={14} /> {downloadingBatch ? "Downloading..." : "Download All PNGs"}
          </Button>
        </div>
      </div>

      {/* Hostname & Paper Stock Controls */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 bg-card rounded-2xl border border-border p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Globe className="text-[#7B4E35] dark:text-amber-400" size={17} />
            <h3 className="text-sm font-semibold text-foreground">
              Configured Public HTTPS Hostname
            </h3>
            {urlSavedNotice && (
              <span className="flex items-center text-xs text-emerald-600 gap-1 ml-auto font-medium">
                <Check size={14} /> Saved
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Guests on mobile data require your stable public HTTPS domain (e.g.{" "}
            <code>https://menu.yourcafe.com</code>). This address is encoded directly into each table QR.
          </p>
          <div className="flex gap-2">
            <Input
              type="url"
              placeholder="https://menu.yourcafe.com"
              value={publicBaseUrl}
              onChange={(e) => handleBaseUrlChange(e.target.value)}
              className="font-mono text-xs h-9"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleBaseUrlChange(window.location.origin)}
              title="Reset to current browser origin"
              className="h-9 text-xs"
            >
              Reset to Origin
            </Button>
          </div>
          <div className="pt-2 border-t border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-foreground">
                Google Maps Order &amp; Pickup Link
              </p>
              <p className="text-[11px] font-mono text-muted-foreground truncate">
                {getPickupUrl()}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  navigator.clipboard
                    ?.writeText(getPickupUrl())
                    .then(() => {
                      setPickupCopied(true);
                      window.setTimeout(() => setPickupCopied(false), 1800);
                    })
                    .catch(() => {});
                }}
              >
                {pickupCopied ? <Check size={13} className="mr-1 text-emerald-600" /> : null}
                {pickupCopied ? "Copied" : "Copy Pickup Link"}
              </Button>
              <a
                href={getPickupUrl()}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#7B4E35] dark:text-amber-400 hover:underline"
              >
                <ExternalLink size={12} /> Open
              </a>
            </div>
          </div>
        </div>

        {/* Café Card Finish Selector */}
        <div className="bg-card rounded-2xl border border-border p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Layers className="text-[#7B4E35] dark:text-amber-400" size={17} />
            <h3 className="text-sm font-semibold text-foreground">Card Roast &amp; Paper</h3>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Choose the printed café card stock finish:
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleThemeChange("latte")}
              className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-colors ${
                theme === "latte"
                  ? "border-[#7B4E35] ring-2 ring-[#7B4E35]/25 bg-[#FBF7F0] text-[#241914]"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-[#F2E9DB] border border-[#7B4E35]/40 shrink-0" />
              <div className="text-xs font-semibold">Warm Crema</div>
            </button>

            <button
              type="button"
              onClick={() => handleThemeChange("espresso")}
              className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-colors ${
                theme === "espresso"
                  ? "border-[#D8A46F] ring-2 ring-[#D8A46F]/30 bg-[#221914] text-[#F7EFE5]"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-[#221914] border border-[#D8A46F]/60 shrink-0" />
              <div className="text-xs font-semibold">Dark Roast</div>
            </button>
          </div>
        </div>
      </div>

      {/* Add & Manage Tables */}
      <div className="bg-card rounded-2xl border border-border p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Coffee size={15} className="text-[#7B4E35] dark:text-amber-400" />
              Manage Specific Tables
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Each table receives its own dedicated URL (<code>?table=&lt;number&gt;</code>) and table stamp.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              addTable();
            }}
            className="flex items-center gap-2"
          >
            <Input
              value={newTable}
              onChange={(e) => setNewTable(e.target.value)}
              placeholder="e.g. 6, A1, Patio 2"
              className="h-9 w-44 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newTable.trim()}
              className="h-9 text-xs gap-1.5 bg-[#7B4E35] hover:bg-[#643E29] text-white shrink-0"
            >
              <Plus size={14} /> Add Table
            </Button>
          </form>
        </div>

        {tables.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {tables.map((t) => (
              <span
                key={t.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-muted border border-border text-xs font-medium text-foreground"
              >
                <span>Table {t.number}</span>
                <button
                  type="button"
                  onClick={() => removeTable(t.id)}
                  aria-label={`Remove Table ${t.number}`}
                  className="text-muted-foreground hover:text-rose-600 transition-colors"
                >
                  <Trash2 size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Table-Specific QR Cards Grid */}
      {tables.length === 0 ? (
        <div className="bg-card rounded-2xl border border-dashed border-border p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-foreground">No tables added yet</p>
          <p className="text-xs text-muted-foreground">
            Enter a table number above (for example 1, 2, 3) to generate its café table QR card.
          </p>
        </div>
      ) : (
        <div ref={cardsGridRef} className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {tables.map((table) => {
            const tableUrl = getMenuUrl(table.number);
            return (
              <div
                key={table.id}
                className="qr-table-card bg-card rounded-2xl border border-border p-5 flex flex-col items-center gap-4"
              >
                <CafeTableQRCard
                  tableNumber={table.number}
                  url={tableUrl}
                  restaurantName={restaurantName}
                  tagline={tagline}
                  theme={theme}
                />

                <div className="w-full space-y-2.5 pt-2 border-t border-border/70">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="font-mono truncate" title={tableUrl}>
                      {tableUrl}
                    </span>
                    <a
                      href={tableUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#7B4E35] dark:text-amber-400 font-semibold hover:underline shrink-0"
                    >
                      <ExternalLink size={12} /> Test
                    </a>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => downloadCardPNG(table.number)}
                      className="flex-1 h-8 text-xs gap-1.5 bg-[#7B4E35] hover:bg-[#643E29] text-white"
                    >
                      <Download size={13} /> Card PNG
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadRawQR(table.number)}
                      className="h-8 text-xs"
                    >
                      QR Only
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => removeTable(table.id)}
                      aria-label={`Delete Table ${table.number} QR`}
                      className="h-8 px-2.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 size={13} />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ========================================================= */}
      {/* HIDDEN IN BROWSER, ACTIVE ONLY ON NATIVE PRINT (Ctrl+P)    */}
      {/* ========================================================= */}
      <div
        id="printable-cafe-qr-sheet"
        className="hidden print:block print:w-full print:bg-white"
      >
        <style
          dangerouslySetInnerHTML={{
            __html: `
            @media print {
              body * {
                visibility: hidden !important;
              }
              #printable-cafe-qr-sheet, #printable-cafe-qr-sheet * {
                visibility: visible !important;
              }
              #printable-cafe-qr-sheet {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                display: block !important;
                background: white !important;
                margin: 0 !important;
                padding: 12mm 8mm !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              .print-grid {
                display: grid !important;
                grid-template-columns: repeat(2, 1fr) !important;
                gap: 12mm !important;
              }
              .print-card-wrapper {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
                position: relative !important;
                padding: 4mm !important;
                border: 1px dashed #CBB89E !important;
                border-radius: 12px !important;
                display: flex !important;
                justify-content: center !important;
                align-items: center !important;
              }
              @page {
                size: A4 portrait;
                margin: 8mm;
              }
            }
          `,
          }}
        />

        <div className="text-center pb-4 mb-4 border-b border-gray-300">
          <h1 className="text-base font-bold font-serif text-[#241914]">
            {restaurantName} — Table QR Cards Sheet
          </h1>
          <p className="text-[10px] text-gray-500">
            Cut along the dotted guidelines. Each card links guests directly to its assigned table.
          </p>
        </div>

        <div className="print-grid">
          {tables.map((table) => (
            <div key={table.id} className="print-card-wrapper">
              <div className="absolute top-1 left-2 flex items-center gap-1 text-[8px] text-gray-400">
                <Scissors size={10} /> Cut along line
              </div>
              <CafeTableQRCard
                tableNumber={table.number}
                url={getMenuUrl(table.number)}
                restaurantName={restaurantName}
                tagline={tagline}
                theme={theme}
                size="compact"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
