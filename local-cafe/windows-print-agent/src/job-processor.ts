import type { AgentConfig } from "./config.js";
import type { AgentLogger } from "./logger.js";
import type { AgentSettingsSync, BackendApiClient, ClaimedPrintJob } from "./api-client.js";
import { PrinterError, type WindowsThermalPrinter } from "./printer.js";
import type { RetryManager } from "./retry-manager.js";
import {
  formatCalibrationReceipt,
  formatCustomerBill,
  formatKitchenTicket,
  formatTestReceipt,
  type CalibrationPayload,
  type CustomerBillPayload,
  type FormatOptions,
  type KitchenTicketPayload,
  type TestReceiptPayload,
} from "./escpos-formatter.js";

export class JobProcessor {
  constructor(
    private readonly config: AgentConfig,
    private readonly apiClient: BackendApiClient,
    private readonly printer: WindowsThermalPrinter,
    private readonly retryManager: RetryManager,
    private readonly logger: AgentLogger,
  ) {}

  buildEscPosPayload(job: ClaimedPrintJob, remoteSettings?: AgentSettingsSync | null): Buffer {
    // Prefer canonical backend ESC/POS payload so USB hardware output matches Browser preview 1:1
    if (job.escposPayload) {
      return Buffer.from(job.escposPayload, "base64");
    }

    const jobProf = job.payloadJson?.profile as Record<string, any> | undefined;
    const fmtOpts: FormatOptions = {
      paperWidth: (jobProf?.paperWidthMm ?? remoteSettings?.paperWidthMm ?? this.config.paperWidth) as 80 | 58,
      printableWidthMm: jobProf?.printableWidthMm ?? remoteSettings?.printableWidthMm ?? this.config.printableWidthMm,
      columns: Number(jobProf?.columns ?? remoteSettings?.columns ?? this.config.columns),
      font: ((jobProf?.font ?? remoteSettings?.font ?? this.config.font) === "B" ? "B" : "A"),
      leftMarginDots: Number(jobProf?.leftMarginDots ?? remoteSettings?.leftMarginDots ?? this.config.leftMarginDots),
      printableWidthDots: Number(jobProf?.printableWidthDots ?? remoteSettings?.printableWidthDots ?? this.config.printableWidthDots),
      horizontalOffsetMm: Number(jobProf?.horizontalOffsetMm ?? remoteSettings?.horizontalOffsetMm ?? this.config.horizontalOffsetMm),
      marginLeft: this.config.marginLeft,
      characterEncoding: this.config.characterEncoding,
      cutEnabled: (jobProf?.cutEnabled ?? remoteSettings?.cutEnabled ?? this.config.cutEnabled) !== false,
    };

    if (job.payloadJson && job.payloadJson.type === "KITCHEN_TICKET") {
      return formatKitchenTicket(job.payloadJson as KitchenTicketPayload, fmtOpts).bytes;
    }
    if (job.payloadJson && job.payloadJson.type === "CUSTOMER_BILL") {
      return formatCustomerBill(job.payloadJson as CustomerBillPayload, fmtOpts).bytes;
    }
    if (job.payloadJson && job.payloadJson.type === "CALIBRATION") {
      return formatCalibrationReceipt(job.payloadJson as CalibrationPayload, fmtOpts).bytes;
    }
    if (job.payloadJson && job.payloadJson.type === "TEST") {
      return formatTestReceipt(
        {
          ...(job.payloadJson as TestReceiptPayload),
          paperWidth: fmtOpts.paperWidth,
          columns: fmtOpts.columns,
        },
        fmtOpts,
      ).bytes;
    }

    if (job.previewText) {
      return formatTestReceipt(
        {
          cafeName: "Local Cafe",
          printerName: job.printerName || this.config.printerName,
          paperWidth: this.config.paperWidth,
          columns: this.config.columns,
        },
        fmtOpts,
      ).bytes;
    }

    throw new Error(`Print job #${job.id} contains neither structured payload nor ESC/POS bytes.`);
  }

  /**
   * Reconciles unacknowledged jobs left on disk from an earlier crash or restart.
   * Never silently reprints after bytes may have reached hardware — marks them UNCERTAIN.
   */
  async recoverCrashedInFlightJobs(): Promise<void> {
    const entries = Object.values(this.retryManager.readInFlightJournal());
    if (entries.length === 0) return;

    this.logger.warn("Found unacknowledged in-flight jobs from prior agent run", {
      count: entries.length,
    });

    for (const entry of entries) {
      try {
        if (this.retryManager.hasAlreadyPrinted(entry.idempotencyKey)) {
          await this.apiClient.reportJobStatus(entry.jobId, {
            status: "PRINTED",
            printerName: entry.printerName,
          });
          this.retryManager.clearInFlight(entry.jobId);
          continue;
        }

        const reason =
          entry.phase === "SPOOLED"
            ? "Print agent restarted after spooling bytes to USB printer but before backend acknowledgement. Check paper receipt before reprinting."
            : "Print agent crashed or restarted mid-spooling. Check paper receipt before reprinting.";

        await this.apiClient.reportJobStatus(entry.jobId, {
          status: "UNCERTAIN",
          printerName: entry.printerName,
          uncertainReason: reason,
          errorMessage: reason,
        });
        this.retryManager.clearInFlight(entry.jobId);
        this.logger.warn("Marked unacknowledged print job UNCERTAIN", { jobId: entry.jobId, phase: entry.phase });
      } catch (err: any) {
        this.logger.warn("Will retry startup UNCERTAIN reconciliation when backend returns", {
          jobId: entry.jobId,
          error: err?.message || String(err),
        });
      }
    }
  }

