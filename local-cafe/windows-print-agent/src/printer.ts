import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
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

  constructor(
    baseDir: string,
    private readonly logger: AgentLogger,
    options: { dryRun?: boolean } = {},
  ) {
    this.psScriptPath = path.join(baseDir, "scripts", "winspool.ps1");
    this.dryRun = options.dryRun ?? process.env.PRINT_DRY_RUN === "true";
  }

  private async runPowershellJson<T>(args: string[], timeoutMs = 10000): Promise<T> {
    if (process.platform !== "win32") {
      throw new PrinterError(
        `Windows spooler unavailable on ${process.platform} (set PRINT_DRY_RUN=true for simulation)`,
        "UNSUPPORTED_OS",
      );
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
    const status = await this.checkStatus(preferredPrinterName);
    if (!status.online) {
      throw new PrinterError(
        `Printer offline (${status.printerName}): ${status.reason}`,
        "OFFLINE",
      );
    }

    const targetPrinter =
      preferredPrinterName && preferredPrinterName.trim()
        ? preferredPrinterName.trim()
        : status.printerName;

    if (!targetPrinter || targetPrinter === "Unconfigured" || targetPrinter === "Unavailable") {
      throw new PrinterError("No Windows thermal printer configured or detected.", "NO_PRINTER");
    }

    if (this.dryRun) {
      this.logger.info("Dry-run print submission simulated", {
        printerName: targetPrinter,
        bytes: rawBytes.length,
      });
      return { printerName: targetPrinter };
    }

    const tempFile = path.join(
      os.tmpdir(),
      `localcafe-escpos-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.bin`,
    );

    try {
      fs.writeFileSync(tempFile, rawBytes);
      const res = await this.runPowershellJson<{
        ok?: boolean;
        error?: string;
        printerName?: string;
      }>(["-Action", "print", "-PrinterName", targetPrinter, "-PayloadFile", tempFile], 15000);

      if (!res.ok) {
        throw new PrinterError(res.error || "Windows spooler rejected ESC/POS payload", "SPOOL_FAILED");
      }

      return { printerName: res.printerName || targetPrinter };
    } finally {
      try {
        if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
      } catch {
        // Non-fatal temp cleanup error
      }
    }
  }
}
