import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env file in printer-service/ if present (zero-dependency parser)
function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(__dirname, ".env"));

const PORT = parseInt(process.env.PRINTER_SERVICE_PORT || "9105", 10);
const HOST = process.env.PRINTER_SERVICE_HOST || "0.0.0.0";
const AUTH_TOKEN = process.env.PRINTER_SERVICE_TOKEN || "";
const DRIVER = (process.env.PRINTER_DRIVER || (process.platform === "win32" ? "windows" : "mock")).toLowerCase();
const PRINTER_NAME = process.env.PRINTER_NAME || "auto";
const TCP_HOST = process.env.PRINTER_TCP_HOST || "127.0.0.1";
const TCP_PORT = parseInt(process.env.PRINTER_TCP_PORT || "9100", 10);
const MAX_AUTO_RETRIES = Math.max(0, parseInt(process.env.PRINTER_MAX_RETRIES || "3", 10));
const RETRY_BASE_DELAY_MS = Math.max(200, parseInt(process.env.PRINTER_RETRY_DELAY_MS || "1500", 10));
const DATA_DIR = path.resolve(process.env.PRINTER_DATA_DIR || path.join(__dirname, "data"));
const QUEUE_FILE = path.join(DATA_DIR, "queue.json");
const LOG_FILE = path.join(DATA_DIR, "logs.jsonl");
const MOCK_OUTPUT_DIR = path.join(DATA_DIR, "mock-output");

fs.mkdirSync(DATA_DIR, { recursive: true });
if (DRIVER === "mock") {
  fs.mkdirSync(MOCK_OUTPUT_DIR, { recursive: true });
}

let mockPrinterOnline = process.env.MOCK_PRINTER_ONLINE !== "false";

function appendLog(level, event, details = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...details,
  };
  try {
    fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n", "utf8");
  } catch (err) {
    console.error("[PrinterService] Failed writing log:", err);
  }
  console.log(`[${entry.timestamp}] [${level}] ${event}`, Object.keys(details).length ? JSON.stringify(details) : "");
}

function loadQueueState() {
  if (!fs.existsSync(QUEUE_FILE)) {
    return { jobs: [] };
  }
  try {
    const raw = fs.readFileSync(QUEUE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.jobs) ? parsed : { jobs: [] };
  } catch (err) {
    appendLog("ERROR", "QUEUE_LOAD_FAILED", { error: err.message });
    return { jobs: [] };
  }
}

