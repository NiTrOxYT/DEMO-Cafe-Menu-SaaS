import multer from "multer";
import type { Request } from "express";

export const uploadCsvMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
}).single("file");

export function extractCsvText(req: Request): string {
  if (req.file?.buffer) return req.file.buffer.toString("utf8");
  if (typeof req.body?.csv === "string") return req.body.csv;
  return "";
}

export interface CsvParsedRow {
  lineNumber: number;
  data: Record<string, string>;
}

export function normalizeCsvKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

// RFC-4180 CSV parser handling BOM, CRLF, quoted commas/newlines, "" escapes, and # guide rows
export function parseCsvRows(rawInput: string): CsvParsedRow[] {
  const text = rawInput.replace(/^\uFEFF/, "");
  const records: { lineNumber: number; cells: string[] }[] = [];

  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let currentLine = 1;
  let recordStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") currentLine++;
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(field.trim());
      if (cells.some((c) => c !== "") && !cells[0].startsWith("#")) {
        records.push({ lineNumber: recordStartLine, cells });
      }
      cells = [];
      field = "";
      currentLine++;
      recordStartLine = currentLine;
    } else {
      field += ch;
    }
  }

  if (field !== "" || cells.length > 0) {
    cells.push(field.trim());
    if (cells.some((c) => c !== "") && !cells[0].startsWith("#")) {
      records.push({ lineNumber: recordStartLine, cells });
    }
  }

  if (records.length === 0) return [];

  const headers = records[0].cells.map(normalizeCsvKey);
  const rows: CsvParsedRow[] = [];

  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.cells.every((c) => c === "")) continue;
    const data: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      data[key] = rec.cells[c] ?? "";
    }
    rows.push({ lineNumber: rec.lineNumber, data });
  }

  return rows;
}

export function parseCsvBoolean(raw: string | undefined, defaultValue: boolean): boolean {
  const val = (raw ?? "").trim().toLowerCase();
  if (!val) return defaultValue;
  if (["true", "yes", "y", "1", "veg", "on", "active"].includes(val)) return true;
  if (["false", "no", "n", "0", "non-veg", "nonveg", "off", "inactive"].includes(val)) return false;
  return defaultValue;
}

// Accepts "Regular:159|Large:199" (also ";" separated) or JSON array [{"label":"Regular","price":159}]
export function parseCsvSizes(raw: string | undefined): { label: string; price: number }[] {
  const text = (raw ?? "").trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed
          .map((e: any) => ({
            label: String(e?.label || "").trim(),
            price: Number(e?.price),
          }))
          .filter((e) => e.label.length > 0 && Number.isFinite(e.price) && e.price >= 0);
      }
    } catch {
      return [];
    }
  }

  return text
    .split(/[|;]/)
    .map((part) => {
      const sepIdx = part.lastIndexOf(":");
      if (sepIdx <= 0) return null;
      const label = part.slice(0, sepIdx).trim();
      const price = Number(part.slice(sepIdx + 1).trim());
      if (!label || !Number.isFinite(price) || price < 0) return null;
      return { label, price };
    })
    .filter((entry): entry is { label: string; price: number } => entry !== null);
}
