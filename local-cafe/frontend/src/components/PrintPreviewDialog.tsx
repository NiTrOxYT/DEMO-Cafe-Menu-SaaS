import { useEffect, useRef, useState } from "react";
import {
  getOrderKotPreview,
  getSessionBillPreview,
  printOrderKot,
  reprintKot,
  generateSessionBill,
  KotPreviewResponse,
  BillPreviewResponse,
  PrinterStatusResponse,
} from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ThermalBillReceipt } from "@/components/ThermalBillReceipt";
import { Printer, Loader2, ChefHat, Receipt, AlertTriangle, CheckCircle2 } from "lucide-react";

export type PrintPreviewTarget =
  | { type: "KOT"; orderId: number; tableNumber: string }
  | { type: "INVOICE"; sessionId: number; tableNumber: string };

interface PrintPreviewDialogProps {
  target: PrintPreviewTarget | null;
  onClose: () => void;
  printerStatus: PrinterStatusResponse | null;
  onPrinted: () => void;
}

async function prepareImageForThermalPrint(src: string): Promise<string> {
  const absUrl = new URL(src, window.location.origin).href;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(absUrl), 1500);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const size = 200;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(absUrl);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);

        const imgData = ctx.getImageData(0, 0, size, size);
        const d = imgData.data;
        let minX = size, minY = size, maxX = -1, maxY = -1;

        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 4;
            const luma = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
            if (luma < 205) {
              // Boost contrast for clean monochrome thermal rendering
              const bw = luma < 155 ? 0 : Math.min(255, Math.round((luma - 155) * 3));
              d[idx] = bw;
              d[idx + 1] = bw;
              d[idx + 2] = bw;
              d[idx + 3] = 255;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            } else {
              d[idx] = 255;
              d[idx + 1] = 255;
              d[idx + 2] = 255;
              d[idx + 3] = 255;
            }
          }
        }
        ctx.putImageData(imgData, 0, 0);

        if (maxX >= minX && maxY >= minY) {
          const pad = 2;
          const sx = Math.max(0, minX - pad);
          const sy = Math.max(0, minY - pad);
          const sw = Math.min(size - sx, maxX - minX + 1 + pad * 2);
          const sh = Math.min(size - sy, maxY - minY + 1 + pad * 2);
          const cropped = document.createElement("canvas");
          cropped.width = sw;
          cropped.height = sh;
          const cctx = cropped.getContext("2d");
          if (cctx) {
            cctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
            resolve(cropped.toDataURL("image/png"));
            return;
          }
        }
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(absUrl);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(absUrl);
    };

    img.src = absUrl;
  });
}

export async function printHtmlElement80mm(
  element: HTMLElement,
  title: string,
  paperWidthMm = 80,
  printableWidthMm = 72,
  columns = 48,
  horizontalOffsetMm = -4.1,
) {
  const clone = element.cloneNode(true) as HTMLElement;
  const imgs = Array.from(clone.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (imgNode) => {
      const rawSrc = imgNode.getAttribute("src");
      if (!rawSrc) return;
      const inlined = await prepareImageForThermalPrint(rawSrc);
      imgNode.setAttribute("src", inlined);
    }),
  );

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
    .map((node) => node.outerHTML)
    .join("\n");

  // Compute monospace font size so `columns` fit completely inside `printableWidthMm` without right clipping
  const fontSizeMm = Math.max(
    1.9,
    Math.min(3.1, Number(((printableWidthMm - 1.5) / (columns * 0.62)).toFixed(2))),
  );

  doc.open();
  doc.write(`<!doctype html><html><head><title>${title}</title>${styles}
    <style>
      @page { size: ${paperWidthMm}mm auto; margin: 0mm !important; }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        width: ${paperWidthMm}mm !important;
        background: #fff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .print-hide { display: none !important; }
      .print-receipt-wrap {
        width: ${printableWidthMm}mm !important;
        margin: 0 auto !important;
        padding: 0 !important;
        ${horizontalOffsetMm !== 0 ? `transform: translateX(${horizontalOffsetMm}mm);` : ""}
        overflow: visible !important;
      }
      .print-receipt-wrap div {
        box-shadow: none !important;
        border: none !important;
        background: #fff !important;
        max-width: none !important;
        padding: 0 !important;
        margin-top: 0 !important;
        margin-bottom: 0 !important;
        overflow: visible !important;
      }
      .print-receipt-wrap .print-logo-wrap {
        display: flex !important;
        justify-content: center !important;
        margin: 0 auto 1.2mm auto !important;
      }
      .print-receipt-wrap .print-logo-wrap img {
        display: block !important;
        height: 11mm !important;
        width: auto !important;
        max-width: 26mm !important;
        object-fit: contain !important;
        filter: none !important;
      }
      .print-receipt-wrap pre {
        margin: 0 auto !important;
        padding: 0 !important;
        border: none !important;
        box-shadow: none !important;
        background: #fff !important;
        width: ${columns}ch !important;
        font-size: ${fontSizeMm}mm !important;
        line-height: 1.24 !important;
        overflow: visible !important;
      }
    </style>
  </head><body><div class="print-receipt-wrap">${clone.outerHTML}</div></body></html>`);
  doc.close();

  const waitImages = async () => {
    const docImgs = Array.from(doc.querySelectorAll("img"));
    await Promise.all(
      docImgs.map(
        (di) =>
          di.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                di.onload = () => res();
                di.onerror = () => res();
              }),
      ),
    );
  };

  await waitImages();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 1500);
  }, 150);
}

