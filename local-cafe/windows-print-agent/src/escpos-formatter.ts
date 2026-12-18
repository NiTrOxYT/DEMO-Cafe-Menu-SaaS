import type { CharacterEncoding } from "./config.js";

export interface FormatOptions {
  paperWidth?: 80 | 58;
  printableWidthMm?: number;
  columns: number;
  font?: "A" | "B";
  leftMarginDots?: number;
  printableWidthDots?: number;
  horizontalOffsetMm?: number;
  marginLeft: number;
  characterEncoding: CharacterEncoding;
  cutEnabled: boolean;
}

export interface KitchenTicketPayload {
  type?: "KITCHEN_TICKET";
  cafeName?: string;
  kotNumber?: string;
  orderNumber?: number | string;
  orderNumbers?: Array<number | string>;
  tableNumber?: string;
  orderType?: string;
  createdAt?: string | Date;
  items: Array<{
    itemName: string;
    quantity: number;
    variations?: unknown;
    specialInstructions?: string | null;
  }>;
  orderNotes?: Array<{ orderId?: number | string; note: string }>;
  customerNotes?: string | null;
  isReprint?: boolean;
}

export interface CustomerBillPayload {
  type?: "CUSTOMER_BILL";
  cafeName?: string;
  cafeTagline?: string | null;
  cafeAddress?: string | null;
  cafePhone?: string | null;
  gstin?: string | null;
  logoBitmap?: { widthBytes: number; height: number; rasterBase64: string } | null;
  invoiceNumber: string;
  tableNumber: string;
  sessionId?: number | string;
  createdAt?: string | Date;
  items: Array<{
    itemName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountAmount?: number;
  promoCodes?: string[];
  taxAmount?: number;
  taxBreakdown?: Array<{ label: string; amount: number }>;
  grandTotal: number;
  paymentStatus?: "paid" | "unpaid" | string;
  paymentMethod?: string | null;
  isReprint?: boolean;
}

export interface TestReceiptPayload {
  type?: "TEST";
  cafeName?: string;
  printerName?: string | null;
  agentLabel?: string | null;
  paperWidth?: number;
  columns?: number;
  createdAt?: string | Date;
}

export interface CalibrationPayload {
  type?: "CALIBRATION";
  cafeName?: string;
  printerName?: string | null;
  profile?: Partial<FormatOptions>;
}

const ESC = 0x1b;
const GS = 0x1d;

export function sanitizeText(input: string, encoding: CharacterEncoding): string {
  const normalized = String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u20B9/g, "Rs.")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[•·]/g, "-")
    .replace(/\u00A0/g, " ");

  if (encoding === "utf8") {
    return normalized;
  }
  return normalized.replace(/[^\x20-\x7E]/g, " ");
}

export function formatCurrency(amount: number): string {
  return `Rs.${Number(amount || 0).toFixed(2)}`;
}

function formatNum(amount: number): string {
  return Number(amount || 0).toFixed(2);
}

export function formatTimestamp(value?: string | Date): string {
  const d = value ? new Date(value) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return sanitizeText(
    safe.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    }),
    "ascii",
  );
}

