import { execFile, spawn, type ChildProcessWithoutNullStreams } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import readline from "readline";
import { promisify } from "util";
import type { AgentLogger } from "./logger.js";

const execFileAsync = promisify(execFile);

export interface DetectedPrinter {
  name: string;
  driverName: string;
  portName: string;
  isDefault: boolean;
  workOffline: boolean;
  printerStatus: number;
  usbConnected: boolean;
  online: boolean;
  reason: string;
}

export interface PrinterStatusResult {
  online: boolean;
  reason: string;
  printerName: string;
  portName: string | null;
}

export class PrinterError extends Error {
  constructor(
    message: string,
    public readonly code: "OFFLINE" | "SPOOL_FAILED" | "UNSUPPORTED_OS" | "NO_PRINTER",
  ) {
    super(message);
    this.name = "PrinterError";
  }
}

export class WindowsThermalPrinter {
  private readonly psScriptPath: string;
  private readonly dryRun: boolean;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerReadyPromise: Promise<void> | null = null;
  private workerQueue: Promise<unknown> = Promise.resolve();
  private workerNextId = 1;
  private workerPending = new Map<number, { resolve: (val: any) => void; reject: (err: Error) => void }>();

  constructor(
    baseDir: string,
    private readonly logger: AgentLogger,
    options: { dryRun?: boolean } = {},
  ) {
    this.psScriptPath = path.join(baseDir, "scripts", "winspool.ps1");
    this.dryRun = options.dryRun ?? process.env.PRINT_DRY_RUN === "true";
  }

  warmup(): void {
    if (this.dryRun || process.platform !== "win32") return;
    this.ensureWorker().catch(() => {});
  }

  close(): void {
    if (this.worker) {
      try {
        this.worker.stdin.end();
        this.worker.kill();
      } catch {
        // ignore
      }
      this.resetWorker(new Error("Print worker closed"));
    }
  }

  private resetWorker(err: Error): void {
    this.worker = null;
    this.workerReadyPromise = null;
    for (const pending of this.workerPending.values()) {
      pending.reject(err);
    }
    this.workerPending.clear();
  }