export function PrintPreviewDialog({
  target,
  onClose,
  printerStatus,
  onPrinted,
}: PrintPreviewDialogProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kotPreview, setKotPreview] = useState<KotPreviewResponse | null>(null);
  const [billPreview, setBillPreview] = useState<BillPreviewResponse | null>(null);
  const receiptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!target) {
      setKotPreview(null);
      setBillPreview(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setKotPreview(null);
    setBillPreview(null);

    const load = async () => {
      try {
        if (target.type === "KOT") {
          const data = await getOrderKotPreview(target.orderId);
          if (!cancelled) setKotPreview(data);
        } else {
          const data = await getSessionBillPreview(target.sessionId);
          if (!cancelled) setBillPreview(data);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Failed to load print preview");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [target]);

  async function commitAndDispatch(browserPrintAfter = false) {
    if (!target || printing) return;
    setPrinting(true);
    try {
      if (target.type === "KOT") {
        if (!kotPreview) return;
        const res =
          kotPreview.mode === "REPRINT" && kotPreview.kotId
            ? await reprintKot(kotPreview.kotId, target.orderId)
            : await printOrderKot(target.orderId);
        const job = res.printJob;
        if (browserPrintAfter && receiptRef.current) {
          await printHtmlElement80mm(
            receiptRef.current,
            `KOT-${res.kot.kot_number}`,
            kotPreview.printerLayout?.paperWidthMm || 80,
            kotPreview.printerLayout?.printableWidthMm || 72,
            kotPreview.printerLayout?.columns || 48,
            kotPreview.printerLayout?.horizontalOffsetMm ?? -4.1,
          );
        } else {
          toast({
            title:
              job.status === "PRINTED"
                ? `${kotPreview.mode === "REPRINT" ? "Reprinted " : ""}KOT ${res.kot.kot_number} (Order #${kotPreview.orderDisplayNumber ?? target.orderId})`
                : job.status === "FAILED"
                ? `KOT ${res.kot.kot_number} Print Failed`
                : `KOT ${res.kot.kot_number} Queued`,
            description:
              job.status === "PRINTED"
                ? "Sent to 80mm thermal printer."
                : job.error_message || "Printer offline — ticket saved to print queue for retry.",
            variant: job.status === "FAILED" ? "destructive" : "default",
          });
        }
      } else {
        if (!billPreview) return;
        const res = await generateSessionBill(target.sessionId, billPreview.alreadyPrinted);
        const job = res.printJob;
        if (browserPrintAfter && receiptRef.current) {
          await printHtmlElement80mm(
            receiptRef.current,
            `Bill-${res.invoice.invoice_number}`,
            billPreview.printerLayout?.paperWidthMm || 80,
            billPreview.printerLayout?.printableWidthMm || 72,
            billPreview.printerLayout?.columns || 48,
            billPreview.printerLayout?.horizontalOffsetMm ?? -4.1,
          );
          toast({
            title: `Bill ${res.invoice.invoice_number} Ready`,
            description: "Opened 80mm print dialog. Session remains open until payment.",
          });
        } else {
          toast({
            title:
              job?.status === "PRINTED"
                ? `${billPreview.alreadyPrinted ? "Reprinted " : ""}Bill ${res.invoice.invoice_number} (Table ${target.tableNumber})`
                : job?.status === "FAILED"
                ? `Bill ${res.invoice.invoice_number} Print Failed`
                : `Bill ${res.invoice.invoice_number} Queued`,
            description:
              job?.status === "PRINTED"
                ? billPreview.alreadyPrinted
                  ? "Duplicate copy printed. No duplicate invoice created."
                  : "Customer Bill printed. Session remains open until payment."
                : job?.error_message || "Printer offline — bill saved to print queue for retry.",
            variant: job?.status === "FAILED" ? "destructive" : "default",
          });
        }
      }
      onPrinted();
      onClose();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Print failed",
        description: err.message,
      });
    } finally {
      setPrinting(false);
    }
  }

  const isOnline = Boolean(printerStatus?.serviceOnline && printerStatus?.printer?.online);
  const hasPreview = Boolean(kotPreview?.previewText || billPreview);

  const isReprint =
    (target?.type === "KOT" && kotPreview?.mode === "REPRINT") ||
    (target?.type === "INVOICE" && billPreview?.alreadyPrinted);

  const confirmLabel =
    target?.type === "KOT"
      ? kotPreview?.mode === "REPRINT"
        ? "Reprint KOT (USB)"
        : "Print KOT (USB)"
      : billPreview?.alreadyPrinted
      ? "Reprint Bill (USB)"
      : "Print Bill (USB)";

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && !printing && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-serif text-lg flex items-center gap-2">
            {target?.type === "KOT" ? (
              <ChefHat className="h-5 w-5 text-[#8E6314]" />
            ) : (
              <Receipt className="h-5 w-5 text-[#8E6314]" />
            )}
            {target?.type === "KOT"
              ? `KOT Print Preview — Order #${kotPreview?.orderDisplayNumber ?? target.orderId} (Table ${target.tableNumber})`
              : target
              ? `Customer Bill Preview — Table ${target.tableNumber} (Session #${target.sessionId})`
              : "Print Preview"}
          </DialogTitle>
          <DialogDescription className="text-xs flex items-center gap-2 flex-wrap pt-0.5">
            <span>80mm thermal slip preview before printing.</span>
            {isReprint && (
              <span className="px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-800 border border-purple-500/30 text-[10px] font-bold">
                DUPLICATE / REPRINT
              </span>
            )}
            {target?.type === "INVOICE" && billPreview?.mode === "EXISTING" && !billPreview.alreadyPrinted && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 border border-amber-500/30 text-[10px] font-bold">
                EXISTING BILL ({billPreview.existingInvoiceNumber})
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <div
          className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
            isOnline
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-900"
              : "bg-amber-500/10 border-amber-500/30 text-amber-900"
          }`}
        >
          {isOnline ? (
            <>
              <CheckCircle2 size={14} className="text-emerald-700 shrink-0" />
              <span>USB Printer Online ({printerStatus?.printer?.printerName || "Ready"})</span>
            </>
          ) : (
            <>
              <AlertTriangle size={14} className="text-amber-700 shrink-0" />
              <span>
                USB service offline — use <strong>Print 80mm (Browser)</strong> or queue for USB printer retry.
              </span>
            </>
          )}
        </div>

        {loading ? (
          <div className="py-12 flex items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            {error}
          </div>
        ) : target?.type === "INVOICE" && billPreview ? (
          <div className="bg-stone-100/70 border border-border rounded-xl p-3 overflow-x-auto" ref={receiptRef}>
            <ThermalBillReceipt data={billPreview} />
          </div>
        ) : kotPreview ? (
          <div className="bg-[#FAF8F5] border border-border rounded-xl p-3 overflow-x-auto" ref={receiptRef}>
            <div className="print-hide mb-1.5 text-center text-[10px] font-mono text-stone-500">
              {kotPreview.printerLayout?.paperWidthMm || 80}mm roll •{" "}
              {kotPreview.printerLayout?.printableWidthMm || 72}mm usable •{" "}
              {kotPreview.printerLayout?.columns || 48} cols (Font {kotPreview.printerLayout?.font || "A"})
            </div>
            <pre
              style={{ width: `${kotPreview.printerLayout?.columns || 48}ch`, boxSizing: "content-box" }}
              className="bg-white border border-stone-200 rounded-lg px-3.5 py-3 font-mono text-[11px] sm:text-[12px] leading-[1.35] mx-auto whitespace-pre text-stone-900 shadow-xs"
            >
              {kotPreview.previewText.replace(/^[\r\n]+|[\r\n\s]+$/g, "")}
            </pre>
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2 flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={printing}
            onClick={onClose}
            className="text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || Boolean(error) || printing || !hasPreview}
            onClick={() => commitAndDispatch(true)}
            className="text-xs font-semibold border-stone-300"
          >
            <Printer size={13} className="mr-1.5" />
            Print 80mm (Browser)
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={loading || Boolean(error) || printing || !hasPreview}
            onClick={() => commitAndDispatch(false)}
            className="text-xs font-semibold bg-[#8E6314] hover:bg-[#755110] text-white"
          >
            {printing ? (
              <>
                <Loader2 size={13} className="mr-1.5 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <Printer size={13} className="mr-1.5" />
                {confirmLabel}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