function wrapLines(text: string, width: number, encoding: CharacterEncoding): string[] {
  const cleaned = sanitizeText(text, encoding).replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const effectiveW = Math.max(6, width);
  const words = cleaned.split(" ");
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    if (w.length > effectiveW) {
      if (line) {
        out.push(line);
        line = "";
      }
      for (let i = 0; i < w.length; i += effectiveW) {
        out.push(w.slice(i, i + effectiveW));
      }
      continue;
    }
    const candidate = line ? `${line} ${w}` : w;
    if (candidate.length <= effectiveW) {
      line = candidate;
    } else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

function padRight(text: string, width: number, encoding: CharacterEncoding): string {
  const clean = sanitizeText(text, encoding).replace(/\s+/g, " ").trim();
  if (clean.length >= width) return clean.slice(0, width);
  return clean + " ".repeat(width - clean.length);
}

function padLeft(text: string, width: number, encoding: CharacterEncoding): string {
  const clean = sanitizeText(text, encoding).replace(/\s+/g, " ").trim();
  if (clean.length >= width) return clean.slice(0, width);
  return " ".repeat(width - clean.length) + clean;
}

class EscPosBuilder {
  private readonly chunks: Buffer[] = [];
  private readonly preview: string[] = [];
  public readonly usableWidth: number;
  private readonly marginPrefix: string;
  private readonly encoding: CharacterEncoding;
  private readonly fontMode: "A" | "B";
  private widthScale = 1;

  constructor(private readonly opts: FormatOptions) {
    const defaultCols = opts.paperWidth === 58 ? 32 : 48;
    const cols = Math.min(64, Math.max(24, Number(opts.columns) || defaultCols));
    const marginLeft = Math.min(8, Math.max(0, Number(opts.marginLeft) || 0));
    this.usableWidth = Math.max(20, cols - marginLeft);
    this.marginPrefix = marginLeft > 0 ? " ".repeat(marginLeft) : "";
    this.encoding = opts.characterEncoding;
    this.fontMode = opts.font === "B" ? "B" : "A";

    // Omit GS L / GS W: some POS80 printers print unconsumed parameter bytes and break ESC a 1 centering
    this.chunks.push(Buffer.from([ESC, 0x40]));
    this.chunks.push(Buffer.from([ESC, 0x74, 0x00]));
    this.chunks.push(Buffer.from([ESC, 0x4d, this.fontMode === "B" ? 0x01 : 0x00]));
  }

  private encode(str: string): Buffer {
    return Buffer.from(str, this.encoding === "utf8" ? "utf8" : "ascii");
  }

  font(mode: "A" | "B"): this {
    this.chunks.push(Buffer.from([ESC, 0x4d, mode === "B" ? 0x01 : 0x00]));
    return this;
  }

  align(mode: "left" | "center" | "right"): this {
    const code = mode === "center" ? 1 : mode === "right" ? 2 : 0;
    this.chunks.push(Buffer.from([ESC, 0x61, code]));
    return this;
  }

  bold(on: boolean): this {
    this.chunks.push(Buffer.from([ESC, 0x45, on ? 1 : 0]));
    return this;
  }

  size(mode: "normal" | "tall" | "wide" | "large"): this {
    const n = mode === "tall" ? 0x01 : mode === "wide" ? 0x10 : mode === "large" ? 0x11 : 0x00;
    this.widthScale = mode === "wide" || mode === "large" ? 2 : 1;
    this.chunks.push(Buffer.from([GS, 0x21, n]));
    return this;
  }

  line(text = "", previewAlign: "left" | "center" | "right" = "left"): this {
    const maxChars = Math.max(8, Math.floor(this.usableWidth / this.widthScale));
    const clean = sanitizeText(text, this.encoding).slice(0, maxChars);
    const hwLine = previewAlign === "left" && this.marginPrefix ? `${this.marginPrefix}${clean}` : clean;

    this.chunks.push(this.encode(hwLine + "\n"));

    const trimmed = clean.trim();
    if (previewAlign === "center" && trimmed.length * this.widthScale < this.usableWidth) {
      const pad = Math.max(0, Math.floor((this.usableWidth - trimmed.length) / 2));
      this.preview.push(`${this.marginPrefix}${" ".repeat(pad)}${trimmed}`);
    } else if (previewAlign === "right" && trimmed.length < this.usableWidth) {
      const pad = Math.max(0, this.usableWidth - trimmed.length);
      this.preview.push(`${this.marginPrefix}${" ".repeat(pad)}${trimmed}`);
    } else {
      this.preview.push(`${this.marginPrefix}${clean}`);
    }
    return this;
  }

  rawLine(text: string): this {
    const clean = sanitizeText(text, this.encoding);
    this.chunks.push(this.encode(clean + "\n"));
    this.preview.push(clean);
    return this;
  }

  centeredLines(text: string): this {
    const maxChars = Math.max(8, Math.floor(this.usableWidth / this.widthScale));
    for (const part of wrapLines(text, maxChars, this.encoding)) {
      this.line(part, "center");
    }
    return this;
  }

  colsLine(left: string, right: string): this {
    const l = sanitizeText(left, this.encoding).replace(/\s+/g, " ").trim();
    const r = sanitizeText(right, this.encoding).replace(/\s+/g, " ").trim();
    if (l.length + r.length + 1 > this.usableWidth) {
      const maxL = Math.max(4, this.usableWidth - r.length - 1);
      return this.line(`${l.slice(0, maxL)} ${r}`);
    }
    const spaces = Math.max(1, this.usableWidth - l.length - r.length);
    return this.line(`${l}${" ".repeat(spaces)}${r}`);
  }

  hr(char = "-"): this {
    return this.line(char.repeat(this.usableWidth));
  }

  feedAndCut(feedLines = 4): this {
    this.chunks.push(Buffer.from([ESC, 0x64, Math.max(3, feedLines)]));
    this.preview.push("");
    if (this.opts.cutEnabled) {
      this.chunks.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
    }
    return this;
  }

  rasterBitmap(bitmap: { widthBytes: number; height: number; rasterBase64: string } | null | undefined): this {
    if (!bitmap || !bitmap.rasterBase64 || !bitmap.widthBytes || !bitmap.height) return this;
    const raw = Buffer.from(bitmap.rasterBase64, "base64");
    if (raw.length !== bitmap.widthBytes * bitmap.height) return this;
    this.align("center");
    const padRows = 24;
    const paddedHeight = bitmap.height + padRows;
    const padBytes = Buffer.alloc(bitmap.widthBytes * padRows, 0);
    this.chunks.push(
      Buffer.from([
        GS,
        0x76,
        0x30,
        0x00,
        bitmap.widthBytes & 0xff,
        (bitmap.widthBytes >> 8) & 0xff,
        paddedHeight & 0xff,
        (paddedHeight >> 8) & 0xff,
      ]),
      raw,
      padBytes,
      Buffer.from([0x0a]),
    );
    return this;
  }

  build(): { bytes: Buffer; previewText: string } {
    return {
      bytes: Buffer.concat(this.chunks),
      previewText: this.preview.join("\n"),
    };
  }
}

function normalizeVariations(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === "string") return raw.trim() ? [raw.trim()] : [];
  if (Array.isArray(raw)) {
    return raw
      .map((v) => (typeof v === "string" ? v : v?.name || v?.label || JSON.stringify(v)))
      .filter(Boolean);
  }
  if (typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .filter(Boolean);
  }
  return [];
}

