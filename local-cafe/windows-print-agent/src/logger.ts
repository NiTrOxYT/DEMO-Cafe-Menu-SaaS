import fs from "fs";
import path from "path";
import type { LogLevel } from "./config.js";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|cookie)/i;

function sanitizeValue(val: unknown, secrets: string[]): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    let out = val.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
    for (const s of secrets) {
      if (s && s.length >= 6 && out.includes(s)) {
        out = out.split(s).join("[REDACTED]");
      }
    }
    return out;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item, secrets));
  }
  if (typeof val === "object") {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = "[REDACTED]";
      } else {
        clean[k] = sanitizeValue(v, secrets);
      }
    }
    return clean;
  }
  return val;
}

export class AgentLogger {
  private readonly logDir: string;
  private readonly minPriority: number;
  private readonly secrets: string[];

  constructor(options: { logDir: string; level?: LogLevel; secrets?: string[] }) {
    this.logDir = options.logDir;
    this.minPriority = LEVEL_PRIORITY[options.level || "info"] ?? 20;
    this.secrets = (options.secrets || []).filter(Boolean);
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  private write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_PRIORITY[level] < this.minPriority) return;

    const timestamp = new Date().toISOString();
    const safeMessage = String(sanitizeValue(message, this.secrets));
    const safeMeta = meta ? (sanitizeValue(meta, this.secrets) as Record<string, unknown>) : undefined;

    const entry: Record<string, unknown> = {
      ts: timestamp,
      level,
      msg: safeMessage,
      ...(safeMeta ? { meta: safeMeta } : {}),
    };

    const consoleLine = `[${timestamp}] [${level.toUpperCase()}] ${safeMessage}${
      safeMeta ? ` ${JSON.stringify(safeMeta)}` : ""
    }`;

    if (level === "error") {
      console.error(consoleLine);
    } else if (level === "warn") {
      console.warn(consoleLine);
    } else {
      console.log(consoleLine);
    }

    try {
      const dateStamp = timestamp.slice(0, 10);
      const logFile = path.join(this.logDir, `agent-${dateStamp}.log`);
      fs.appendFileSync(logFile, JSON.stringify(entry) + "\n", "utf8");
    } catch {
      // Never crash the agent on log file rotation write errors
    }
  }

  debug(msg: string, meta?: Record<string, unknown>) {
    this.write("debug", msg, meta);
  }
  info(msg: string, meta?: Record<string, unknown>) {
    this.write("info", msg, meta);
  }
  warn(msg: string, meta?: Record<string, unknown>) {
    this.write("warn", msg, meta);
  }
  error(msg: string, meta?: Record<string, unknown>) {
    this.write("error", msg, meta);
  }
}