  private ensureWorker(): Promise<void> {
    if (this.worker && this.workerReadyPromise) {
      return this.workerReadyPromise;
    }

    this.workerReadyPromise = new Promise<void>((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", this.psScriptPath, "-Action", "worker"],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
      this.worker = child;
      let settled = false;

      const readyTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { child.kill(); } catch {}
          const err = new Error("PowerShell print worker startup timed out");
          this.resetWorker(err);
          reject(err);
        }
      }, 15000);

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: any;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (!settled && msg.ready) {
          settled = true;
          clearTimeout(readyTimer);
          resolve();
          return;
        }
        if (typeof msg.id === "number") {
          const pending = this.workerPending.get(msg.id);
          if (pending) {
            this.workerPending.delete(msg.id);
            if (msg.error) {
              pending.reject(new PrinterError(String(msg.error), "SPOOL_FAILED"));
            } else {
              pending.resolve(msg.result);
            }
          }
        }
      });

      child.on("error", (err) => {
        clearTimeout(readyTimer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.resetWorker(err);
      });

      child.on("exit", (code) => {
        clearTimeout(readyTimer);
        const err = new Error(`PowerShell print worker exited (code ${code ?? "null"})`);
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.resetWorker(err);
      });
    });

    return this.workerReadyPromise;
  }

  private runWorkerAction<T>(
    payload: { action: "list" | "status" | "print"; printerName?: string; payloadFile?: string },
    timeoutMs: number,
  ): Promise<T> {
    const task = this.workerQueue.then(async () => {
      await this.ensureWorker();
      const child = this.worker;
      if (!child || !child.stdin.writable) {
        throw new Error("PowerShell print worker stdin unavailable");
      }
      const id = this.workerNextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.workerPending.delete(id);
          try { child.kill(); } catch {}
          this.resetWorker(new Error("PowerShell print worker request timed out"));
          reject(new PrinterError("PowerShell print worker timed out", "SPOOL_FAILED"));
        }, timeoutMs);

        this.workerPending.set(id, {
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val as T);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });

        child.stdin.write(JSON.stringify({ id, ...payload }) + "\n");
      });
    });

    this.workerQueue = task.catch(() => {});
    return task;
  }

  private async runPowershellJson<T>(args: string[], timeoutMs = 10000): Promise<T> {
    if (process.platform !== "win32") {
      throw new PrinterError(
        `Windows spooler unavailable on ${process.platform} (set PRINT_DRY_RUN=true for simulation)`,
        "UNSUPPORTED_OS",
      );
    }

    try {
      return await this.runWorkerAction<T>(
        {
          action: (args[args.indexOf("-Action") + 1] as "list" | "status" | "print") || "status",
          printerName: args.includes("-PrinterName") ? args[args.indexOf("-PrinterName") + 1] : undefined,
          payloadFile: args.includes("-PayloadFile") ? args[args.indexOf("-PayloadFile") + 1] : undefined,
        },
        timeoutMs,
      );
    } catch (err) {
      if (err instanceof PrinterError) throw err;
      // Fall back to one-shot PowerShell invocation if persistent worker failed
    }

    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", this.psScriptPath, ...args],
      { timeout: timeoutMs, windowsHide: true },
    );

    const text = (stdout || "").trim();
    if (!text) {
      throw new PrinterError(stderr?.trim() || "PowerShell returned empty output", "SPOOL_FAILED");
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new PrinterError(`Unexpected winspool output: ${text.slice(0, 200)}`, "SPOOL_FAILED");
    }
  }

  async listPrinters(): Promise<DetectedPrinter[]> {
    if (this.dryRun) {
      return [
        {
          name: "EPSON TM-T82III Receipt (DRY RUN)",
          driverName: "EPSON Advanced Printer Driver",
          portName: "USB001",
          isDefault: true,
          workOffline: false,
          printerStatus: 3,
          usbConnected: true,
          online: true,
          reason: "Dry-run virtual 80mm thermal printer ready",
        },
      ];
    }

    const parsed = await this.runPowershellJson<DetectedPrinter[] | { printers?: DetectedPrinter[] }>([
      "-Action",
      "list",
    ]);
    return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.printers) ? parsed.printers : [];
  }

  async checkStatus(preferredPrinterName?: string): Promise<PrinterStatusResult> {
    if (this.dryRun) {
      return {
        online: true,
        reason: "Dry-run simulation printer online",
        printerName: preferredPrinterName || "EPSON TM-T82III Receipt (DRY RUN)",
        portName: "USB001",
      };
    }

    try {
      const args = ["-Action", "status"];
      if (preferredPrinterName && preferredPrinterName.trim()) {
        args.push("-PrinterName", preferredPrinterName.trim());
      }
      const res = await this.runPowershellJson<{
        online: boolean;
        reason?: string;
        printerName?: string;
        portName?: string | null;
      }>(args, 8000);

      return {
        online: Boolean(res.online),
        reason: res.reason || (res.online ? "Printer ready" : "Printer offline"),
        printerName: res.printerName || preferredPrinterName || "Unconfigured",
        portName: res.portName ?? null,
      };
    } catch (err: any) {
      return {
        online: false,
        reason: err?.message || "Failed to query Windows print spooler",
        printerName: preferredPrinterName || "Unavailable",
        portName: null,
      };
    }
  }

  async sendRawBytes(preferredPrinterName: string | undefined, rawBytes: Buffer): Promise<{ printerName: string }> {
    const targetPrinter =
      preferredPrinterName && preferredPrinterName.trim()
        ? preferredPrinterName.trim()
        : undefined;

    if (this.dryRun) {
      const name = targetPrinter || "EPSON TM-T82III Receipt (DRY RUN)";
      this.logger.info("Dry-run print submission simulated", {
        printerName: name,
        bytes: rawBytes.length,
      });
      return { printerName: name };
    }

    const tempFile = path.join(
      os.tmpdir(),
      `localcafe-escpos-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.bin`,
    );

    try {
      fs.writeFileSync(tempFile, rawBytes);
      const args = ["-Action", "print", "-PayloadFile", tempFile];
      if (targetPrinter) {
        args.push("-PrinterName", targetPrinter);
      }
      const res = await this.runPowershellJson<{
        ok?: boolean;
        error?: string;
        printerName?: string;
      }>(args, 25000);

      if (!res.ok) {
        const msg = res.error || "Windows spooler rejected ESC/POS payload";
        const code = /offline|disconnected|paused|paper/i.test(msg)
          ? "OFFLINE"
          : /not found/i.test(msg)
          ? "NO_PRINTER"
          : "SPOOL_FAILED";
        throw new PrinterError(msg, code);
      }

      return { printerName: res.printerName || targetPrinter || "Default Printer" };
    } finally {
      try {
        if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
      } catch {
        // Non-fatal temp cleanup error
      }
    }
  }
}