export function formatKitchenTicket(
  payload: KitchenTicketPayload,
  opts: FormatOptions,
): { bytes: Buffer; previewText: string } {
  const b = new EscPosBuilder(opts);
  const w = b.usableWidth;
  const enc = opts.characterEncoding;
  const cafeName = payload.cafeName || "Local Cafe";
  const orderList = payload.orderNumbers?.length
    ? payload.orderNumbers.map((id) => `#${id}`).join(", ")
    : payload.orderNumber !== undefined
      ? `#${payload.orderNumber}`
      : "-";

  b.align("center").bold(true).centeredLines(cafeName).bold(false);
  if (payload.isReprint) {
    b.bold(true).centeredLines("DUPLICATE / REPRINT").bold(false);
  }
  b.bold(true).centeredLines("KITCHEN ORDER TICKET").bold(false);
  b.align("left").hr("=");

  b.bold(true)
    .colsLine(payload.kotNumber ? `KOT: ${payload.kotNumber}` : "KOT", `TABLE: ${payload.tableNumber || "-"}`)
    .bold(false);
  b.colsLine(`Order: ${orderList}`, "");
  b.line(`Time: ${formatTimestamp(payload.createdAt)}`);
  b.hr("-");

  b.bold(true).colsLine("ITEM", "QTY").bold(false);
  b.hr("-");

  for (const item of payload.items || []) {
    const qtyStr = `x${item.quantity}`;
    const nameWidth = Math.max(10, w - qtyStr.length - 1);
    const wrapped = wrapLines(item.itemName, nameWidth, enc);

    b.bold(true).colsLine(wrapped[0] || "Item", qtyStr).bold(false);
    for (const extra of wrapped.slice(1)) {
      b.bold(true).line(extra).bold(false);
    }

    for (const v of normalizeVariations(item.variations)) {
      for (const vl of wrapLines(`+ ${v}`, Math.max(10, w - 2), enc)) {
        b.line(`  ${vl}`);
      }
    }

    if (item.specialInstructions && item.specialInstructions.trim()) {
      for (const sl of wrapLines(`* Instr: ${item.specialInstructions}`, Math.max(10, w - 2), enc)) {
        b.bold(true).line(`  ${sl}`).bold(false);
      }
    }
  }

  const notes: string[] = [];
  if (payload.customerNotes?.trim()) notes.push(payload.customerNotes.trim());
  for (const n of payload.orderNotes || []) {
    if (n?.note?.trim()) notes.push(n.orderId ? `#${n.orderId}: ${n.note.trim()}` : n.note.trim());
  }

  if (notes.length > 0) {
    b.hr("-");
    b.bold(true).line("REMARKS / NOTES:").bold(false);
    for (const note of notes) {
      for (const nl of wrapLines(note, Math.max(10, w - 2), enc)) {
        b.bold(true).line(`  ${nl}`).bold(false);
      }
    }
  }

  b.hr("=");
  if (payload.isReprint) {
    b.align("center").bold(true).centeredLines("*** DUPLICATE / REPRINT ***").bold(false);
  }
  b.align("center").centeredLines(`Prepare Fresh - ${cafeName}`);
  b.feedAndCut(4);
  return b.build();
}

