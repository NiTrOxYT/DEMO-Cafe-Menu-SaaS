import { BillPreviewResponse } from "@/lib/api";

function resolveLogoSrc(logoUrl?: string | null) {
  if (!logoUrl) return "/kusum-kunja-cafe-logo.webp";
  if (logoUrl.startsWith("/objects/")) return `/api/storage${logoUrl}`;
  return logoUrl;
}

/**
 * Renders the 80mm / 58mm Customer Bill Preview directly from the canonical
 * ESC/POS monospace layout (`data.previewText`) so on-screen preview wrapping,
 * columns, separators, and alignment match the physical printer output 1:1.
 */
export function ThermalBillReceipt({ data }: { data: BillPreviewResponse }) {
  const logoSrc = resolveLogoSrc(data.cafe.logoUrl);
  const cols = data.printerLayout?.columns || 48;
  const paperMm = data.printerLayout?.paperWidthMm || 80;
  const printableMm = data.printerLayout?.printableWidthMm || 72;
  const fontLabel = data.printerLayout?.font || "A";

  return (
    <div className="bg-[#FAF9F6] border border-stone-200 rounded-md px-3 py-4 text-stone-900 mx-auto shadow-sm select-text overflow-x-auto">
      <div className="print-hide mb-2 flex items-center justify-center gap-1.5 text-[10px] font-mono text-stone-500">
        <span>{paperMm}mm roll</span>
        <span>•</span>
        <span>{printableMm}mm usable</span>
        <span>•</span>
        <span>{cols} cols (Font {fontLabel})</span>
      </div>

      {logoSrc && (
        <div className="print-logo-wrap flex justify-center mb-1.5">
          <img
            src={logoSrc}
            alt={data.cafe.name}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
            className="h-12 w-12 object-contain grayscale contrast-125"
          />
        </div>
      )}

      <pre
        style={{ width: `${cols}ch`, boxSizing: "content-box" }}
        className="mx-auto font-mono text-[11px] sm:text-[12px] leading-[1.35] whitespace-pre text-stone-900 tabular-nums"
      >
        {data.previewText.replace(/^[\r\n]+|[\r\n\s]+$/g, "")}
      </pre>
    </div>
  );
}
