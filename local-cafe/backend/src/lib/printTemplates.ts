/**
 * Canonical 80mm / 58mm ESC/POS Thermal Receipt & Calibration Formatter
 * Single source of layout truth for both backend preview generation and physical ESC/POS bytes.
 */
import { type EscPosRasterBitmap, getLogoBitmapForUrl } from "./logoBitmap.js";

export interface PrinterLayoutProfile {
  paperWidthMm: 80 | 58;
  printableWidthMm: number;
  columns: number;
  font: "A" | "B";
  leftMarginDots: number;
  printableWidthDots: number;
  horizontalOffsetMm: number;
  marginLeftChars: number;
  cutEnabled: boolean;
}

export const DEFAULT_PRINTER_PROFILE: PrinterLayoutProfile = {
  paperWidthMm: 80,
  printableWidthMm: 72,
  columns: 48,
  font: "A",
  leftMarginDots: 0,
  printableWidthDots: 0,
  horizontalOffsetMm: -4.1,
  marginLeftChars: 0,
  cutEnabled: true,
};

export function normalizePrinterProfile(raw?: Partial<PrinterLayoutProfile> | Record<string, any> | null): PrinterLayoutProfile {
  const src: Record<string, any> = (raw as Record<string, any>) || {};
  const paperWidthMm: 80 | 58 = Number(src.paperWidthMm ?? src.printer_paper_width_mm) === 58 ? 58 : 80;
  const fallbackPrintableMm = paperWidthMm === 58 ? 48 : 72;
  const fallbackCols = paperWidthMm === 58 ? 32 : 48;

  const printableWidthMm = Math.min(80, Math.max(40, Number(src.printableWidthMm ?? src.printer_printable_width_mm) || fallbackPrintableMm));
  const columns = Math.min(64, Math.max(24, Number(src.columns ?? src.printer_columns) || fallbackCols));
  const rawFont = String(src.font ?? src.printer_font ?? "A").toUpperCase();
  const font: "A" | "B" = rawFont === "B" ? "B" : "A";
  const leftMarginDots = Math.min(240, Math.max(0, Math.round(Number(src.leftMarginDots ?? src.printer_left_margin_dots ?? 0))));
  const printableWidthDots = Math.min(640, Math.max(0, Math.round(Number(src.printableWidthDots ?? src.printer_printable_width_dots ?? 0))));
  const rawOffsetMm = src.horizontalOffsetMm ?? src.printer_horizontal_offset_mm;
  const horizontalOffsetMm =
    rawOffsetMm !== undefined && rawOffsetMm !== null && !Number.isNaN(Number(rawOffsetMm))
      ? Math.min(15, Math.max(-15, Math.round(Number(rawOffsetMm) * 10) / 10))
      : -4.1;
  const marginLeftChars = Math.min(8, Math.max(0, Math.round(Number(src.marginLeftChars ?? 0))));
  const cutEnabled = (src.cutEnabled ?? src.printer_cut_enabled) !== false;

  return {
    paperWidthMm,
    printableWidthMm,
    columns,
    font,
    leftMarginDots,
    printableWidthDots,
    horizontalOffsetMm,
    marginLeftChars,
    cutEnabled,
  };
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export interface KotItemInput {
  itemName: string;
  quantity: number;
  orderId: number;
  variations?: string[] | Record<string, any> | string | null;
  specialInstructions?: string | null;
}

export interface KotTemplateInput {
  cafeName?: string;
  kotNumber: string;
  tableNumber: string;
  orderNumbers: number[];
  createdAt: Date | string;
  items: KotItemInput[];
  orderNotes?: Array<{ orderId: number; note: string }>;
  isReprint?: boolean;
  profile?: Partial<PrinterLayoutProfile> | null;
}

export interface InvoiceItemInput {
  itemName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoiceTemplateInput {
  cafeName?: string;
  cafeTagline?: string | null;
  cafeAddress?: string | null;
  cafePhone?: string | null;
  gstin?: string | null;
  logoUrl?: string | null;
  logoBitmap?: EscPosRasterBitmap | null;
  invoiceNumber: string;
  tableNumber: string;
  sessionId: number;
  createdAt: Date | string;
  items: InvoiceItemInput[];
  subtotal: number;
  discountAmount: number;
  promoCodes?: string[];
  taxAmount: number;
  taxBreakdown?: Array<{ label: string; amount: number }>;
  grandTotal: number;
  paymentStatus: "paid" | "unpaid";
  paymentMethod?: string | null;
  isReprint?: boolean;
  profile?: Partial<PrinterLayoutProfile> | null;
}

function toAsciiLine(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/₹/g, "Rs.")
    .replace(/[•·]/g, "-")
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, " ");
}