export function formatCustomerBill(
  payload: CustomerBillPayload,
  opts: FormatOptions,
): { bytes: Buffer; previewText: string } {
  const b = new EscPosBuilder(opts);
  const w = b.usableWidth;
  const enc = opts.characterEncoding;
  const cafeName = payload.cafeName || "Local Cafe";

  if (payload.logoBitmap) {
    b.rasterBitmap(payload.logoBitmap);
  }

  b.align("center").bold(true).centeredLines(cafeName.toUpperCase()).bold(false);

  if (payload.cafeTagline) b.centeredLines(payload.cafeTagline.toUpperCase());
  if (payload.cafeAddress) {
    for (const rawLine of String(payload.cafeAddress).split(/\r?\n/)) {
      if (rawLine.trim()) b.centeredLines(rawLine);
    }
  }
  if (payload.cafePhone) b.centeredLines(payload.cafePhone);
  if (payload.gstin) b.centeredLines(`GSTIN: ${payload.gstin}`);

  if (payload.isReprint) {
    b.bold(true).centeredLines("DUPLICATE / REPRINT").bold(false);
  }

  b.align("left").hr("=");
  const tableTag = `[Table ${sanitizeText(payload.tableNumber, enc)}]`;
  const sideDash = Math.max(2, Math.floor((w - tableTag.length) / 2));
  const rightDash = Math.max(2, w - tableTag.length - sideDash);
  b.line(`${"-".repeat(sideDash)}${tableTag}${"-".repeat(rightDash)}`);

  const dt = new Date(payload.createdAt || Date.now());
  const dateOnly = sanitizeText(
    dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }),
    enc,
  );
  const timeOnly = sanitizeText(
    dt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }),
    enc,
  );
  b.colsLine(payload.invoiceNumber ? `Bill (${payload.invoiceNumber})` : "Customer Bill", dateOnly);
  if (payload.sessionId !== undefined) {
    b.colsLine(`Session #${payload.sessionId}`, timeOnly);
  } else {
    b.colsLine("Time", timeOnly);
  }
  b.hr("-");

  if (w >= 38) {
    const qtyW = 3;
    const rateW = 7;
    const amtW = 8;
    const itemW = Math.max(10, w - (1 + qtyW + 1 + rateW + 1 + amtW));
    b.bold(true)
      .line(
        `${padRight("ITEM", itemW, enc)} ${padLeft("QTY", qtyW, enc)} ${padLeft("RATE", rateW, enc)} ${padLeft(
          "AMT",
          amtW,
          enc,
        )}`,
      )
      .bold(false);
    b.hr("-");

    for (const item of payload.items || []) {
      const nameLines = wrapLines(item.itemName, itemW, enc);
      const qStr = padLeft(String(item.quantity), qtyW, enc);
      const rStr = padLeft(formatNum(item.unitPrice), rateW, enc);
      const aStr = padLeft(formatNum(item.lineTotal), amtW, enc);
      b.line(`${padRight(nameLines[0] || "Item", itemW, enc)} ${qStr} ${rStr} ${aStr}`);
      for (const extra of nameLines.slice(1)) {
        b.line(extra);
      }
    }
  } else {
    for (const item of payload.items || []) {
      const amt = formatCurrency(item.lineTotal);
      const wrapped = wrapLines(`${item.quantity}x ${item.itemName}`, Math.max(10, w - amt.length - 1), enc);
      b.colsLine(wrapped[0] || "Item", amt);
      for (const extra of wrapped.slice(1)) {
        b.line(`  ${extra}`);
      }
      if (item.quantity > 1) {
        b.line(`  @ ${formatCurrency(item.unitPrice)}`);
      }
    }
  }

  b.hr("-");
  b.colsLine("Subtotal", formatCurrency(payload.subtotal));

  if ((payload.discountAmount || 0) > 0) {
    const label = payload.promoCodes?.length ? `Discount (${payload.promoCodes.join(", ")})` : "Discount";
    b.colsLine(label, `-${formatCurrency(payload.discountAmount || 0)}`);
  }

  if (payload.taxBreakdown?.length) {
    for (const tax of payload.taxBreakdown) {
      b.colsLine(tax.label, formatCurrency(tax.amount));
    }
  } else {
    b.colsLine("Tax", formatCurrency(payload.taxAmount || 0));
  }

  b.bold(true).colsLine("GRAND TOTAL", formatCurrency(payload.grandTotal)).bold(false);
  b.hr("-");

  b.colsLine(payload.paymentMethod ? `Payment (${payload.paymentMethod})` : "Payment Method", formatCurrency(payload.grandTotal));
  b.colsLine("Payment Status", String(payload.paymentStatus || "UNPAID").toUpperCase());
  b.hr("-");

  if (payload.isReprint) {
    b.align("center").bold(true).centeredLines("*** DUPLICATE / REPRINT ***").bold(false);
  }
  b.align("center").centeredLines("Thanks for being with us!");
  b.centeredLines(`The ${cafeName} Family`);
  b.feedAndCut(4);
  return b.build();
}

