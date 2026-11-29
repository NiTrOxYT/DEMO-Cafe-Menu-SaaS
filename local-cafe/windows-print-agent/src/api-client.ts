import type { AgentConfig } from "./config.js";
import type { DetectedPrinter, PrinterStatusResult } from "./printer.js";

export interface ClaimedPrintJob {
  id: number;
  idempotencyKey: string;
  printType: "KOT" | "INVOICE" | "TEST" | "CALIBRATION";
  isReprint: boolean;
  orderId: number | null;
  sessionId: number | null;
  tableNumber: string | null;
  printerName: string | null;
  retryCount: number;
  escposPayload: string | null;
  previewText: string | null;
  payloadJson: Record<string, any> | null;
  createdAt: string;
}

export interface AgentSettingsSync {
  autoPrintKot: boolean;
  allowCustomerBillPrint: boolean;
  selectedPrinterName: string | null;
  paperWidthMm?: 80 | 58;
  printableWidthMm?: number;
  columns?: number;
  leftMarginDots?: number;
  printableWidthDots?: number;
  horizontalOffsetMm?: number;
  font?: "A" | "B";
  cutEnabled?: boolean;
}

export class ApiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiAuthError";
  }
}

export class BackendApiClient {
  constructor(private readonly config: AgentConfig) {}

  private async request<T>(path: string, body?: Record<string, unknown>, method = "POST", timeoutMs = 10000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const url = `${this.config.backendUrl}/api/print-agent${path}`;

    try {
      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-agent-id": this.config.agentId,
          Authorization: `Bearer ${this.config.agentToken}`,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (res.status === 401 || res.status === 403) {
        throw new ApiAuthError(data.error || `Backend rejected agent credentials (HTTP ${res.status})`);
      }
      if (!res.ok) {
        throw new Error(data.error || `Backend HTTP ${res.status} on ${path}`);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async register(status: PrinterStatusResult, printers: DetectedPrinter[]): Promise<{ settings?: AgentSettingsSync }> {
    return this.request("/register", {
      label: `${process.env.COMPUTERNAME || "Windows"}-Agent`,
      printerName: status.printerName,
      printerOnline: status.online,
      printerReason: status.reason,
      availablePrinters: printers,
      agentVersion: this.config.agentVersion,
    });
  }

  async heartbeat(
    status: PrinterStatusResult,
    printers?: DetectedPrinter[],
  ): Promise<{ settings?: AgentSettingsSync; pendingCount?: number }> {
    return this.request("/heartbeat", {
      printerName: status.printerName,
      printerOnline: status.online,
      printerReason: status.reason,
      ...(printers ? { availablePrinters: printers } : {}),
      agentVersion: this.config.agentVersion,
    });
  }

  async claimJobs(limit = 5, waitMs = 20000): Promise<ClaimedPrintJob[]> {
    const res = await this.request<{ jobs?: ClaimedPrintJob[] }>(
      "/jobs/claim",
      { limit, waitMs },
      "POST",
      Math.max(10000, waitMs + 10000),
    );
    return Array.isArray(res.jobs) ? res.jobs : [];
  }

  async reportJobStatus(
    jobId: number,
    payload: {
      status: "PRINTED" | "FAILED" | "PENDING" | "UNCERTAIN";
      printerName?: string | null;
      errorMessage?: string | null;
      retryCount?: number;
      printedAt?: string;
      nextRetryDelayMs?: number;
      uncertainReason?: string;
    },
  ): Promise<void> {
    await this.request(`/jobs/${jobId}/status`, payload);
  }
}
