import { useEffect, useRef, useState } from "react";
import { printHtmlElement80mm } from "@/components/PrintPreviewDialog";
import {
  getPrinterStatus,
  getPrintHistory,
  getPrintAgents,
  createPrintAgent,
  deletePrintAgent,
  updatePrinterSettings,
  triggerTestPrint,
  triggerCalibrationPrint,
  retryPrintJob,
  resolveUncertainPrintJob,
  reprintKot,
  reprintInvoice,
  type PrinterStatusResponse,
  type PrintAgentRecord,
  type PrintJobRecord,
  type PrinterLayoutProfile,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Printer,
  RefreshCw,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Clock,
  KeyRound,
  Copy,
  Trash2,
  Eye,
  RotateCcw,
  Loader2,
  Plus,
} from "lucide-react";

function formatDateTime(value?: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

const STATUS_BADGE: Record<string, string> = {
  PRINTED: "bg-emerald-500/10 text-emerald-800 border-emerald-500/30",
  PENDING: "bg-amber-500/10 text-amber-800 border-amber-500/30",
  PROCESSING: "bg-blue-500/10 text-blue-800 border-blue-500/30",
  FAILED: "bg-rose-500/10 text-rose-800 border-rose-500/30",
  UNCERTAIN: "bg-orange-500/15 text-orange-900 border-orange-500/40",
};

export function PrinterManagementPanel() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<PrinterStatusResponse | null>(null);
  const [agents, setAgents] = useState<PrintAgentRecord[]>([]);
  const [jobs, setJobs] = useState<PrintJobRecord[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [newAgentLabel, setNewAgentLabel] = useState("Counter Windows PC");
  const [generatedConfig, setGeneratedConfig] = useState<Record<string, any> | null>(null);
  const [previewJob, setPreviewJob] = useState<PrintJobRecord | null>(null);
  const previewPreRef = useRef<HTMLDivElement | null>(null);
  const [layoutForm, setLayoutForm] = useState<PrinterLayoutProfile>({
    paperWidthMm: 80,
    printableWidthMm: 72,
    columns: 48,
    font: "A",
    leftMarginDots: 0,
    printableWidthDots: 0,
    horizontalOffsetMm: -4.1,
    marginLeftChars: 0,
    cutEnabled: true,
  });
  const [layoutDirty, setLayoutDirty] = useState(false);

  async function refreshAll(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [statusData, agentsData, historyData] = await Promise.all([
        getPrinterStatus(),
        getPrintAgents(),
        getPrintHistory(),
      ]);
      setStatus(statusData);
      if (statusData.settings?.layout && !layoutDirty) {
        setLayoutForm(statusData.settings.layout);
      }
      setAgents(agentsData.agents);
      setJobs(historyData.jobs);
    } catch (err: any) {
      if (!silent) {
        toast({
          variant: "destructive",
          title: "Failed to load printer state",
          description: err?.message || "Could not reach backend.",
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
    const timer = setInterval(() => {
      refreshAll(true);
    }, 6000);
    return () => clearInterval(timer);
  }, []);

  async function handleSettingToggle(field: "autoPrintKot" | "allowCustomerBillPrint", value: boolean) {
    setBusyAction(field);
    try {
      await updatePrinterSettings({ [field]: value });
      toast({
        title: field === "autoPrintKot" ? "Auto KOT setting updated" : "Customer bill setting updated",
        description: value ? "Enabled on backend." : "Paused on backend.",
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to save setting", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePrinterSelect(value: string) {
    setBusyAction("select-printer");
    try {
      const selectedPrinterName = value === "__AUTO__" ? null : value;
      await updatePrinterSettings({ selectedPrinterName });
      toast({
        title: "Printer selection saved",
        description: selectedPrinterName
          ? `Jobs will route to "${selectedPrinterName}".`
          : "Agent will use its configured/default printer.",
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to select printer", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTestPrint() {
    setBusyAction("test-print");
    try {
      const res = await triggerTestPrint(status?.settings?.selectedPrinterName || undefined);
      toast({
        title: res.printJob.status === "PRINTED" ? "Test receipt printed" : "Test print queued",
        description:
          res.printJob.status === "PRINTED"
            ? "Check your 80mm thermal printer output."
            : `Job #${res.printJob.id} queued for Windows Print Agent.`,
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Test print failed", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveCalibration() {
    setBusyAction("save-calibration");
    try {
      await updatePrinterSettings({
        paperWidthMm: layoutForm.paperWidthMm,
        printableWidthMm: layoutForm.printableWidthMm,
        columns: layoutForm.columns,
        font: layoutForm.font,
        leftMarginDots: layoutForm.leftMarginDots,
        printableWidthDots: layoutForm.printableWidthDots,
        horizontalOffsetMm: layoutForm.horizontalOffsetMm,
        cutEnabled: layoutForm.cutEnabled,
      });
      setLayoutDirty(false);
      toast({
        title: "Printer calibration saved",
        description: `Applied ${layoutForm.columns} cols (Font ${layoutForm.font}, GS L ${layoutForm.leftMarginDots} dots).`,
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to save calibration", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCalibrationPrint() {
    setBusyAction("calibration-print");
    try {
      const res = await triggerCalibrationPrint(layoutForm);
      setPreviewJob(res.printJob);
      toast({
        title: res.printJob.status === "PRINTED" ? "Calibration sheet printed" : "Calibration sheet queued",
        description: "Check boundary markers |<--->|, [L]/[R], and 40/42/48 column rulers on paper.",
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Calibration print failed", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateAgent() {
    setBusyAction("create-agent");
    try {
      const res = await createPrintAgent(newAgentLabel.trim() || "Counter Windows PC");
      setGeneratedConfig(res.configTemplate);
      toast({
        title: "Agent credentials created",
        description: "Copy config.json below now — the secret agentToken will not be shown again.",
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to create credentials", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeAgent(agentId: string) {
    setBusyAction(`del-${agentId}`);
    try {
      await deletePrintAgent(agentId);
      toast({ title: "Agent revoked", description: `${agentId} can no longer poll print jobs.` });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Failed to revoke agent", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResolveUncertain(jobId: number, resolution: "MARK_PRINTED" | "REPRINT") {
    setBusyAction(`resolve-${jobId}`);
    try {
      await resolveUncertainPrintJob(jobId, resolution);
      toast({
        title: resolution === "MARK_PRINTED" ? `Job #${jobId} confirmed printed` : `Reprint queued for Job #${jobId}`,
      });
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Action failed", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryOrReprint(job: PrintJobRecord) {
    setBusyAction(`job-${job.id}`);
    try {
      if (job.status === "FAILED" || job.status === "PENDING") {
        await retryPrintJob(job.id);
        toast({ title: `Re-queued Job #${job.id}` });
      } else if (job.print_type === "KOT" && job.kot_id) {
        await reprintKot(job.kot_id);
        toast({ title: `Queued KOT reprint (${job.kot_number || `#${job.kot_id}`})` });
      } else if (job.print_type === "INVOICE" && job.invoice_id) {
        await reprintInvoice(job.invoice_id);
        toast({ title: `Queued Bill reprint (${job.invoice_number || `#${job.invoice_id}`})` });
      }
      await refreshAll(true);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Print action failed", description: err?.message });
    } finally {
      setBusyAction(null);
    }
  }

  const detectedPrinters = status?.agent?.availablePrinters || [];
  const selectedPrinterValue = status?.settings?.selectedPrinterName || "__AUTO__";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Printer className="h-6 w-6 text-[#8E6314]" />
            Printer Management
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Outbound Windows background agent telemetry, 80mm USB printer selection, and receipt queue recovery.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refreshAll(false)}
            disabled={loading}
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleCalibrationPrint}
            disabled={busyAction !== null}
          >
            {busyAction === "calibration-print" ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <Printer className="h-4 w-4 mr-1.5" />
            )}
            Calibration Ruler
          </Button>
          <Button
            size="sm"
            onClick={handleTestPrint}
            disabled={busyAction !== null}
            className="bg-[#8E6314] hover:bg-[#7A5410] text-white"
          >
            {busyAction === "test-print" ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <Printer className="h-4 w-4 mr-1.5" />
            )}
            Test Print 80mm
          </Button>
        </div>
      </div>

      {/* Live Telemetry Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div data-gsap-stagger className="rounded-xl border border-border/80 bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Windows Agent
            </span>
            {status?.serviceOnline ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                <Wifi className="h-3.5 w-3.5" /> Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 bg-rose-500/10 px-2 py-0.5 rounded-full">
                <WifiOff className="h-3.5 w-3.5" /> Offline
              </span>
            )}
          </div>
          <p className="mt-2 font-semibold text-sm truncate">
            {status?.agent?.label || "No agent registered"}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Last heartbeat: {formatDateTime(status?.agent?.lastHeartbeatAt)}
          </p>
        </div>

        <div data-gsap-stagger className="rounded-xl border border-border/80 bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              80mm USB Printer
            </span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${
                status?.printer?.online
                  ? "text-emerald-700 bg-emerald-500/10"
                  : "text-amber-800 bg-amber-500/10"
              }`}
            >
              {status?.printer?.online ? "Ready" : "Unavailable"}
            </span>
          </div>
          <p className="mt-2 font-semibold text-sm truncate">
            {status?.printer?.printerName || "Unconfigured"}
          </p>
          <p className="text-xs text-muted-foreground mt-1 truncate" title={status?.printer?.reason}>
            {status?.printer?.reason || "Waiting for status"}
          </p>
        </div>

        <div data-gsap-stagger className="rounded-xl border border-border/80 bg-card p-4 shadow-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Queue Metrics
          </span>
          <div className="mt-2 grid grid-cols-4 gap-1 text-center">
            <div className="rounded-lg bg-amber-500/10 px-1 py-1.5">
              <div className="text-base font-bold text-amber-900">{status?.dbQueue.pendingCount ?? 0}</div>
              <div className="text-[10px] text-muted-foreground">Pending</div>
            </div>
            <div className="rounded-lg bg-emerald-500/10 px-1 py-1.5">
              <div className="text-base font-bold text-emerald-900">{status?.dbQueue.printedCount ?? 0}</div>
              <div className="text-[10px] text-muted-foreground">Printed</div>
            </div>
            <div className="rounded-lg bg-rose-500/10 px-1 py-1.5">
              <div className="text-base font-bold text-rose-900">{status?.dbQueue.failedCount ?? 0}</div>
              <div className="text-[10px] text-muted-foreground">Failed</div>
            </div>
            <div className="rounded-lg bg-orange-500/10 px-1 py-1.5">
              <div className="text-base font-bold text-orange-900">{status?.dbQueue.uncertainCount ?? 0}</div>
              <div className="text-[10px] text-muted-foreground">Uncertain</div>
            </div>
          </div>
        </div>

        <div data-gsap-stagger className="rounded-xl border border-border/80 bg-card p-4 shadow-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Last Successful Print
          </span>
          <p className="mt-2 font-semibold text-sm">
            {formatDateTime(status?.dbQueue.lastPrintedAt)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Outbound HTTPS queue synchronized
          </p>
        </div>
      </div>

      {/* Controls & Printer Selection */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div data-gsap-stagger className="rounded-xl border border-border bg-card p-5 space-y-4">
          <h3 className="font-semibold text-base">Printing Workflow Controls</h3>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 p-3.5 bg-background">
            <div>
              <p className="text-sm font-medium">Automatic Kitchen Ticket (KOT)</p>
              <p className="text-xs text-muted-foreground">
                Queue KOT automatically as soon as an order is Accepted.
              </p>
            </div>
            <Switch
              checked={status?.settings?.autoPrintKot ?? true}
              disabled={busyAction !== null}
              onCheckedChange={(v) => handleSettingToggle("autoPrintKot", v)}
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 p-3.5 bg-background">
            <div>
              <p className="text-sm font-medium">Customer Bill Printing</p>
              <p className="text-xs text-muted-foreground">
                Allow explicit Generate Bill & Reprint Bill jobs (never auto-printed on order placement).
              </p>
            </div>
            <Switch
              checked={status?.settings?.allowCustomerBillPrint ?? true}
              disabled={busyAction !== null}
              onCheckedChange={(v) => handleSettingToggle("allowCustomerBillPrint", v)}
            />
          </div>

          <div className="space-y-1.5 pt-1">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Target Windows Printer
            </label>
            <Select
              value={selectedPrinterValue}
              onValueChange={handlePrinterSelect}
              disabled={busyAction !== null}
            >
              <SelectTrigger>
                <SelectValue placeholder="Use Windows Agent local config / Auto-detect" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__AUTO__">
                  Agent Local Default / Auto-detect USB Thermal
                </SelectItem>
                {detectedPrinters.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {p.name} ({p.online ? "Ready" : "Offline"} • {p.portName || "Spooler"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 80mm Calibration & Width Settings */}
          <div className="pt-3 border-t border-border/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Printable Width & Alignment Calibration
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Print the Calibration Ruler first, then match columns to your physical print head.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busyAction !== null}
                onClick={handleSaveCalibration}
              >
                {busyAction === "save-calibration" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save Layout"}
              </Button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Columns / Line</label>
                <Select
                  value={String(layoutForm.columns)}
                  onValueChange={(v) => {
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({ ...prev, columns: Number(v) }));
                  }}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="32">32 cols (58mm)</SelectItem>
                    <SelectItem value="40">40 cols (Safe 80mm)</SelectItem>
                    <SelectItem value="42">42 cols (72mm Standard)</SelectItem>
                    <SelectItem value="48">48 cols (576-dot Wide)</SelectItem>
                    <SelectItem value="56">56 cols (Font B)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Hardware Font</label>
                <Select
                  value={layoutForm.font}
                  onValueChange={(v) => {
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({
                      ...prev,
                      font: v === "B" ? "B" : "A",
                      columns: v === "B" && (prev.columns === 42 || prev.columns === 48) ? 56 : v === "A" && prev.columns === 56 ? 48 : prev.columns,
                    }));
                  }}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="A">Font A (12x24 Standard)</SelectItem>
                    <SelectItem value="B">Font B (9x17 Compact)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Paper / Usable mm</label>
                <Select
                  value={`${layoutForm.paperWidthMm}:${layoutForm.printableWidthMm}`}
                  onValueChange={(v) => {
                    const [pw, uw] = v.split(":").map(Number);
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({
                      ...prev,
                      paperWidthMm: pw === 58 ? 58 : 80,
                      printableWidthMm: uw || 72,
                    }));
                  }}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="80:72">80mm roll / 72mm head</SelectItem>
                    <SelectItem value="80:68">80mm roll / 68mm head</SelectItem>
                    <SelectItem value="58:48">58mm roll / 48mm head</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Horizontal Offset (mm)</label>
                <Input
                  type="number"
                  step={0.1}
                  min={-15}
                  max={15}
                  value={layoutForm.horizontalOffsetMm}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({
                      ...prev,
                      horizontalOffsetMm: Number.isNaN(val) ? 0 : Math.max(-15, Math.min(15, val)),
                    }));
                  }}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Left Margin (dots)</label>
                <Input
                  type="number"
                  min={0}
                  max={240}
                  value={layoutForm.leftMarginDots}
                  onChange={(e) => {
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({
                      ...prev,
                      leftMarginDots: Math.max(0, Math.min(240, Number(e.target.value) || 0)),
                    }));
                  }}
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Width Dots (0=Auto)</label>
                <Input
                  type="number"
                  min={0}
                  max={640}
                  value={layoutForm.printableWidthDots}
                  onChange={(e) => {
                    setLayoutDirty(true);
                    setLayoutForm((prev) => ({
                      ...prev,
                      printableWidthDots: Math.max(0, Math.min(640, Number(e.target.value) || 0)),
                    }));
                  }}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <Switch
                    checked={layoutForm.cutEnabled}
                    onCheckedChange={(v) => {
                      setLayoutDirty(true);
                      setLayoutForm((prev) => ({ ...prev, cutEnabled: v }));
                    }}
                  />
                  <span>Auto Cut</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Agent Credentials Generator */}
        <div data-gsap-stagger className="rounded-xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-base flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#8E6314]" />
              Windows Print Agent Credentials
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">
            Generate dedicated Bearer credentials for the Windows PC inside your cafe. No inbound ports or Cloudflare tunnel routes needed on the cafe PC.
          </p>

          <div className="flex gap-2">
            <Input
              value={newAgentLabel}
              onChange={(e) => setNewAgentLabel(e.target.value)}
              placeholder="Agent label (e.g. Counter POS PC)"
              maxLength={80}
            />
            <Button
              size="sm"
              onClick={handleCreateAgent}
              disabled={busyAction !== null}
              className="shrink-0"
            >
              <Plus className="h-4 w-4 mr-1" /> Generate
            </Button>
          </div>

          {generatedConfig && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-900">
                  Save to windows-print-agent/config/config.json (shown once):
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(generatedConfig, null, 2));
                    toast({ title: "Copied config.json to clipboard" });
                  }}
                >
                  <Copy className="h-3.5 w-3.5 mr-1" /> Copy JSON
                </Button>
              </div>
              <pre className="text-[11px] font-mono bg-background rounded p-2.5 overflow-x-auto border border-border max-h-44">
                {JSON.stringify(generatedConfig, null, 2)}
              </pre>
            </div>
          )}

          {agents.length > 0 && (
            <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
              {agents.map((ag) => (
                <div
                  key={ag.agent_id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs bg-background"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold truncate">{ag.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          ag.is_live
                            ? "bg-emerald-500/10 text-emerald-800"
                            : "bg-stone-200 text-stone-700"
                        }`}
                      >
                        {ag.is_live ? "ONLINE" : "OFFLINE"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground font-mono truncate">
                      {ag.agent_id} • Seen {formatDateTime(ag.last_heartbeat_at)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-rose-700 hover:bg-rose-50 shrink-0"
                    disabled={busyAction !== null}
                    onClick={() => handleRevokeAgent(ag.agent_id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Print Jobs Queue & Manual Recovery */}
      <div data-gsap-stagger className="rounded-xl border border-border bg-card p-5 space-y-3">
        <h3 className="font-semibold text-base">Recent Print Queue & Manual Recovery ({jobs.length})</h3>
        {jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground italic py-6 text-center">
            No print jobs recorded yet. Use Test Print or accept an order to verify.
          </p>
        ) : (
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {jobs.map((job) => (
              <div
                key={job.id}
                className={`rounded-lg border p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-background ${
                  job.status === "UNCERTAIN" ? "border-orange-500/60 bg-orange-500/5" : "border-border"
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold">#{job.id}</span>
                    <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200 text-[10px] font-bold">
                      {job.print_type}
                    </span>
                    {(job.kot_number || job.invoice_number) && (
                      <span className="font-mono font-semibold text-[#8E6314]">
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
                        STATUS_BADGE[job.status] || STATUS_BADGE.PENDING
                      }`}
                    >
                      {job.status === "PRINTED" && <CheckCircle2 className="h-3 w-3" />}
                      {(job.status === "FAILED" || job.status === "UNCERTAIN") && (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      {(job.status === "PENDING" || job.status === "PROCESSING") && (
                        <Clock className="h-3 w-3" />
                      )}
                      {job.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Table {job.table_number || "-"} • Queued {formatDateTime(job.created_at)}
                    {job.printed_at ? ` • Printed ${formatDateTime(job.printed_at)}` : ""}
                    {job.printer_name ? ` • ${job.printer_name}` : ""}
                  </p>
                  {job.uncertain_reason && (
                    <p className="text-[11px] text-orange-800 font-medium">
                      Check paper receipt: {job.uncertain_reason}
                    </p>
                  )}
                  {job.error_message && job.status !== "UNCERTAIN" && (
                    <p className="text-[11px] text-rose-700 font-medium">
                      {job.error_message} (Retries: {job.retry_count})
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {job.preview_text && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => setPreviewJob(previewJob?.id === job.id ? null : job)}
                    >
                      <Eye className="h-3 w-3 mr-1" />
                      {previewJob?.id === job.id ? "Hide" : "Slip"}
                    </Button>
                  )}

                  {job.status === "UNCERTAIN" && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction !== null}
                        onClick={() => handleResolveUncertain(job.id, "MARK_PRINTED")}
                        className="h-7 px-2 text-[11px] border-emerald-500/40 text-emerald-800 hover:bg-emerald-50"
                      >
                        Confirm Printed
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction !== null}
                        onClick={() => handleResolveUncertain(job.id, "REPRINT")}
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
                      disabled={busyAction !== null}
                      onClick={() => handleRetryOrReprint(job)}
                      className="h-7 px-2.5 text-[11px] border-amber-400 text-amber-900 hover:bg-amber-50"
                    >
                      <RefreshCw className="h-3 w-3 mr-1" /> Retry
                    </Button>
                  )}

                  {job.status === "PRINTED" && (job.kot_id || job.invoice_id) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => handleRetryOrReprint(job)}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <RotateCcw className="h-3 w-3 mr-1" /> Reprint
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {previewJob?.preview_text && (
          <div className="rounded-lg border border-border bg-stone-50 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold flex-wrap">
              <span>80mm Thermal Receipt Preview — Job #{previewJob.id}</span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => {
                    if (previewPreRef.current) {
                      printHtmlElement80mm(
                        previewPreRef.current,
                        `Job-${previewJob.id}`,
                        layoutForm.paperWidthMm,
                        layoutForm.printableWidthMm,
                        layoutForm.columns,
                        layoutForm.horizontalOffsetMm,
                      );
                    }
                  }}
                >
                  <Printer className="h-3.5 w-3.5 mr-1" /> Print via Browser (80mm)
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPreviewJob(null)}>
                  Close
                </Button>
              </div>
            </div>
            <div ref={previewPreRef}>
              <pre
                style={{ width: `${layoutForm.columns}ch` }}
                className="text-[11px] font-mono leading-snug whitespace-pre overflow-x-auto text-stone-800"
              >
                {previewJob.preview_text}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