export function sanitizeEscPosText(value: unknown): string {
  return toAsciiLine(value).replace(/\s+/g, " ").trim();
}

export function formatReceiptDateTime(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  return sanitizeEscPosText(
    d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    })
  );
}

function wrapText(text: string, width: number, indent = ""): string[] {
  const clean = sanitizeEscPosText(text);
  if (!clean) return [];
  const effectiveWidth = Math.max(6, width - indent.length);
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > effectiveWidth) {
      if (current) {
        lines.push(indent + current);
        current = "";
      }
      for (let i = 0; i < word.length; i += effectiveWidth) {
        lines.push(indent + word.slice(i, i + effectiveWidth));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= effectiveWidth) {
      current = candidate;
    } else {
      lines.push(indent + current);
      current = word;
    }
  }
  if (current) lines.push(indent + current);
  return lines;
}

function padRight(text: string, width: number): string {
  const clean = sanitizeEscPosText(text);
  if (clean.length >= width) return clean.slice(0, width);
  return clean + " ".repeat(width - clean.length);
}

function padLeft(text: string, width: number): string {
  const clean = sanitizeEscPosText(text);
  if (clean.length >= width) return clean.slice(0, width);
  return " ".repeat(width - clean.length) + clean;
}

function padColumns(left: string, right: string, width: number): string {
  const l = sanitizeEscPosText(left);
  const r = sanitizeEscPosText(right);
  const spaces = Math.max(1, width - l.length - r.length);
  if (l.length + r.length + 1 > width) {
    const maxL = Math.max(4, width - r.length - 1);
    return `${l.slice(0, maxL)} ${r}`.slice(0, width);
  }
  return `${l}${" ".repeat(spaces)}${r}`;
}

function formatAmount(n: number): string {
  return `Rs.${Number(n || 0).toFixed(2)}`;
}

function formatNum(n: number): string {
  return Number(n || 0).toFixed(2);
}

function formatVariations(variations: KotItemInput["variations"]): string[] {
  if (!variations) return [];
  if (Array.isArray(variations)) {
    return variations.map((v) =>
      typeof v === "string" ? v : v?.name ? `${v.name}${v.value ? `: ${v.value}` : ""}` : JSON.stringify(v)
    );
  }
  if (typeof variations === "object") {
    return Object.entries(variations).map(([k, v]) => `${k}: ${v}`);
  }
  return [String(variations)];
}

export class EscPosBuilder {
  private chunks: Buffer[] = [];
  private previewLines: string[] = [];
  public readonly profile: PrinterLayoutProfile;
  public readonly usableWidth: number;
  private widthScale = 1;
  private marginPrefix: string;

  constructor(profile?: Partial<PrinterLayoutProfile> | null) {
    this.profile = normalizePrinterProfile(profile);
    this.usableWidth = Math.max(20, this.profile.columns - this.profile.marginLeftChars);
    this.marginPrefix = this.profile.marginLeftChars > 0 ? " ".repeat(this.profile.marginLeftChars) : "";
    this.init();
  }