function saveQueueState(state) {
  const tmpFile = `${QUEUE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpFile, QUEUE_FILE);
}

const state = loadQueueState();

// On startup, recover any interrupted PROCESSING jobs back to PENDING so they survive restarts
let recoveredCount = 0;
for (const job of state.jobs) {
  if (job.status === "PROCESSING") {
    job.status = "PENDING";
    job.updatedAt = new Date().toISOString();
    recoveredCount++;
  }
}
if (recoveredCount > 0) {
  saveQueueState(state);
  appendLog("INFO", "JOBS_RECOVERED_ON_STARTUP", { recoveredCount });
}

function verifyAuth(req) {
  if (!AUTH_TOKEN) return true; // shortcut: open if token intentionally unset in local dev
  const authHeader = String(req.headers.authorization || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerToken = String(req.headers["x-printer-token"] || "").trim();
  const provided = bearer || headerToken;
  if (!provided) return false;

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(AUTH_TOKEN, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function runWinspool(action, extraArgs = []) {
  const scriptPath = path.join(__dirname, "winspool.ps1");
  const args = [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-Action",
    action,
    ...extraArgs,
  ];
  const { stdout } = await execFileAsync("powershell.exe", args, {
    timeout: 15000,
    windowsHide: true,
  });
  return JSON.parse(stdout.trim() || "{}");
}

async function checkPrinterStatus(requestedName) {
  const targetName = requestedName || PRINTER_NAME;
  if (DRIVER === "mock") {
    return {
      online: mockPrinterOnline,
      reason: mockPrinterOnline ? "Mock 80mm thermal printer ready" : "Mock USB printer disconnected",
      printerName: targetName === "auto" ? "Mock-USB-80mm-Thermal" : targetName,
      driver: "mock",
    };
  }

  if (DRIVER === "tcp") {
    return await new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const done = (online, reason) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ online, reason, printerName: `TCP:${TCP_HOST}:${TCP_PORT}`, driver: "tcp" });
      };
      socket.setTimeout(2500);
      socket.once("connect", () => done(true, "TCP thermal printer reachable"));
      socket.once("timeout", () => done(false, `Timed out connecting to ${TCP_HOST}:${TCP_PORT}`));
      socket.once("error", (err) => done(false, err.message));
      socket.connect(TCP_PORT, TCP_HOST);
    });
  }

  // Default: Windows USB printer via winspool.drv + USBPRINT PnP status
  try {
    const status = await runWinspool("status", ["-PrinterName", targetName]);
    return { ...status, driver: "windows" };
  } catch (err) {
    return {
      online: false,
      reason: err.stderr || err.message || "Unable to query Windows printer",
      printerName: targetName,
      driver: "windows",
    };
  }
}

async function listAvailablePrinters() {
  if (DRIVER === "mock") {
    return [
      {
        name: "Mock-USB-80mm-Thermal",
        portName: "USB001",
        driverName: "Mock ESC/POS 80mm",
        isDefault: true,
        online: mockPrinterOnline,
        reason: mockPrinterOnline ? "Ready" : "Disconnected",
      },
    ];
  }
  if (DRIVER === "tcp") {
    const st = await checkPrinterStatus();
    return [
      {
        name: st.printerName,
        portName: `${TCP_HOST}:${TCP_PORT}`,
        driverName: "RAW TCP/9100",
        isDefault: true,
        online: st.online,
        reason: st.reason,
      },
    ];
  }
  const res = await runWinspool("list");
  return res.printers || [];
}

async function writeRawEscPos(job) {
  const rawBuffer = Buffer.from(job.escposBase64, "base64");
  if (rawBuffer.length === 0) {
    throw new Error("Empty ESC/POS payload");
  }

  if (DRIVER === "mock") {
    if (!mockPrinterOnline) {
      throw new Error("USB thermal printer is disconnected (mock offline)");
    }
    const baseName = `${job.jobId}_${job.printType}_${Date.now()}`;
    fs.writeFileSync(path.join(MOCK_OUTPUT_DIR, `${baseName}.bin`), rawBuffer);
    if (job.previewText) {
      fs.writeFileSync(path.join(MOCK_OUTPUT_DIR, `${baseName}.txt`), job.previewText, "utf8");
    }
    return { printerName: "Mock-USB-80mm-Thermal", bytesWritten: rawBuffer.length };
  }

  if (DRIVER === "tcp") {
    return await new Promise((resolve, reject) => {
      const socket = new net.Socket();
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(err);
      };
      socket.setTimeout(5000);
      socket.once("error", fail);
      socket.once("timeout", () => fail(new Error(`TCP print timeout (${TCP_HOST}:${TCP_PORT})`)));
      socket.connect(TCP_PORT, TCP_HOST, () => {
        socket.write(rawBuffer, (err) => {
          if (err) return fail(err);
          socket.end(() => {
            if (settled) return;
            settled = true;
            resolve({ printerName: `TCP:${TCP_HOST}:${TCP_PORT}`, bytesWritten: rawBuffer.length });
          });
        });
      });
    });
  }

  // Windows USB RAW spooler
  const tmpBin = path.join(DATA_DIR, `job_${job.jobId}_${Date.now()}.bin`);
  fs.writeFileSync(tmpBin, rawBuffer);
  try {
    const targetName = job.printerName || PRINTER_NAME;
    const docName = `${job.printType}-${job.metadata?.ticketNumber || job.jobId}`;
    return await runWinspool("print", [
      "-PrinterName",
      targetName,
      "-PayloadFile",
      tmpBin,
      "-DocName",
      docName,
    ]);
  } finally {
    try {
      fs.unlinkSync(tmpBin);
    } catch {}
  }
}

let isProcessing = false;
let retryTimer = null;

function scheduleQueueRun(delayMs = 50) {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    processQueue().catch((err) => {
      appendLog("ERROR", "QUEUE_LOOP_ERROR", { error: err.message });
    });
  }, delayMs);
}

async function processQueue() {
  if (isProcessing) return;
  isProcessing = true;

  try {
    while (true) {
      const now = Date.now();
      const nextJob = state.jobs.find(
        (j) =>
          j.status === "PENDING" &&
          (!j.nextAttemptAt || new Date(j.nextAttemptAt).getTime() <= now)
      );

      if (!nextJob) {
        // Check if any PENDING jobs are waiting for backoff timer
        const delayedJob = state.jobs
          .filter((j) => j.status === "PENDING" && j.nextAttemptAt)
          .sort((a, b) => new Date(a.nextAttemptAt).getTime() - new Date(b.nextAttemptAt).getTime())[0];
        if (delayedJob) {
          const waitMs = Math.max(100, new Date(delayedJob.nextAttemptAt).getTime() - Date.now());
          scheduleQueueRun(waitMs);
        }
        break;
      }

      nextJob.status = "PROCESSING";
      nextJob.updatedAt = new Date().toISOString();
      saveQueueState(state);
      appendLog("INFO", "PRINTING", {
        jobId: nextJob.jobId,
        printType: nextJob.printType,
        attempt: nextJob.retryCount + 1,
      });

      try {
        const result = await writeRawEscPos(nextJob);
        nextJob.status = "PRINTED";
        nextJob.printerName = result.printerName || nextJob.printerName;
        nextJob.printedAt = new Date().toISOString();
        nextJob.updatedAt = nextJob.printedAt;
        nextJob.errorMessage = null;
        nextJob.nextAttemptAt = null;
        saveQueueState(state);

        appendLog("INFO", "PRINTED", {
          jobId: nextJob.jobId,
          printType: nextJob.printType,
          printerName: nextJob.printerName,
          bytesWritten: result.bytesWritten,
        });
      } catch (err) {
        const msg = err?.stderr?.trim() || err?.message || "Unknown printer failure";
        nextJob.retryCount = (nextJob.retryCount || 0) + 1;
        nextJob.errorMessage = msg;
        nextJob.updatedAt = new Date().toISOString();

        if (nextJob.retryCount <= MAX_AUTO_RETRIES) {
          const backoffMs = RETRY_BASE_DELAY_MS * Math.pow(2, nextJob.retryCount - 1);
          nextJob.status = "PENDING";
          nextJob.nextAttemptAt = new Date(Date.now() + backoffMs).toISOString();
          saveQueueState(state);
          appendLog("WARN", "RETRY_SCHEDULED", {
            jobId: nextJob.jobId,
            retryCount: nextJob.retryCount,
            maxAutoRetries: MAX_AUTO_RETRIES,
            backoffMs,
            error: msg,
          });
        } else {
          nextJob.status = "FAILED";
          nextJob.nextAttemptAt = null;
          saveQueueState(state);
          appendLog("ERROR", "FAILED", {
            jobId: nextJob.jobId,
            printType: nextJob.printType,
            retryCount: nextJob.retryCount,
            error: msg,
          });
        }
      }
    }
  } finally {
    isProcessing = false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;
  const method = req.method || "GET";

  try {
    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, { ok: true, service: "kusum-kunja-printer-service", driver: DRIVER });
      return;
    }

    if (!verifyAuth(req)) {
      sendJson(res, 401, { error: "Unauthorized printer service token" });
      return;
    }

    if (method === "GET" && pathname === "/status") {
      const printerStatus = await checkPrinterStatus();
      const pendingCount = state.jobs.filter((j) => j.status === "PENDING" || j.status === "PROCESSING").length;
      const failedCount = state.jobs.filter((j) => j.status === "FAILED").length;
      const printedCount = state.jobs.filter((j) => j.status === "PRINTED").length;
      sendJson(res, 200, {
        serviceOnline: true,
        driver: DRIVER,
        printer: printerStatus,
        queue: { pendingCount, failedCount, printedCount, totalJobs: state.jobs.length },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (method === "GET" && pathname === "/printers") {
      const printers = await listAvailablePrinters();
      sendJson(res, 200, { printers });
      return;
    }

    if (method === "POST" && pathname === "/print") {
      const body = await readJsonBody(req);
      const {
        jobId,
        idempotencyKey,
        printType,
        printerName,
        escposBase64,
        previewText,
        metadata,
        immediate,
      } = body || {};

      if (!escposBase64 || !printType) {
        sendJson(res, 400, { error: "escposBase64 and printType are required" });
        return;
      }

      // Duplicate protection by idempotencyKey or jobId
      const existing = state.jobs.find(
        (j) =>
          (idempotencyKey && j.idempotencyKey === idempotencyKey) ||
          (jobId !== undefined && jobId !== null && String(j.jobId) === String(jobId))
      );

      if (existing) {
        appendLog("INFO", "DUPLICATE_BLOCKED", {
          jobId: existing.jobId,
          idempotencyKey: existing.idempotencyKey,
          status: existing.status,
        });
        sendJson(res, 200, { job: existing, duplicatePrevented: true });
        return;
      }

      const nowIso = new Date().toISOString();
      const newJob = {
        jobId: jobId ?? `local_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        idempotencyKey: idempotencyKey || null,
        printType: String(printType),
        printerName: printerName || PRINTER_NAME,
        escposBase64: String(escposBase64),
        previewText: previewText ? String(previewText) : null,
        metadata: metadata || {},
        status: "PENDING",
        retryCount: 0,
        errorMessage: null,
        nextAttemptAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        printedAt: null,
      };

      state.jobs.push(newJob);
      saveQueueState(state);
      appendLog("INFO", "ENQUEUED", {
        jobId: newJob.jobId,
        printType: newJob.printType,
        idempotencyKey: newJob.idempotencyKey,
      });

      if (immediate !== false) {
        // Attempt first print pass immediately so caller gets synchronous success/progress
        await processQueue();
        const refreshed = state.jobs.find((j) => String(j.jobId) === String(newJob.jobId)) || newJob;
        sendJson(res, refreshed.status === "PRINTED" ? 200 : 202, { job: refreshed });
        return;
      }

      scheduleQueueRun(10);
      sendJson(res, 202, { job: newJob });
      return;
    }

    if (method === "GET" && pathname === "/jobs") {
      const statusFilter = urlObj.searchParams.get("status");
      const jobs = state.jobs
        .filter((j) => (!statusFilter ? true : j.status === statusFilter.toUpperCase()))
        .slice(-200)
        .reverse()
        .map(({ escposBase64, ...rest }) => rest);
      sendJson(res, 200, { jobs });
      return;
    }

    const jobMatch = pathname.match(/^\/jobs\/([^/]+)$/);
    if (method === "GET" && jobMatch) {
      const targetId = decodeURIComponent(jobMatch[1]);
      const job = state.jobs.find((j) => String(j.jobId) === targetId);
      if (!job) {
        sendJson(res, 404, { error: "Print job not found" });
        return;
      }
      const { escposBase64, ...summary } = job;
      sendJson(res, 200, { job: summary });
      return;
    }

    const retryMatch = pathname.match(/^\/jobs\/([^/]+)\/retry$/);
    if (method === "POST" && retryMatch) {
      const targetId = decodeURIComponent(retryMatch[1]);
      const job = state.jobs.find((j) => String(j.jobId) === targetId);
      if (!job) {
        sendJson(res, 404, { error: "Print job not found" });
        return;
      }
      if (job.status === "PRINTED") {
        sendJson(res, 200, { job, message: "Job already printed" });
        return;
      }
      job.status = "PENDING";
      job.retryCount = 0;
      job.nextAttemptAt = null;
      job.errorMessage = null;
      job.updatedAt = new Date().toISOString();
      saveQueueState(state);
      appendLog("INFO", "MANUAL_RETRY", { jobId: job.jobId, printType: job.printType });

      await processQueue();
      const refreshed = state.jobs.find((j) => String(j.jobId) === targetId) || job;
      sendJson(res, refreshed.status === "PRINTED" ? 200 : 202, { job: refreshed });
      return;
    }

    if (method === "POST" && pathname === "/jobs/retry-failed") {
      const failedJobs = state.jobs.filter((j) => j.status === "FAILED");
      for (const job of failedJobs) {
        job.status = "PENDING";
        job.retryCount = 0;
        job.nextAttemptAt = null;
        job.errorMessage = null;
        job.updatedAt = new Date().toISOString();
      }
      if (failedJobs.length > 0) {
        saveQueueState(state);
        appendLog("INFO", "MANUAL_RETRY_ALL_FAILED", { count: failedJobs.length });
        await processQueue();
      }
      sendJson(res, 200, {
        retriedCount: failedJobs.length,
        jobs: failedJobs.map(({ escposBase64, ...rest }) => rest),
      });
      return;
    }

    if (method === "GET" && pathname === "/logs") {
      const limit = Math.min(500, Math.max(1, parseInt(urlObj.searchParams.get("limit") || "100", 10)));
      if (!fs.existsSync(LOG_FILE)) {
        sendJson(res, 200, { logs: [] });
        return;
      }
      const lines = fs.readFileSync(LOG_FILE, "utf8").trim().split("\n").filter(Boolean);
      const logs = lines.slice(-limit).reverse().map((line) => {
        try { return JSON.parse(line); } catch { return { raw: line }; }
      });
      sendJson(res, 200, { logs });
      return;
    }

    // Mock-driver test control endpoint (only active when DRIVER === "mock")
    if (DRIVER === "mock" && method === "POST" && pathname === "/mock/printer") {
      const body = await readJsonBody(req);
      if (typeof body?.online === "boolean") {
        mockPrinterOnline = body.online;
        appendLog("INFO", "MOCK_PRINTER_STATE_CHANGED", { online: mockPrinterOnline });
      }
      sendJson(res, 200, { online: mockPrinterOnline });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    appendLog("ERROR", "HTTP_REQUEST_ERROR", { pathname, error: err.message });
    sendJson(res, 500, { error: err.message || "Internal printer service error" });
  }
});

server.listen(PORT, HOST, () => {
  appendLog("INFO", "SERVICE_STARTED", {
    host: HOST,
    port: PORT,
    driver: DRIVER,
    printerName: PRINTER_NAME,
    authEnabled: Boolean(AUTH_TOKEN),
  });
  // Process any pending jobs loaded from disk on startup
  if (state.jobs.some((j) => j.status === "PENDING")) {
    scheduleQueueRun(200);
  }
});

function shutdown(signal) {
  appendLog("INFO", "SERVICE_STOPPING", { signal });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