export function formatTestReceipt(
  payload: TestReceiptPayload,
  opts: FormatOptions,
): { bytes: Buffer; previewText: string } {
  const b = new EscPosBuilder(opts);
  const enc = opts.characterEncoding;

  b.align("center").bold(true).size("tall").centeredLines(payload.cafeName || "Local Cafe").size("normal");
  b.centeredLines("PRINTER SELF-TEST RECEIPT").bold(false);
  b.align("left").hr("=");
  b.colsLine("Date", formatTimestamp(payload.createdAt));
  b.colsLine("Printer", payload.printerName || "Windows Default");
  b.colsLine("Agent", payload.agentLabel || "Windows Background Agent");
  b.colsLine("Profile", `${opts.paperWidth || 80}mm / Font ${opts.font || "A"} / ${b.usableWidth} cols`);
  b.colsLine("Encoding", enc.toUpperCase());
  b.hr("-");
  b.bold(true).line("BOLD + CURRENCY CHECK:").bold(false);
  b.colsLine("2x Masala Chai", formatCurrency(120));
  b.colsLine("1x Veg Club Sandwich", formatCurrency(185));
  b.hr("-");
  b.bold(true).size("tall").colsLine("Sample Total", formatCurrency(305)).size("normal").bold(false);
  b.hr("=");
  b.align("center").centeredLines("Alignment & paper cut check OK");
  b.feedAndCut(4);
  return b.build();
}