  private init(): this {
    const { font } = this.profile;
    // Omit GS L / GS W: some POS80 printers leave parameter bytes (e.g. $°) unconsumed and break ESC a 1 centering
    this.chunks.push(Buffer.from([ESC, 0x40])); // ESC @ Reset
    this.chunks.push(Buffer.from([ESC, 0x74, 0x00])); // ESC t 0 PC437
    this.chunks.push(Buffer.from([ESC, 0x4d, font === "B" ? 0x01 : 0x00])); // ESC M Font A/B
    return this;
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

  size(scale: "normal" | "tall" | "wide" | "large"): this {
    const n = scale === "large" ? 0x11 : scale === "tall" ? 0x01 : scale === "wide" ? 0x10 : 0x00;
    this.widthScale = scale === "large" || scale === "wide" ? 2 : 1;
    this.chunks.push(Buffer.from([GS, 0x21, n]));
    return this;
  }

  line(text = "", alignForPreview: "left" | "center" | "right" = "left"): this {
    const maxChars = Math.max(8, Math.floor(this.usableWidth / this.widthScale));
    const clean = toAsciiLine(text).slice(0, maxChars);
    const hwLine = alignForPreview === "left" && this.marginPrefix ? `${this.marginPrefix}${clean}` : clean;
    this.chunks.push(Buffer.from(hwLine, "ascii"), Buffer.from([LF]));

    const visualLen = clean.trim().length * this.widthScale;
    const trimmed = clean.trim();
    if (alignForPreview === "center" && visualLen < this.usableWidth) {
      const pad = Math.floor((this.usableWidth - clean.trim().length) / 2);
      this.previewLines.push(this.marginPrefix + " ".repeat(Math.max(0, pad)) + trimmed);
    } else if (alignForPreview === "right" && clean.trim().length < this.usableWidth) {
      const pad = Math.max(0, this.usableWidth - clean.trim().length);
      this.previewLines.push(this.marginPrefix + " ".repeat(pad) + trimmed);
    } else {
      this.previewLines.push(this.marginPrefix + clean);
    }
    return this;
  }

  rawLine(text: string): this {
    const clean = toAsciiLine(text);
    this.chunks.push(Buffer.from(clean, "ascii"), Buffer.from([LF]));
    this.previewLines.push(clean);
    return this;
  }

  centeredLines(text: string): this {
    const maxChars = Math.max(8, Math.floor(this.usableWidth / this.widthScale));
    for (const part of wrapText(text, maxChars)) {
      this.line(part, "center");
    }
    return this;
  }

  hr(char = "-"): this {
    return this.line(char.repeat(this.usableWidth));
  }

  feedAndCut(lines = 4): this {
    this.chunks.push(Buffer.from([ESC, 0x64, Math.max(3, lines)])); // Feed BEFORE cut
    this.previewLines.push("");
    if (this.profile.cutEnabled) {
      this.chunks.push(Buffer.from([GS, 0x56, 66, 0x00])); // Partial cut with feed
    }
    return this;
  }

  rasterBitmap(bitmap: EscPosRasterBitmap | null | undefined): this {
    if (!bitmap || !bitmap.rasterBase64 || !bitmap.widthBytes || !bitmap.height) return this;
    const raw = Buffer.from(bitmap.rasterBase64, "base64");
    const expected = bitmap.widthBytes * bitmap.height;
    if (raw.length !== expected) return this;
    this.align("center");
    // Pad 24 blank white dots (3mm) inside the raster image itself so POS80 never swallows the post-logo gap
    const padRows = 24;
    const paddedHeight = bitmap.height + padRows;
    const padBytes = Buffer.alloc(bitmap.widthBytes * padRows, 0);
    // GS v 0 m xL xH yL yH [data]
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
      Buffer.from([LF]),
    );
    return this;
  }

  build(): { escposBase64: string; previewText: string; profile: PrinterLayoutProfile } {
    return {
      escposBase64: Buffer.concat(this.chunks).toString("base64"),
      previewText: this.previewLines.join("\n"),
      profile: this.profile,
    };
  }
}

