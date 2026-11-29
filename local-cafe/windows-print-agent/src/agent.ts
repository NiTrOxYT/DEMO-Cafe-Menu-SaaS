import path from "path";
import type { AgentConfig } from "./config.js";
import { AgentLogger } from "./logger.js";
import { ApiAuthError, BackendApiClient, type AgentSettingsSync } from "./api-client.js";
import { WindowsThermalPrinter } from "./printer.js";
import { RetryManager } from "./retry-manager.js";
import { JobProcessor } from "./job-processor.js";

export class PrintAgentDaemon {
  private readonly logger: AgentLogger;
  private readonly apiClient: BackendApiClient;
  private readonly printer: WindowsThermalPrinter;
  private readonly retryManager: RetryManager;
  private readonly jobProcessor: JobProcessor;

  private running = false;
  private busyPolling = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private remotePrinterName: string | null = null;
  private remoteSettings: AgentSettingsSync | null = null;
  private lastBackendOnline: boolean | null = null;
  private lastPrinterOnline: boolean | null = null;
  private consecutiveNetworkFailures = 0;

  constructor(private readonly config: AgentConfig) {
    const logDir = path.join(config.baseDir, "logs");
    this.logger = new AgentLogger({
      logDir,
      level: config.logLevel,
      secrets: [config.agentToken],
    });
    this.apiClient = new BackendApiClient(config);
    this.printer = new WindowsThermalPrinter(config.baseDir, this.logger);
    this.retryManager = new RetryManager(logDir, config.maxRetries);
    this.jobProcessor = new JobProcessor(
      config,
      this.apiClient,
      this.printer,
      this.retryManager,
      this.logger,
    );
  }

  private getEffectivePrinterName(): string | undefined {
    return this.remotePrinterName || this.config.printerName || undefined;
  }

  private setBackendConnected(online: boolean, detail?: string): void {
    if (this.lastBackendOnline !== online) {
      this.lastBackendOnline = online;
      if (online) {
        this.logger.info("Backend connection status: CONNECTED", { backendUrl: this.config.backendUrl });
      } else {
        this.logger.warn("Backend connection status: DISCONNECTED", {
          backendUrl: this.config.backendUrl,
          detail,
        });
      }
    }
  }

  private async registerAndInspect(includePrinters = true): Promise<void> {
    const effective = this.getEffectivePrinterName();
    const printers = includePrinters ? await this.printer.listPrinters().catch(() => []) : undefined;
    const status = await this.printer.checkStatus(effective);

    if (this.lastPrinterOnline !== status.online) {
      this.lastPrinterOnline = status.online;
      this.logger.info("Printer detection status updated", {
        printerName: status.printerName,
        online: status.online,
        reason: status.reason,
      });
    }

    const res = includePrinters
      ? await this.apiClient.register(status, printers || [])
      : await this.apiClient.heartbeat(status, printers);

    if (res.settings) {
      this.remoteSettings = res.settings;
      if (res.settings.selectedPrinterName !== undefined) {
        this.remotePrinterName = res.settings.selectedPrinterName;
      }
    }
    this.setBackendConnected(true);
    this.consecutiveNetworkFailures = 0;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    this.logger.info("Windows print agent starting up", {
      agentId: this.config.agentId,
      backendUrl: this.config.backendUrl,
      paperWidth: this.config.paperWidth,
      pollingIntervalMs: this.config.pollingIntervalMs,
      heartbeatIntervalMs: this.config.heartbeatIntervalMs,
    });

    try {
      await this.registerAndInspect(true);
      this.logger.info("Agent authentication verified");
    } catch (err: any) {
      if (err instanceof ApiAuthError) {
        this.logger.error("Agent authentication rejected", { error: err.message });
      } else {
        this.setBackendConnected(false, err?.message || String(err));
      }
    }

    this.printer.warmup();

    await this.jobProcessor.recoverCrashedInFlightJobs();

    this.heartbeatTimer = setInterval(() => {
      if (!this.running) return;
      this.registerAndInspect(true).catch((err: any) => {
        if (err instanceof ApiAuthError) {
          this.logger.error("Agent authentication failed during heartbeat", { error: err.message });
        } else {
          this.setBackendConnected(false, err?.message || String(err));
        }
      });
    }, this.config.heartbeatIntervalMs);

    const scheduleNextPoll = () => {
      if (!this.running) return;
      const backoffFactor = Math.min(8, Math.pow(2, this.consecutiveNetworkFailures));
      const delay = this.consecutiveNetworkFailures > 0
        ? Math.min(30_000, this.config.pollingIntervalMs * backoffFactor)
        : 50;
      this.pollTimer = setTimeout(() => {
        this.pollCycle().finally(scheduleNextPoll);
      }, delay);
    };

    await this.pollCycle();
    scheduleNextPoll();
  }

  private async pollCycle(): Promise<void> {
    if (!this.running || this.busyPolling) return;
    this.busyPolling = true;
    try {
      await this.jobProcessor.flushPendingAcks();
      const jobs = await this.apiClient.claimJobs(5, 20000);
      this.setBackendConnected(true);
      this.consecutiveNetworkFailures = 0;

      if (jobs.length > 0) {
        this.logger.info("Jobs received from backend", { count: jobs.length, jobIds: jobs.map((j) => j.id) });
      }

      for (const job of jobs) {
        if (!this.running) break;
        await this.jobProcessor.processJob(job, this.getEffectivePrinterName(), this.remoteSettings);
      }
    } catch (err: any) {
      this.consecutiveNetworkFailures += 1;
      if (err instanceof ApiAuthError) {
        this.logger.error("Agent authentication failure during poll", { error: err.message });
      } else {
        this.setBackendConnected(false, err?.message || String(err));
      }
    } finally {
      this.busyPolling = false;
    }
  }

  async stop(signal: string): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.logger.info("Shutting down Windows print agent gracefully", { signal });

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }

    // Wait briefly if a job is currently spooling so we never interrupt mid-receipt
    const deadline = Date.now() + 8000;
    while (this.busyPolling && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
    }

    await this.jobProcessor.flushPendingAcks().catch(() => {});
    this.printer.close();
    this.logger.info("Windows print agent stopped cleanly");
  }
}
