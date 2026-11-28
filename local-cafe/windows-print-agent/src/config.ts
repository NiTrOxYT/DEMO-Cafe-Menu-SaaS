import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

export type CharacterEncoding = "cp437" | "ascii" | "utf8";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface AgentConfig {
  backendUrl: string;
  agentId: string;
  agentToken: string;
  printerName: string;
  paperWidth: 80 | 58;
  printableWidthMm: number;
  columns: number;
  font: "A" | "B";
  leftMarginDots: number;
  printableWidthDots: number;
  horizontalOffsetMm: number;
  marginLeft: number;
  characterEncoding: CharacterEncoding;
  cutEnabled: boolean;
  pollingIntervalMs: number;
  heartbeatIntervalMs: number;
  maxRetries: number;
  logLevel: LogLevel;
  agentVersion: string;
  baseDir: string;
  configPath: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const AGENT_ROOT_DIR = path.resolve(__dirname, "..");

export function resolveConfigPath(cliPath?: string): string {
  const candidate =
    cliPath ||
    process.env.PRINT_AGENT_CONFIG ||
    path.join(AGENT_ROOT_DIR, "config", "config.json");
  return path.resolve(candidate);
}

export function loadConfig(options: { cliPath?: string; allowIncomplete?: boolean } = {}): AgentConfig {
  const configPath = resolveConfigPath(options.cliPath);
  let fileJson: Record<string, any> = {};

  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8");
    try {
      fileJson = JSON.parse(raw);
    } catch (err: any) {
      throw new Error(`Invalid JSON in config file (${configPath}): ${err?.message || err}`);
    }
  } else if (!options.allowIncomplete) {
    throw new Error(
      `Config file not found at ${configPath}. Copy config/config.example.json to config/config.json and paste credentials from Admin -> Printer Management.`,
    );
  }

  const backendUrl = String(process.env.PRINT_AGENT_BACKEND_URL || fileJson.backendUrl || "")
    .trim()
    .replace(/\/+$/, "");
  const agentId = String(process.env.PRINT_AGENT_ID || fileJson.agentId || "").trim();
  const agentToken = String(process.env.PRINT_AGENT_TOKEN || fileJson.agentToken || "").trim();
  const printerName = String(process.env.PRINT_AGENT_PRINTER || fileJson.printerName || "").trim();

  const paperWidth: 80 | 58 = Number(fileJson.paperWidth) === 58 ? 58 : 80;
  const printableWidthMm = Math.min(
    80,
    Math.max(40, Number(fileJson.printableWidthMm) || (paperWidth === 58 ? 48 : 72)),
  );
  const defaultCols = paperWidth === 58 ? 32 : 48;
  const columns = Math.min(64, Math.max(24, Number(fileJson.columns) || defaultCols));
  const font: "A" | "B" = String(fileJson.font || "A").toUpperCase() === "B" ? "B" : "A";
  const leftMarginDots = Math.min(240, Math.max(0, Math.round(Number(fileJson.leftMarginDots ?? 0))));
  const printableWidthDots = Math.min(
    640,
    Math.max(0, Math.round(Number(fileJson.printableWidthDots ?? 0))),
  );
  const rawOffset = fileJson.horizontalOffsetMm;
  const horizontalOffsetMm =
    rawOffset !== undefined && rawOffset !== null && !Number.isNaN(Number(rawOffset))
      ? Math.min(15, Math.max(-15, Math.round(Number(rawOffset) * 10) / 10))
      : 0;
  const marginLeft = Math.min(8, Math.max(0, Number(fileJson.marginLeft) || 0));

  const rawEnc = String(fileJson.characterEncoding || "cp437").toLowerCase();
  const characterEncoding: CharacterEncoding =
    rawEnc === "utf8" || rawEnc === "ascii" ? rawEnc : "cp437";

  const cutEnabled = fileJson.cutEnabled !== false;
  const pollingIntervalMs = Math.max(1000, Number(fileJson.pollingIntervalMs) || 3000);
  const heartbeatIntervalMs = Math.max(5000, Number(fileJson.heartbeatIntervalMs) || 15000);
  const maxRetries = Math.min(20, Math.max(0, Number(fileJson.maxRetries ?? 5)));

  const rawLogLevel = String(process.env.PRINT_AGENT_LOG_LEVEL || fileJson.logLevel || "info").toLowerCase();
  const logLevel: LogLevel =
    rawLogLevel === "debug" || rawLogLevel === "warn" || rawLogLevel === "error"
      ? rawLogLevel
      : "info";

  if (!options.allowIncomplete) {
    if (!backendUrl || backendUrl.includes("YOUR_BACKEND_DOMAIN")) {
      throw new Error("config.backendUrl must be set to your live backend URL (e.g. https://menu.theaveniq.site).");
    }
    if (!agentId) {
      throw new Error("config.agentId is empty. Generate credentials in Admin -> Printer Management.");
    }
    if (!agentToken) {
      throw new Error("config.agentToken is empty. Generate credentials in Admin -> Printer Management.");
    }
  }

  return {
    backendUrl,
    agentId,
    agentToken,
    printerName,
    paperWidth,
    printableWidthMm,
    columns,
    font,
    leftMarginDots,
    printableWidthDots,
    horizontalOffsetMm,
    marginLeft,
    characterEncoding,
    cutEnabled,
    pollingIntervalMs,
    heartbeatIntervalMs,
    maxRetries,
    logLevel,
    agentVersion: "1.0.0",
    baseDir: AGENT_ROOT_DIR,
    configPath,
  };
}