/**
 * Renders a Kitchen Order Ticket (KOT) for 80mm/58mm thermal printer.
 * Explicitly excludes prices. Long item names wrap cleanly; quantities stay right-aligned.
 */
export function renderKotTicket(input: KotTemplateInput): { escposBase64: string; previewText: string; profile: PrinterLayoutProfile } {
  const b = new EscPosBuilder(input.profile);
  const w = b.usableWidth;
  const cafeName = sanitizeEscPosText(input.cafeName || "Kusum Kunja Cafe") || "Kusum Kunja Cafe";

  b.align("center").bold(true).centeredLines(cafeName).bold(false);

  if (input.isReprint) {
    b.bold(true).centeredLines("DUPLICATE / REPRINT").bold(false);
  }

  b.bold(true).centeredLines("KITCHEN ORDER TICKET").bold(false);
  b.align("left").hr("=");

  b.bold(true)
    .line(padColumns(`KOT: ${input.kotNumber}`, `TABLE: ${input.tableNumber}`, w))
    .bold(false);
  b.line(padColumns(`Order: ${input.orderNumbers.map((id) => `#${id}`).join(", ")}`, "", w));
  b.line(`Time: ${formatReceiptDateTime(input.createdAt)}`.slice(0, w));
  b.hr("-");

  b.bold(true).line(padColumns("ITEM", "QTY", w)).bold(false);
  b.hr("-");

  for (const item of input.items) {
    const qtyStr = `x${item.quantity}`;
    const nameWidth = Math.max(10, w - qtyStr.length - 1);
    const itemLines = wrapText(item.itemName, nameWidth);
    if (itemLines.length === 0) {
      b.bold(true).line(padColumns("Item", qtyStr, w)).bold(false);
    } else {
      b.bold(true).line(padColumns(itemLines[0], qtyStr, w)).bold(false);
      for (const extraLine of itemLines.slice(1)) {
        b.bold(true).line(extraLine).bold(false);
      }
    }

    const vars = formatVariations(item.variations);
    for (const v of vars) {
      for (const vLine of wrapText(`+ ${v}`, w, "  ")) {
        b.line(vLine);
      }
    }

    if (item.specialInstructions) {
      for (const instrLine of wrapText(`* Instr: ${item.specialInstructions}`, w, "  ")) {
        b.bold(true).line(instrLine).bold(false);
      }
    }
  }

  if (input.orderNotes && input.orderNotes.length > 0) {
    b.hr("-");
    b.bold(true).line("REMARKS / NOTES:").bold(false);
    for (const entry of input.orderNotes) {
      const prefix = input.orderNumbers.length > 1 ? `#${entry.orderId}: ` : "";
      for (const nLine of wrapText(`${prefix}${entry.note}`, w, "  ")) {
        b.bold(true).line(nLine).bold(false);
      }
    }
  }

  b.hr("=");
  if (input.isReprint) {
    b.align("center").bold(true).centeredLines("*** DUPLICATE / REPRINT ***").bold(false);
  }
  b.align("center").centeredLines(`Prepare Fresh - ${cafeName}`);
  b.feedAndCut(4);

  return b.build();
}

/**
 * Renders a Customer Bill / Invoice with aligned Item, Qty, Rate & Amount columns.
 */
export function renderCustomerInvoice(input: InvoiceTemplateInput): { escposBase64: string; previewText: string; profile: PrinterLayoutProfile } {
  const b = new EscPosBuilder(input.profile);
  const w = b.usableWidth;
  const cafeName = sanitizeEscPosText(input.cafeName || "Kusum Kunja Cafe") || "Kusum Kunja Cafe";

  const logoBitmap = input.logoBitmap ?? getLogoBitmapForUrl(input.logoUrl);
  if (logoBitmap) {
    b.rasterBitmap(logoBitmap);
  }

  b.align("center").bold(true).centeredLines(cafeName.toUpperCase()).bold(false);
  if (input.cafeTagline) {
    b.centeredLines(sanitizeEscPosText(input.cafeTagline).toUpperCase());
  }

  if (input.cafeAddress) {
    for (const rawLine of String(input.cafeAddress).split(/\r?\n/)) {
      if (rawLine.trim()) b.centeredLines(rawLine);
    }
  }
  if (input.cafePhone) {
    b.centeredLines(sanitizeEscPosText(input.cafePhone));
  }
  if (input.gstin) {
    b.centeredLines(`GSTIN: ${sanitizeEscPosText(input.gstin)}`);
  }

  if (input.isReprint) {
    b.bold(true).centeredLines("DUPLICATE / REPRINT").bold(false);
  }

  b.align("left").hr("=");
  const tableTag = `[Table ${sanitizeEscPosText(input.tableNumber)}]`;
  const sideDash = Math.max(2, Math.floor((w - tableTag.length) / 2));
  const rightDash = Math.max(2, w - tableTag.length - sideDash);
  b.line(`${"-".repeat(sideDash)}${tableTag}${"-".repeat(rightDash)}`);

  const dt = input.createdAt instanceof Date ? input.createdAt : new Date(input.createdAt);
  const dateOnly = sanitizeEscPosText(
    dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })
  );
  const timeOnly = sanitizeEscPosText(
    dt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })
  );
  const billLabel = input.invoiceNumber && input.invoiceNumber !== "NEW BILL"
    ? `Bill (${input.invoiceNumber})`
    : "Customer Bill";
  b.line(padColumns(billLabel, dateOnly, w));
  b.line(padColumns(`Session #${input.sessionId}`, timeOnly, w));
  b.hr("-");

  if (w >= 38) {
    const qtyW = 3;
    const rateW = 7;
    const amtW = 8;
    const itemW = Math.max(10, w - (1 + qtyW + 1 + rateW + 1 + amtW));
    b.bold(true)
      .line(`${padRight("ITEM", itemW)} ${padLeft("QTY", qtyW)} ${padLeft("RATE", rateW)} ${padLeft("AMT", amtW)}`)
      .bold(false);
    b.hr("-");

    for (const item of input.items) {
      const nameLines = wrapText(item.itemName, itemW);
      const qStr = padLeft(String(item.quantity), qtyW);
      const rStr = padLeft(formatNum(item.unitPrice), rateW);
      const aStr = padLeft(formatNum(item.lineTotal), amtW);
      b.line(`${padRight(nameLines[0] || "Item", itemW)} ${qStr} ${rStr} ${aStr}`);
      for (const extra of nameLines.slice(1)) {
        b.line(extra);
      }
    }
  } else {
    for (const item of input.items) {
      const amt = formatAmount(item.lineTotal);
      const lines = wrapText(`${item.quantity}x ${item.itemName}`, Math.max(10, w - amt.length - 1));
      b.line(padColumns(lines[0] || "Item", amt, w));
      for (const extra of lines.slice(1)) {
        b.line(`  ${extra}`);
      }
      if (item.quantity > 1) {
        b.line(`  @ ${formatAmount(item.unitPrice)}`);
      }
    }
  }

  b.hr("-");
  b.line(padColumns("Subtotal", formatAmount(input.subtotal), w));

  if (input.discountAmount > 0) {
    const promoLabel = input.promoCodes?.length ? `Discount (${input.promoCodes.join(", ")})` : "Discount";
    b.line(padColumns(promoLabel, `-${formatAmount(input.discountAmount)}`, w));
  }

  if (input.taxBreakdown && input.taxBreakdown.length > 0) {
    for (const taxRow of input.taxBreakdown) {
      b.line(padColumns(taxRow.label, formatAmount(taxRow.amount), w));
    }
  } else {
    b.line(padColumns("Tax", formatAmount(input.taxAmount), w));
  }

  b.bold(true)
    .line(padColumns("GRAND TOTAL", formatAmount(input.grandTotal), w))
    .bold(false);
  b.hr("-");

  b.line(padColumns(input.paymentMethod ? `Payment (${input.paymentMethod})` : "Payment Method", formatAmount(input.grandTotal), w));
  b.line(padColumns("Payment Status", input.paymentStatus.toUpperCase(), w));
  b.hr("-");

  if (input.isReprint) {
    b.align("center").bold(true).centeredLines("*** DUPLICATE / REPRINT ***").bold(false);
  }

  b.align("center").centeredLines("Thanks for being with us!");
  b.centeredLines(`The ${cafeName} Family`);
  b.feedAndCut(4);

  return b.build();
}