function makeWidthRuleLine(targetCols: number): string {
  const tag = `|${targetCols}`;
  const digits = "1234567890".repeat(Math.ceil(targetCols / 10));
  return digits.slice(0, Math.max(0, targetCols - tag.length)) + tag;
}

export function formatCalibrationReceipt(
  payload: CalibrationPayload,
  opts: FormatOptions,
): { bytes: Buffer; previewText: string } {
  const mergedOpts: FormatOptions = {
    ...opts,
    ...(payload.profile || {}),
  };
  const b = new EscPosBuilder(mergedOpts);
  const w = b.usableWidth;
  const fontMode = mergedOpts.font === "B" ? "B" : "A";
  const leftDots = mergedOpts.leftMarginDots ?? 0;
  const printableMm = mergedOpts.printableWidthMm || 72;
  const areaDots =
    (mergedOpts.printableWidthDots ?? 0) > 0
      ? Number(mergedOpts.printableWidthDots)
      : Math.min(640, Math.round(printableMm * 8));

  b.align("center").bold(true).size("tall").centeredLines("PRINTER CALIBRATION TEST").size("normal").bold(false);
  b.align("left").hr("=");
  b.colsLine("Cafe", payload.cafeName || "Local Cafe");
  b.colsLine("Printer", payload.printerName || "Windows Default");
  b.colsLine("Paper / Printable", `${mergedOpts.paperWidth || 80}mm / ${printableMm}mm`);
  b.colsLine("Font / Usable Cols", `Font ${fontMode} / ${w} cols`);
  b.colsLine("GS L / GS W (dots)", `${leftDots} / ${areaDots}`);
  b.colsLine("GDI Offset (mm)", `${mergedOpts.horizontalOffsetMm ?? 0} mm`);
  b.hr("-");

  b.bold(true).line("1. BOUNDARY & MARGIN MARKERS:").bold(false);
  b.rawLine(`|<${"-".repeat(Math.max(4, w - 4))}>|`);
  b.rawLine(`[L]${" ".repeat(Math.max(4, w - 6))}[R]`);

  b.bold(true).line("2. CHARACTER RULER (UP TO 48):").bold(false);
  b.rawLine("         1         2         3         4        ");
  b.rawLine("123456789012345678901234567890123456789012345678");

  b.bold(true).line("3. COLUMN WIDTH VERIFICATION:").bold(false);
  b.rawLine(makeWidthRuleLine(40));
  b.rawLine(makeWidthRuleLine(42));
  b.rawLine(makeWidthRuleLine(48));
  b.font("B").rawLine("FONT B (48): " + makeWidthRuleLine(35)).font(fontMode);

  b.hr("-");
  b.bold(true).line("4. HARDWARE ALIGNMENT CHECK:").bold(false);
  b.align("left").line("<-- LEFT ALIGNED (START EDGE)", "left");
  b.align("center").line("=== CENTER ALIGNED ===", "center");
  b.align("right").line("RIGHT ALIGNED (END EDGE) -->", "right");
  b.align("left");

  b.hr("=");
  b.align("center").centeredLines("Pick highest unclipped col count:");
  b.centeredLines("40, 42, or 48 in Printer Settings.");
  b.feedAndCut(4);
  return b.build();
}
