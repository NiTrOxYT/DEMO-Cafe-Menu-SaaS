import { useEffect, useState } from "react";
import {
  getPrintHistory,
  getSessionPrintSummary,
  reprintKot,
  reprintInvoice,
  retryPrintJob,
  resolveUncertainPrintJob,
  KotRecord,
  InvoiceRecord,
  PrintJobRecord,
  PrintCafeBranding,
} from "@/lib/api";
import { ThermalBillReceipt } from "@/components/ThermalBillReceipt";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Printer,
  RefreshCw,
  RotateCcw,
  Loader2,
  Receipt,
  ChefHat,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from "lucide-react";

interface PrintHistoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId?: number;
  tableNumber?: string;
  onUpdated?: () => void;
}

const JOB_STATUS_BADGE: Record<string, string> = {
  PRINTED: "bg-emerald-500/10 text-emerald-800 border-emerald-500/30",
  PENDING: "bg-amber-500/10 text-amber-800 border-amber-500/30",
  PROCESSING: "bg-blue-500/10 text-blue-800 border-blue-500/30",
  FAILED: "bg-rose-500/10 text-rose-800 border-rose-500/30",
  UNCERTAIN: "bg-orange-500/15 text-orange-900 border-orange-500/40",
};

function formatTime(dateStr: string) {
  return new Date(dateStr).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export function PrintHistoryDialog({
  open,
  onOpenChange,
  sessionId,
  tableNumber,
  onUpdated,
}: PrintHistoryDialogProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [jobs, setJobs] = useState<PrintJobRecord[]>([]);
  const [cafeBranding, setCafeBranding] = useState<PrintCafeBranding | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [previewJob, setPreviewJob] = useState<PrintJobRecord | null>(null);

  async function loadData() {
    if (!open) return;
    setLoading(true);
    try {
      if (sessionId) {
        const data = await getSessionPrintSummary(sessionId);
        setKots(data.kots);
        setInvoices(data.invoices);
        setJobs(data.jobs);
        if (data.cafe) setCafeBranding(data.cafe);
      } else {
        const data = await getPrintHistory();
        setKots([]);
        setInvoices([]);
        setJobs(data.jobs);
        if (data.cafe) setCafeBranding(data.cafe);
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to load print history",
        description: err.message,
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      setPreviewJob(null);
      loadData();
    }
  }, [open, sessionId]);

  async function handleReprintKot(kot: KotRecord) {
    const key = `kot-${kot.id}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      const res = await reprintKot(kot.id);
      toast({
        title:
          res.printJob.status === "PRINTED"
            ? `Reprinted ${kot.kot_number} (DUPLICATE / REPRINT)`
            : `Reprint queued for ${kot.kot_number}`,
        description:
          res.printJob.status === "PRINTED"
            ? "Sent to 80mm thermal printer."
            : res.printJob.error_message || `Job #${res.printJob.id} is ${res.printJob.status}`,
        variant: res.printJob.status === "FAILED" ? "destructive" : "default",
      });
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      toast({ variant: "destructive", title: "KOT reprint failed", description: err.message });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleReprintInvoice(inv: InvoiceRecord) {
    const key = `inv-${inv.id}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      const res = await reprintInvoice(inv.id);
      toast({
        title:
          res.printJob.status === "PRINTED"
            ? `Reprinted ${inv.invoice_number}`
            : `Bill reprint queued (${inv.invoice_number})`,
        description:
          res.printJob.status === "PRINTED"
            ? "No duplicate invoice created."
            : res.printJob.error_message || `Job #${res.printJob.id} is ${res.printJob.status}`,
        variant: res.printJob.status === "FAILED" ? "destructive" : "default",
      });
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Bill reprint failed", description: err.message });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRetryJob(job: PrintJobRecord) {
    const key = `job-${job.id}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      const res = await retryPrintJob(job.id);
      toast({
        title:
          res.printJob.status === "PRINTED"
            ? `Print Job #${job.id} Printed`
            : `Retry ${res.printJob.status}`,
        description:
          res.printJob.status === "PRINTED"
            ? "Recovered print job sent to USB printer."
            : res.printJob.error_message || "Printer still offline; job remains queued.",
        variant: res.printJob.status === "FAILED" ? "destructive" : "default",
      });
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      toast({ variant: "destructive", title: "Retry failed", description: err.message });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="font-serif text-lg flex items-center gap-2">
                <Printer className="h-5 w-5 text-[#8E6314]" />
                {sessionId
                  ? `Print History — Table ${tableNumber || ""} (Session #${sessionId})`
                  : "All Print Jobs & Queue History"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Reprint KOTs/Invoices, inspect 80mm thermal slips, or retry failed print jobs.
              </DialogDescription>
            </div>
            <Button size="sm" variant="outline" onClick={loadData} disabled={loading} className="text-xs">
              <RefreshCw size={13} className={`mr-1.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </DialogHeader>

        {loading && jobs.length === 0 && kots.length === 0 ? (
          <div className="py-12 flex items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="space-y-5">
            {sessionId && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* KOT Records */}
                <div className="border border-border rounded-xl p-3.5 space-y-2.5 bg-card">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <ChefHat size={13} /> Kitchen Order Tickets ({kots.length})
                  </h4>
                  {kots.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">No KOTs printed yet for this session.</p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {kots.map((kot) => {
                        const items = Array.isArray(kot.items_snapshot)
                          ? kot.items_snapshot
                          : kot.items_snapshot?.items || [];
                        return (
                          <div
                            key={kot.id}
                            className="rounded-lg border border-border p-2.5 text-xs flex items-start justify-between gap-2 bg-background"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-foreground">{kot.kot_number}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                    JOB_STATUS_BADGE[kot.status] || JOB_STATUS_BADGE.PENDING
                                  }`}
                                >
                                  {kot.status}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {items.map((it: any) => `${it.quantity}x ${it.itemName}`).join(", ")}
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                {formatTime(kot.created_at)} • Reprints: {kot.reprint_count}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyKey !== null}
                              onClick={() => handleReprintKot(kot)}
                              className="h-7 px-2.5 text-[11px] shrink-0"
                            >
                              {busyKey === `kot-${kot.id}` ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <>
                                  <RotateCcw size={11} className="mr-1" /> Reprint KOT
                                </>
                              )}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Invoice Records */}
                <div className="border border-border rounded-xl p-3.5 space-y-2.5 bg-card">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Receipt size={13} /> Customer Bills ({invoices.length})
                  </h4>
                  {invoices.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">No bill generated yet for this session.</p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {invoices.map((inv) => (
                        <div
                          key={inv.id}
                          className={`rounded-lg border p-2.5 text-xs flex items-start justify-between gap-2 bg-background ${
                            inv.is_superseded ? "opacity-60 border-dashed" : "border-border"
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-bold text-foreground">{inv.invoice_number}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  inv.payment_status === "paid"
                                    ? "bg-emerald-500/10 text-emerald-800 border-emerald-500/30"
                                    : "bg-amber-500/10 text-amber-800 border-amber-500/30"
                                }`}
                              >
                                {inv.payment_status.toUpperCase()}
                              </span>
                              {inv.is_superseded && (
                                <span className="text-[10px] text-muted-foreground">(Superseded)</span>
                              )}
                            </div>
                            <p className="text-[11px] font-semibold text-foreground">
                              Total: ₹{Number(inv.grand_total).toFixed(2)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {formatTime(inv.created_at)} • Reprints: {inv.reprint_count}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey !== null}
                            onClick={() => handleReprintInvoice(inv)}
                            className="h-7 px-2.5 text-[11px] shrink-0"
                          >
                            {busyKey === `inv-${inv.id}` ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <>
                                <RotateCcw size={11} className="mr-1" /> Reprint Bill
                              </>
                            )}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Print Jobs Log */}
            <div className="border border-border rounded-xl p-3.5 space-y-2.5 bg-card">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Print Jobs Queue & Audit Log ({jobs.length})
              </h4>
              {jobs.length === 0 ? (
                <p className="text-xs text-muted-foreground italic py-4 text-center">No print jobs recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {jobs.map((job) => (
                    <div
                      key={job.id}
                      className="rounded-lg border border-border p-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-background"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold">Job #{job.id}</span>
                          <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200 text-[10px] font-bold">
                            {job.print_type}
                          </span>
                          {(job.kot_number || job.invoice_number) && (
                            <span className="font-mono text-[11px] font-semibold text-[#8E6314]">
                              {job.kot_number || job.invoice_number}
                            </span>
                          )}
                          {job.is_reprint && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-800 border border-purple-500/30 text-[10px] font-bold">
                              REPRINT
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              JOB_STATUS_BADGE[job.status] || JOB_STATUS_BADGE.PENDING
                            }`}
                          >
                            {job.status === "PRINTED" && <CheckCircle2 size={10} />}
                            {job.status === "FAILED" && <AlertTriangle size={10} />}
                            {(job.status === "PENDING" || job.status === "PROCESSING") && <Clock size={10} />}
                            {job.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Table {job.table_number || "-"} • Created {formatTime(job.created_at)}
                          {job.printed_at ? ` • Printed ${formatTime(job.printed_at)}` : ""}
                          {job.printer_name ? ` • ${job.printer_name}` : ""}
                        </p>
                        {job.uncertain_reason && (
                          <p className="text-[11px] text-orange-800 font-medium">
                            Verify physical print: {job.uncertain_reason}
                          </p>
                        )}
                        {job.error_message && job.status !== "UNCERTAIN" && (
                          <p className="text-[11px] text-rose-700 font-medium">
                            Error: {job.error_message} (Retries: {job.retry_count})
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {job.preview_text && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setPreviewJob(previewJob?.id === job.id ? null : job)}
                            className="h-7 px-2 text-[11px]"
                          >
                            <Eye size={12} className="mr-1" />
                            {previewJob?.id === job.id ? "Hide" : "80mm Slip"}
                          </Button>
                        )}
                        {job.status === "UNCERTAIN" && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyKey !== null}
                              onClick={async () => {
                                setBusyKey(`resolve-${job.id}`);
                                try {
                                  await resolveUncertainPrintJob(job.id, "MARK_PRINTED");
                                  await loadData();
                                  onUpdated?.();
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="h-7 px-2 text-[11px] border-emerald-500/40 text-emerald-800 hover:bg-emerald-50"
                            >
                              Confirm Printed
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyKey !== null}
                              onClick={async () => {
                                setBusyKey(`resolve-${job.id}`);
                                try {
                                  await resolveUncertainPrintJob(job.id, "REPRINT");
                                  await loadData();
                                  onUpdated?.();
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="h-7 px-2 text-[11px] border-orange-500/50 text-orange-900 hover:bg-orange-50"
                            >
                              Manual Reprint
                            </Button>
                          </>
                        )}
                        {(job.status === "FAILED" || job.status === "PENDING") && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey !== null}
                            onClick={() => handleRetryJob(job)}
                            className="h-7 px-2.5 text-[11px] border-amber-400 text-amber-900 hover:bg-amber-50"
                          >
                            {busyKey === `job-${job.id}` ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <>
                                <RefreshCw size={11} className="mr-1" /> Retry Print
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {previewJob && (
              <div className="border border-border rounded-xl p-4 bg-[#FAF8F5] space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-foreground">
                    80mm Thermal Slip Preview — Job #{previewJob.id} ({previewJob.kot_number || previewJob.invoice_number})
                  </span>
                  <button
                    onClick={() => setPreviewJob(null)}
                    className="text-muted-foreground hover:text-foreground text-xs"
                  >
                    Close Preview
                  </button>
                </div>
                {previewJob.print_type === "INVOICE" && previewJob.invoice_items && cafeBranding ? (
                  <ThermalBillReceipt
                    data={{
                      mode: "EXISTING",
                      alreadyPrinted: previewJob.is_reprint,
                      existingInvoiceId: previewJob.invoice_id,
                      existingInvoiceNumber: previewJob.invoice_number || null,
                      sessionId: previewJob.session_id || 0,
                      tableNumber: previewJob.table_number || "-",
                      createdAt: previewJob.invoice_created_at || previewJob.created_at,
                      cafe: cafeBranding,
                      items: previewJob.invoice_items,
                      subtotal: Number(previewJob.invoice_subtotal || 0),
                      discountAmount: Number(previewJob.invoice_discount || 0),
                      promoCodes: previewJob.invoice_discount_breakdown?.promoCodes || [],
                      taxAmount: Number(previewJob.invoice_tax || 0),
                      grandTotal: Number(previewJob.invoice_total || 0),
                      paymentStatus: previewJob.invoice_payment_status === "paid" ? "paid" : "unpaid",
                      paymentMethod: previewJob.invoice_payment_method || null,
                      previewText: previewJob.preview_text || "",
                    }}
                  />
                ) : (
                  <pre className="bg-white border border-border rounded-lg p-3 font-mono text-[11px] leading-snug overflow-x-auto whitespace-pre text-stone-900 max-w-[340px] mx-auto shadow-2xs">
                    {previewJob.preview_text}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