export function renderTestReceipt(input: {
  cafeName?: string;
  printerName?: string | null;
  agentLabel?: string | null;
  createdAt?: Date | string;
  profile?: Partial<PrinterLayoutProfile> | null;
}): { escposBase64: string; previewText: string; profile: PrinterLayoutProfile } {
  const b = new EscPosBuilder(input.profile);
  const w = b.usableWidth;
  const dt = formatReceiptDateTime(input.createdAt || new Date());
  const cafeName = input.cafeName || "Kusum Kunja Cafe";

  b.align("center").bold(true).size("tall").centeredLines(cafeName).size("normal").bold(false);
  b.centeredLines("PRINTER SELF-TEST RECEIPT");
  b.align("left").hr("=");
  b.line(padColumns("Printed", dt, w));
  b.line(padColumns("Printer", input.printerName || "Windows Default", w));
  b.line(padColumns("Agent", input.agentLabel || "Windows Background Agent", w));
  b.line(padColumns("Profile", `${b.profile.paperWidthMm}mm / Font ${b.profile.font} / ${w} cols`, w));
  b.hr("-");
  b.bold(true).line("Formatting & Currency Check:").bold(false);
  b.line(padColumns("2x Espresso", formatAmount(240), w));
  b.line(padColumns("1x Club Sandwich", formatAmount(185), w));
  b.hr("-");
  b.bold(true).size("tall").line(padColumns("Sample Total", formatAmount(425), w)).size("normal").bold(false);
  b.hr("=");
  b.align("center").centeredLines("Thermal cutter & alignment OK!");
  b.feedAndCut(4);

  return b.build();
}