  /**
   * Flushes jobs printed cleanly in the CURRENT session whose backend ACK temporarily failed.
   */
  async flushPendingAcks(): Promise<void> {
    const entries = Object.values(this.retryManager.readInFlightJournal()).filter((e) => e.phase === "SPOOLED");
    for (const entry of entries) {
      try {
        await this.apiClient.reportJobStatus(entry.jobId, {
          status: "PRINTED",
          printerName: entry.printerName,
          printedAt: entry.updatedAt,
        });
        this.retryManager.recordPrinted(entry.idempotencyKey);
        this.retryManager.clearInFlight(entry.jobId);
        this.logger.info("Recovered delayed backend ACK for already-printed job", { jobId: entry.jobId });
      } catch {
        // Wait for next reconnect cycle
      }
    }
  }

  async processJob(
    job: ClaimedPrintJob,
    activePrinterOverride?: string | null,
    remoteSettings?: AgentSettingsSync | null,
  ): Promise<void> {
    const targetPrinter = activePrinterOverride || job.printerName || this.config.printerName || undefined;

    this.logger.info("Job started", {
      jobId: job.id,
      printType: job.printType,
      tableNumber: job.tableNumber,
      isReprint: job.isReprint,
      attempt: job.retryCount + 1,
    });

    // Strict client-side duplicate protection using persisted idempotency keys
    if (this.retryManager.hasAlreadyPrinted(job.idempotencyKey)) {
      this.logger.warn("Blocked duplicate print via local idempotency cache", {
        jobId: job.id,
        idempotencyKey: job.idempotencyKey,
      });
      await this.apiClient.reportJobStatus(job.id, {
        status: "PRINTED",
        printerName: targetPrinter || null,
      });
      return;
    }

    try {
      const escposBytes = this.buildEscPosPayload(job, remoteSettings);
      this.retryManager.setInFlight(job.id, job.idempotencyKey, targetPrinter || null, "SPOOLING");

      let spoolResult: { printerName: string };
      try {
        spoolResult = await this.printer.sendRawBytes(targetPrinter, escposBytes);
      } catch (firstErr: any) {
        // One-shot immediate local recovery if USB spooler hiccuped before delivery (never on OFFLINE/NO_PRINTER)
        if (firstErr instanceof PrinterError && firstErr.code === "SPOOL_FAILED") {
          this.logger.warn("Transient spooler hiccup detected before delivery; retrying immediately once", {
            jobId: job.id,
            error: firstErr.message,
          });
          await new Promise((r) => setTimeout(r, 250));
          spoolResult = await this.printer.sendRawBytes(targetPrinter, escposBytes);
        } else {
          throw firstErr;
        }
      }

      // Hardware spool succeeded: record SPOOLED immediately so network drops never cause a reprint
      this.retryManager.setInFlight(job.id, job.idempotencyKey, spoolResult.printerName, "SPOOLED");
      this.logger.info("Print success", {
        jobId: job.id,
        printType: job.printType,
        printerName: spoolResult.printerName,
      });

      try {
        await this.apiClient.reportJobStatus(job.id, {
          status: "PRINTED",
          printerName: spoolResult.printerName,
          retryCount: job.retryCount,
          printedAt: new Date().toISOString(),
        });
        this.retryManager.recordPrinted(job.idempotencyKey);
        this.retryManager.clearInFlight(job.id);
      } catch (ackErr: any) {
        this.logger.error("Backend acknowledgement failed after physical print; queued ACK without reprinting", {
          jobId: job.id,
          error: ackErr?.message || String(ackErr),
        });
      }
    } catch (err: any) {
      this.retryManager.clearInFlight(job.id);
      const errMsg = err?.message || "Unknown print error";
      const nextRetryCount = job.retryCount + 1;
      const canRetry = this.retryManager.shouldRetry(job.retryCount);
      const retryDelayMs = canRetry ? this.retryManager.getNextDelayMs(job.retryCount) : undefined;

      this.logger.error("Print failure", {
        jobId: job.id,
        code: err instanceof PrinterError ? err.code : "ERROR",
        error: errMsg,
        willRetry: canRetry,
        retryCount: nextRetryCount,
      });

      try {
        await this.apiClient.reportJobStatus(job.id, {
          status: canRetry ? "PENDING" : "FAILED",
          printerName: targetPrinter || null,
          errorMessage: errMsg,
          retryCount: nextRetryCount,
          ...(retryDelayMs ? { nextRetryDelayMs: retryDelayMs } : {}),
        });
      } catch (reportErr: any) {
        this.logger.warn("Failed to report print failure back to backend", {
          jobId: job.id,
          error: reportErr?.message || String(reportErr),
        });
      }
    }
  }
}
