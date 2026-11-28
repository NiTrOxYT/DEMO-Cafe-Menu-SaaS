import fs from "fs";
import path from "path";
import zlib from "zlib";
import { UPLOAD_DIR } from "./storage.js";

export interface EscPosRasterBitmap {
  widthBytes: number;
  height: number;
  rasterBase64: string;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const bitmapCache = new Map<string, { mtimeMs: number; bitmap: EscPosRasterBitmap }>();

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit non-interlaced PNG buffer (Grayscale, RGB, Grayscale+Alpha, RGBA),
 * auto-crops white/cream borders, scales to targetWidthPx (multiple of 8), and packs
 * into MSB-first 1-bit ESC/POS `GS v 0` raster format.
 */
export function decodePngToEscPosRaster(
  pngBuffer: Buffer,
  targetWidthPx = 96,
  lumaThreshold = 200,
): EscPosRasterBitmap | null {
  if (pngBuffer.length < 33 || !pngBuffer.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > pngBuffer.length) break;

    if (type === "IHDR" && length >= 13) {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer[dataStart + 8];
      colorType = pngBuffer[dataStart + 9];
      interlace = pngBuffer[dataStart + 12];
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) {
    return null;
  }

  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0) return null;

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const rowBytes = width * channels;
  if (inflated.length < height * (rowBytes + 1)) return null;

  const rgba = new Uint8Array(rowBytes * height);
  let prevRow = new Uint8Array(rowBytes);

  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (rowBytes + 1)];
    const rawRow = inflated.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const curRow = rgba.subarray(y * rowBytes, (y + 1) * rowBytes);

    for (let x = 0; x < rowBytes; x++) {
      const a = x >= channels ? curRow[x - channels] : 0;
      const b = prevRow[x];
      const c = x >= channels ? prevRow[x - channels] : 0;
      let val = rawRow[x];
      if (filterType === 1) val = (val + a) & 0xff;
      else if (filterType === 2) val = (val + b) & 0xff;
      else if (filterType === 3) val = (val + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (val + paethPredictor(a, b, c)) & 0xff;
      curRow[x] = val;
    }
    prevRow = curRow;
  }

  const isDarkPixel = (x: number, y: number): boolean => {
    const idx = (y * width + x) * channels;
    let luma = 255;
    let alpha = 255;
    if (channels === 1) {
      luma = rgba[idx];
    } else if (channels === 2) {
      luma = rgba[idx];
      alpha = rgba[idx + 1];
    } else if (channels === 3) {
      luma = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    } else {
      luma = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      alpha = rgba[idx + 3];
    }
    return alpha > 128 && luma < lumaThreshold;
  };

  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isDarkPixel(x, y)) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const outW = Math.max(8, Math.round(targetWidthPx / 8) * 8);
  const outH = Math.max(8, Math.round((cropH * outW) / cropW));
  const widthBytes = outW / 8;
  const raster = Buffer.alloc(widthBytes * outH, 0);

  for (let oy = 0; oy < outH; oy++) {
    const sy0 = minY + Math.floor((oy * cropH) / outH);
    const sy1 = Math.max(sy0 + 1, minY + Math.floor(((oy + 1) * cropH) / outH));
    for (let ox = 0; ox < outW; ox++) {
      const sx0 = minX + Math.floor((ox * cropW) / outW);
      const sx1 = Math.max(sx0 + 1, minX + Math.floor(((ox + 1) * cropW) / outW));
      let darkHits = 0;
      let total = 0;
      for (let sy = sy0; sy < Math.min(height, sy1); sy++) {
        for (let sx = sx0; sx < Math.min(width, sx1); sx++) {
          total++;
          if (isDarkPixel(sx, sy)) darkHits++;
        }
      }
      if (total > 0 && darkHits * 2 >= total) {
        raster[oy * widthBytes + (ox >> 3)] |= 0x80 >> (ox & 7);
      }
    }
  }

  return {
    widthBytes,
    height: outH,
    rasterBase64: raster.toString("base64"),
  };
}