function makeWidthRuleLine(targetCols: number): string {
  const tag = `|${targetCols}`;
  const digits = "1234567890".repeat(Math.ceil(targetCols / 10));
  return digits.slice(0, Math.max(0, targetCols - tag.length)) + tag;
}

/**
 * Generates an 80mm/58mm Hardware Calibration & Boundary Diagnostic Sheet
 * printing boundary markers, margin markers, rulers, 40/42/48-col tests, and alignment checks.
 */
export function renderCalibrationReceipt(input: {
  cafeName?: string;
  printerName?: string | null;
  profile?: Partial<PrinterLayoutProfile> | null;
}): { escposBase64: string; previewText: string; profile: PrinterLayoutProfile } {
  const b = new EscPosBuilder(input.profile);
  const w = b.usableWidth;
  const p = b.profile;
  const areaDots = p.printableWidthDots > 0 ? p.printableWidthDots : Math.round(p.printableWidthMm * 8);

  b.align("center").bold(true).size("tall").centeredLines("PRINTER CALIBRATION TEST").size("normal").bold(false);
  b.align("left").hr("=");
  b.line(padColumns("Cafe", input.cafeName || "Local Cafe", w));
  b.line(padColumns("Printer", input.printerName || "Windows Default", w));
  b.line(padColumns("Paper / Printable", `${p.paperWidthMm}mm / ${p.printableWidthMm}mm`, w));
  b.line(padColumns("Font / Usable Cols", `Font ${p.font} / ${w} cols`, w));
  b.line(padColumns("GS L / GS W (dots)", `${p.leftMarginDots} / ${areaDots}`, w));
  b.line(padColumns("GDI Offset (mm)", `${p.horizontalOffsetMm} mm`, w));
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

  b.font("B").rawLine("FONT B (48): " + makeWidthRuleLine(35)).font(p.font);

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
