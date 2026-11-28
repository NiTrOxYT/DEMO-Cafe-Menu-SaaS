import path from "path";
import { loadConfig } from "./config.js";
import { AgentLogger } from "./logger.js";
import { WindowsThermalPrinter } from "./printer.js";
import { formatCalibrationReceipt, formatTestReceipt } from "./escpos-formatter.js";
import { BackendApiClient } from "./api-client.js";
import { PrintAgentDaemon } from "./agent.js";

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const cliConfigPath = getArgValue(args, "--config");
  const isListPrinters = args.includes("--list-printers");
  const isTestPrint = args.includes("--test-print");
  const isCalibrate = args.includes("--calibrate");
  const isDiagnose = args.includes("--diagnose");

  const config = loadConfig({
    cliPath: cliConfigPath,
    allowIncomplete: isListPrinters || isTestPrint || isCalibrate,
  });

  const logger = new AgentLogger({
    logDir: path.join(config.baseDir, "logs"),
    level: config.logLevel,
    secrets: [config.agentToken],
  });
  const printer = new WindowsThermalPrinter(config.baseDir, logger);

  if (isListPrinters) {
    const printers = await printer.listPrinters();
    console.log(JSON.stringify({ printers }, null, 2));
    return;
  }

  if (isCalibrate) {
    const explicitPrinter = getArgValue(args, "--printer") || config.printerName || undefined;
    const colsArg = Number(getArgValue(args, "--columns")) || config.columns;
    const leftDotsArg = Number(getArgValue(args, "--left-dots") ?? config.leftMarginDots);
    const fontArg = (getArgValue(args, "--font") || config.font).toUpperCase() === "B" ? "B" : "A";
    const paperArg: 80 | 58 = Number(getArgValue(args, "--paper")) === 58 ? 58 : config.paperWidth;

    const formatted = formatCalibrationReceipt(
      {
        cafeName: "Kusum Kunja Cafe",
        printerName: explicitPrinter || "Windows Default",
      },
      {
        paperWidth: paperArg,
        printableWidthMm: paperArg === 58 ? 48 : config.printableWidthMm,
        columns: colsArg,
        font: fontArg,
        leftMarginDots: leftDotsArg,
        printableWidthDots: config.printableWidthDots,
        horizontalOffsetMm: config.horizontalOffsetMm,
        marginLeft: config.marginLeft,
        characterEncoding: config.characterEncoding,
        cutEnabled: config.cutEnabled,
      },
    );

    console.log("\n--- 80mm Calibration Ruler Preview ---\n" + formatted.previewText + "\n-------------------------------------\n");
    const result = await printer.sendRawBytes(explicitPrinter, formatted.bytes);
    console.log(`Calibration sheet sent to printer: ${result.printerName}`);
    return;
  }

  if (isTestPrint) {
    const explicitPrinter = getArgValue(args, "--printer") || config.printerName || undefined;
    const formatted = formatTestReceipt(
      {
        cafeName: "Kusum Kunja Cafe",
        printerName: explicitPrinter || "Windows Default",
        agentLabel: config.agentId || "Local CLI Test",
        paperWidth: config.paperWidth,
        columns: config.columns,
        createdAt: new Date(),
      },
      {
        paperWidth: config.paperWidth,
        printableWidthMm: config.printableWidthMm,
        columns: config.columns,
        font: config.font,
        leftMarginDots: config.leftMarginDots,
        printableWidthDots: config.printableWidthDots,
        marginLeft: config.marginLeft,
        characterEncoding: config.characterEncoding,
        cutEnabled: config.cutEnabled,
      },
    );

    console.log("\n--- 80mm Receipt Preview ---\n" + formatted.previewText + "\n----------------------------\n");
    const result = await printer.sendRawBytes(explicitPrinter, formatted.bytes);
    console.log(`Test receipt sent successfully to printer: ${result.printerName}`);
    return;
  }

  if (isDiagnose) {
    const printers = await printer.listPrinters().catch((e: any) => [{ error: e?.message || String(e) }]);
    const status = await printer.checkStatus(config.printerName || undefined);
    let backendStatus: Record<string, unknown> = { ok: false };

    if (config.backendUrl && config.agentId && config.agentToken) {
      try {
        const api = new BackendApiClient(config);
        const hb = await api.heartbeat(status);
        backendStatus = { ok: true, settings: hb.settings || null, pendingCount: hb.pendingCount ?? 0 };
      } catch (err: any) {
        backendStatus = { ok: false, error: err?.message || String(err) };
      }
    } else {
      backendStatus = { ok: false, error: "Incomplete backend credentials in config.json" };
    }

    console.log(
      JSON.stringify(
        {
          platform: process.platform,
          nodeVersion: process.version,
          configPath: config.configPath,
          backendUrl: config.backendUrl,
          agentId: config.agentId,
          configuredPrinter: config.printerName || "(Windows Default)",
          printerStatus: status,
          detectedPrinters: printers,
          backendConnection: backendStatus,
        },
        null,
        2,
      ),
    );
    return;
  }

  const daemon = new PrintAgentDaemon(config);
  const shutdown = async (signal: string) => {
    await daemon.stop(signal);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGHUP", () => void shutdown("SIGHUP"));

  await daemon.start();
}

main().catch((err) => {
  console.error("[FATAL]", err?.message || err);
  process.exit(1);
});