let bakedDefaultBitmap: EscPosRasterBitmap | null = {
  widthBytes: 12,
  height: 98,
  rasterBase64:
    "AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAYAAAAAAAAAAAAAAAYAAAAAAAAAAAAAAAMAAAAAAAAAAAAAAAeAAAAAAAAAAAAAAAeAAAAAAAAAAAAAAA+AAAAAAAAAAAAAAB+AAAAAAAAAAAAAAD+AAAAAAAAAAAAAAH8AAAAAAAAAAAAAAf4AAAAAAAAAAAAAA/wAAAAAAAAAAAAAB/gAAAAAAAAAAAAAD+AAAAAAAAAAAAAAH8AAAIAAAAAAAAAAP4AAD4AAAAAAAAAAPwAAf4AAAAAAAAAAPhAA/4AAAAAAAAAAPiAB/wAAAAAAAAAAPGAD3wAAAAAAAAAAHGADvgAAAAAAAAAAHEADfAAAAAAAAAAADmAG+AAAAAAAAAAABmAF4AAAAAAAAAAAA2wAAAAAAAAAAAAP/DD/gAAAAAAAAAD4ABAAeAAAAAAAAAOB/+/+DgAAAAAAAAcf//v/5wMAAAAAAAd/////9x/gAAAAAAP//5///n/wAAAAABH//y///H/4AAAAABh//nP/4fD4AAAAAB4H+Pn+B8B8AAAAAB+AA/wAP4B8AAAAAA/wB/4A/4A8AAAAAA/4D/8D/gA8AAAAAA/8H/8H/gA8AAAAAA/+H/+P/gB8AAAAAAf/P//P/gB4AAAAA8f/P//f/AB4AAAAD/f/f//f/ADwAAAAH/v/f7/v+PnwAAAAD/v/f5/v+/vgAAAAA/n/f7/v8/fAAAAAAf3/e7nv9++AAAAAAP7/cbnv794AAAAAAH5/fbvfz7gAAAAAAD8/f7ffn2AAAAAAAB+fvq/fPgAAAAAAAA/Hv6+8fAAAAAAAAAfx3z95+AAAAAAAAAH8bx7H8AAAAAAAAAB/h5w/gAAAAAAAAAAA85jgAAAAAAAAAAf4GLMD/AAAAAAAB///Bg4P//wAAAAAA///gxg///wAAAAAA///4bh///gAAAAAAf//8fH///AAAAAAAP/w+OHh/+AAAAAAAH//OOOP/+AAAAAAAD//zGZ//4AAAAAAAB///k3//wAAAAAAAAf//k///AAAAAAAAAAAAVAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAccABgAAABxwAAAAgcRwmTjMHBxHG4RggchwkDhOGByHCcRhwdhwuDhOPB2HCeRhwdBwnDhPPB0HCeRh4fhwnzhLXB+HCXRiYdhwj7hL3B3HCTxiYdxwg7hJ3B3HCRxj8c5wobhJnBznCRxkMc8xMZiJnBxzEQxkOcc/Mx+YnBxz8wRkOcOMDgYAABw4wABsPAAAAAAAAAAAAAJgAAAAAAAABAAAAAfAAAAAAAAADAAAAAMAAAAAAAAADgAAAAAAAAAAAAAAzuAAAAAAAAAAAP/w7cP/wAAAAAAAH//4fcP//wAAAAAAAAAAMwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAADAQPDwAAAAAAAAAAMgQMBAAAAAAAAAAAIA4MBAAAAAAAAAAAIA4NBQAAAAAAAAAAMBMMBAAAAAAAAAAAHBMMD4AAAAA",
};

export function setDefaultLogoBitmapForRuntime(bitmap: EscPosRasterBitmap) {
  bakedDefaultBitmap = bitmap;
}

export function getLogoBitmapForUrl(logoUrl?: string | null): EscPosRasterBitmap | null {
  try {
    const candidates: string[] = [];
    if (logoUrl && (logoUrl.startsWith("/uploads/") || logoUrl.startsWith("/objects/"))) {
      const cleanName = path.basename(logoUrl);
      candidates.push(path.join(UPLOAD_DIR, cleanName));
    }
    // Check standard locations in dev/Docker
    candidates.push(
      path.resolve(process.cwd(), "assets", "default-logo.png"),
      path.resolve(process.cwd(), "..", "frontend", "public", "kusum-kunja-cafe-logo.png"),
    );

    for (const filePath of candidates) {
      if (!fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      const cached = bitmapCache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        return cached.bitmap;
      }
      const parsed = decodePngToEscPosRaster(fs.readFileSync(filePath));
      if (parsed) {
        bitmapCache.set(filePath, { mtimeMs: stat.mtimeMs, bitmap: parsed });
        return parsed;
      }
    }
  } catch {
    // Non-fatal fallback to baked default
  }
  return bakedDefaultBitmap;
}
