import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { AgentLogger } from "../src/logger.js";
import { RetryManager } from "../src/retry-manager.js";
import { JobProcessor } from "../src/job-processor.js";
import {
  formatCalibrationReceipt,
  formatCustomerBill,
  formatKitchenTicket,
  formatTestReceipt,
} from "../src/escpos-formatter.js";
import type { AgentConfig } from "../src/config.js";
import type { BackendApiClient, ClaimedPrintJob } from "../src/api-client.js";
import { PrinterError, type WindowsThermalPrinter } from "../src/printer.js";

function makeTempConfig(baseDir: string): AgentConfig {
  return {
    backendUrl: "https://menu.theaveniq.site",
    agentId: "win-agent-test01",
    agentToken: "super-secret-agent-token-xyz",
    printerName: "EPSON TM-T82III",
    paperWidth: 80,
    columns: 42,
    marginLeft: 0,
    characterEncoding: "cp437",
    cutEnabled: true,
    pollingIntervalMs: 3000,
    heartbeatIntervalMs: 15000,
    maxRetries: 3,
    logLevel: "info",
    agentVersion: "1.0.0",
    baseDir,
    configPath: path.join(baseDir, "config.json"),
  };
}

test("ESC/POS Kitchen Ticket excludes prices, keeps bold items, feeds before cut", () => {
  const result = formatKitchenTicket(
    {
      cafeName: "Kusum Kunja Cafe",
      kotNumber: "KOT-00012",
      orderNumber: 42,
      tableNumber: "T-05",
      items: [
        {
          itemName: "Paneer Tikka Sandwich",
          quantity: 2,
          variations: ["Extra Cheese"],
          specialInstructions: "Less spicy",
        },
      ],
      customerNotes: "No onion please",
    },
    { columns: 42, marginLeft: 0, characterEncoding: "cp437", cutEnabled: true },
  );

  assert.ok(result.previewText.includes("KITCHEN ORDER TICKET"));
  assert.ok(result.previewText.includes("Paneer Tikka Sandwich"));
  assert.ok(result.previewText.includes("x2"));
  assert.ok(result.previewText.includes("+ Extra Cheese"));
  assert.ok(result.previewText.includes("* Instr: Less spicy"));
  assert.ok(result.previewText.includes("No onion please"));
  assert.ok(!result.previewText.includes("Rs."));

  // Verify no GS L / GS W (POS80 prints unconsumed arg bytes) & feed BEFORE cut
  assert.ok(!result.bytes.includes(Buffer.from([0x1d, 0x4c])));
  assert.ok(!result.bytes.includes(Buffer.from([0x1d, 0x57])));
  const feedIdx = result.bytes.indexOf(Buffer.from([0x1b, 0x64, 0x04]));
  const cutIdx = result.bytes.indexOf(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  assert.ok(feedIdx > 0);
  assert.ok(cutIdx > feedIdx);
  for (const l of result.previewText.split("\n")) {
    assert.ok(l.length <= 42, `KOT line exceeded 42 cols: "${l}" (${l.length})`);
  }
});

test("ESC/POS Calibration sheet prints boundary markers, rulers, and 40/42/48 col lines", () => {
  const cal = formatCalibrationReceipt(
    { cafeName: "Kusum Kunja Cafe", printerName: "EPSON TM-T82III" },
    { columns: 42, marginLeft: 0, characterEncoding: "cp437", cutEnabled: true },
  );
  assert.ok(cal.previewText.includes("[L]"));
  assert.ok(cal.previewText.includes("[R]"));
  assert.ok(cal.previewText.includes("|40"));
  assert.ok(cal.previewText.includes("|42"));
  assert.ok(cal.previewText.includes("|48"));
  assert.ok(cal.previewText.includes("CENTER ALIGNED"));
});

test("ESC/POS Customer Bill includes totals, taxes, discounts and ASCII rupee formatting", () => {
  const result = formatCustomerBill(
    {
      cafeName: "Kusum Kunja Cafe",
      cafeAddress: "MG Road, Gangtok",
      gstin: "11ABCDE1234F1Z5",
      invoiceNumber: "INV-00088",
      tableNumber: "3",
      sessionId: 19,
      items: [
        { itemName: "Cappuccino ₹", quantity: 2, unitPrice: 140, lineTotal: 280 },
      ],
      subtotal: 280,
      discountAmount: 30,
      promoCodes: ["WELCOME"],
      taxAmount: 12.5,
      grandTotal: 262.5,
      paymentStatus: "paid",
      paymentMethod: "UPI",
    },
    { columns: 42, marginLeft: 0, characterEncoding: "cp437", cutEnabled: true },
  );

  assert.ok(result.previewText.includes("INV-00088"));
  assert.ok(result.previewText.includes("ITEM"));
  assert.ok(result.previewText.includes("RATE"));
  assert.ok(result.previewText.includes("GRAND TOTAL"));
  assert.ok(result.previewText.includes("Rs.262.50"));
  assert.ok(result.previewText.includes("Payment (UPI)"));
  assert.ok(!result.previewText.includes("\u20B9"), "₹ should normalize cleanly to Rs. for CP437");
  for (const l of result.previewText.split("\n")) {
    assert.ok(l.length <= 42, `Bill line exceeded 42 cols: "${l}" (${l.length})`);
  }
});

test("ESC/POS Test Receipt honors cutEnabled=false and marginLeft", () => {
  const result = formatTestReceipt(
    { cafeName: "Kusum Kunja Cafe", paperWidth: 58, columns: 32 },
    { columns: 32, marginLeft: 2, characterEncoding: "cp437", cutEnabled: false },
  );
  const cutIdx = result.bytes.indexOf(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  assert.equal(cutIdx, -1);
  assert.ok(result.previewText.split("\n").every((line) => line === "" || line.startsWith("  ")));
});

test("JobProcessor prefers canonical backend escposPayload when present", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-escpos-"));
  try {
    const cfg = makeTempConfig(tmpDir);
    const logDir = path.join(tmpDir, "logs");
    const logger = new AgentLogger({ logDir, level: "error", secrets: [cfg.agentToken] });
    const retryManager = new RetryManager(logDir, cfg.maxRetries, 10, 100);
    const processor = new JobProcessor(cfg, {} as BackendApiClient, {} as WindowsThermalPrinter, retryManager, logger);
    const canonical = Buffer.from("CANONICAL_ESCPOS_BYTES", "utf8");
    const out = processor.buildEscPosPayload({
      id: 404,
      idempotencyKey: "kot-404",
      printType: "KOT",
      isReprint: false,
      orderId: 1,
      sessionId: 1,
      tableNumber: "1",
      printerName: null,
      retryCount: 0,
      escposPayload: canonical.toString("base64"),
      previewText: "PREVIEW",
      payloadJson: { type: "KITCHEN_TICKET", kotNumber: "KOT-1", items: [{ itemName: "Tea", quantity: 1 }] },
      createdAt: new Date().toISOString(),
    });
    assert.deepEqual(out, canonical);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AgentLogger never logs agentToken or Bearer secrets", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-log-"));
  try {
    const secret = "top-secret-agent-token-987654";
    const logger = new AgentLogger({ logDir: tmpDir, level: "info", secrets: [secret] });
    logger.info("Connecting with Bearer " + secret, { agentToken: secret, token: secret });

    const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith(".log"));
    assert.equal(files.length, 1);
    const content = fs.readFileSync(path.join(tmpDir, files[0]), "utf8");
    assert.ok(!content.includes(secret));
    assert.ok(content.includes("[REDACTED]"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Duplicate job delivery is skipped cleanly via idempotency cache without double printing", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-dup-"));
  try {
    const cfg = makeTempConfig(tmpDir);
    const logDir = path.join(tmpDir, "logs");
    const logger = new AgentLogger({ logDir, level: "error", secrets: [cfg.agentToken] });
    const retryManager = new RetryManager(logDir, cfg.maxRetries, 10, 100);

    let spoolCalls = 0;
    const statusReports: any[] = [];
    const mockPrinter = {
      sendRawBytes: async () => {
        spoolCalls += 1;
        return { printerName: "EPSON TM-T82III" };
      },
    } as unknown as WindowsThermalPrinter;

    const mockApi = {
      reportJobStatus: async (jobId: number, payload: any) => {
        statusReports.push({ jobId, payload });
      },
    } as unknown as BackendApiClient;

    const processor = new JobProcessor(cfg, mockApi, mockPrinter, retryManager, logger);
    const job: ClaimedPrintJob = {
      id: 101,
      idempotencyKey: "kot-orig-55",
      printType: "KOT",
      isReprint: false,
      orderId: 9,
      sessionId: 4,
      tableNumber: "2",
      printerName: "EPSON TM-T82III",
      retryCount: 0,
      escposPayload: null,
      previewText: null,
      payloadJson: {
        type: "KITCHEN_TICKET",
        kotNumber: "KOT-00055",
        orderNumber: 9,
        tableNumber: "2",
        items: [{ itemName: "Latte", quantity: 1 }],
      },
      createdAt: new Date().toISOString(),
    };

    await processor.processJob(job);
    await processor.processJob(job);

    assert.equal(spoolCalls, 1, "Physical printer must only receive one spool submission");
    assert.equal(statusReports.length, 2);
    assert.equal(statusReports[0].payload.status, "PRINTED");
    assert.equal(statusReports[1].payload.status, "PRINTED");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Crash after spooling + ACK failure marks job UNCERTAIN on startup recovery without reprinting", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-crash-"));
  try {
    const cfg = makeTempConfig(tmpDir);
    const logDir = path.join(tmpDir, "logs");
    const logger = new AgentLogger({ logDir, level: "error", secrets: [cfg.agentToken] });
    const retryManager = new RetryManager(logDir, cfg.maxRetries, 10, 100);

    let spoolCalls = 0;
    const statusReports: any[] = [];

    const mockPrinter = {
      sendRawBytes: async () => {
        spoolCalls += 1;
        return { printerName: "EPSON TM-T82III" };
      },
    } as unknown as WindowsThermalPrinter;

    // Simulate backend ACK failing right after USB print completed
    const failingApi = {
      reportJobStatus: async () => {
        throw new Error("ETIMEDOUT backend unreachable");
      },
    } as unknown as BackendApiClient;

    const p1 = new JobProcessor(cfg, failingApi, mockPrinter, retryManager, logger);
    const job: ClaimedPrintJob = {
      id: 202,
      idempotencyKey: "inv-orig-88",
      printType: "INVOICE",
      isReprint: false,
      orderId: null,
      sessionId: 7,
      tableNumber: "5",
      printerName: "EPSON TM-T82III",
      retryCount: 0,
      escposPayload: null,
      previewText: null,
      payloadJson: {
        type: "CUSTOMER_BILL",
        invoiceNumber: "INV-00088",
        tableNumber: "5",
        items: [{ itemName: "Espresso", quantity: 1, unitPrice: 120, lineTotal: 120 }],
        subtotal: 120,
        grandTotal: 120,
      },
      createdAt: new Date().toISOString(),
    };

    await p1.processJob(job);
    assert.equal(spoolCalls, 1);

    // Simulate Windows agent restarting cleanly later when backend comes back
    const retryManager2 = new RetryManager(logDir, cfg.maxRetries, 10, 100);
    const healthyApi = {
      reportJobStatus: async (jobId: number, payload: any) => {
        statusReports.push({ jobId, payload });
      },
    } as unknown as BackendApiClient;

    const p2 = new JobProcessor(cfg, healthyApi, mockPrinter, retryManager2, logger);
    await p2.recoverCrashedInFlightJobs();

    assert.equal(spoolCalls, 1, "Must NEVER reprint crashed unacknowledged job automatically");
    assert.equal(statusReports.length, 1);
    assert.equal(statusReports[0].jobId, 202);
    assert.equal(statusReports[0].payload.status, "UNCERTAIN");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Offline printer schedules exponential retry PENDING then FAILED at maxRetries", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-retry-"));
  try {
    const cfg = makeTempConfig(tmpDir);
    cfg.maxRetries = 1;
    const logDir = path.join(tmpDir, "logs");
    const logger = new AgentLogger({ logDir, level: "error", secrets: [cfg.agentToken] });
    const retryManager = new RetryManager(logDir, cfg.maxRetries, 50, 200);

    const statusReports: any[] = [];
    const offlinePrinter = {
      sendRawBytes: async () => {
        throw new Error("USB cable unplugged");
      },
    } as unknown as WindowsThermalPrinter;

    const mockApi = {
      reportJobStatus: async (jobId: number, payload: any) => {
        statusReports.push({ jobId, payload });
      },
    } as unknown as BackendApiClient;

    const processor = new JobProcessor(cfg, mockApi, offlinePrinter, retryManager, logger);
    const baseJob: ClaimedPrintJob = {
      id: 303,
      idempotencyKey: "test-303",
      printType: "TEST",
      isReprint: false,
      orderId: null,
      sessionId: null,
      tableNumber: "TEST",
      printerName: "EPSON",
      retryCount: 0,
      escposPayload: null,
      previewText: "TEST",
      payloadJson: { type: "TEST", cafeName: "Test Cafe" },
      createdAt: new Date().toISOString(),
    };

    await processor.processJob(baseJob);
    assert.equal(statusReports[0].payload.status, "PENDING");
    assert.equal(statusReports[0].payload.retryCount, 1);
    assert.ok(statusReports[0].payload.nextRetryDelayMs >= 50);

    await processor.processJob({ ...baseJob, retryCount: 1 });
    assert.equal(statusReports[1].payload.status, "FAILED");
    assert.equal(statusReports[1].payload.retryCount, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("JobProcessor recovers in one shot from transient SPOOL_FAILED without backend retry delay", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "print-agent-oneshot-"));
  try {
    const cfg = makeTempConfig(tmpDir);
    const logDir = path.join(tmpDir, "logs");
    const logger = new AgentLogger({ logDir, level: "error", secrets: [cfg.agentToken] });
    const retryManager = new RetryManager(logDir, cfg.maxRetries, 10, 100);

    let attempts = 0;
    const statusReports: any[] = [];
    const flakyThenOkPrinter = {
      sendRawBytes: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new PrinterError("Windows spooler transient USB hiccup", "SPOOL_FAILED");
        }
        return { printerName: "POS80" };
      },
    } as unknown as WindowsThermalPrinter;

    const mockApi = {
      reportJobStatus: async (jobId: number, payload: any) => {
        statusReports.push({ jobId, payload });
      },
    } as unknown as BackendApiClient;

    const processor = new JobProcessor(cfg, mockApi, flakyThenOkPrinter, retryManager, logger);
    await processor.processJob({
      id: 404,
      idempotencyKey: "test-404",
      printType: "INVOICE",
      isReprint: false,
      orderId: null,
      sessionId: 88,
      tableNumber: "T-01",
      printerName: "POS80",
      retryCount: 0,
      escposPayload: null,
      previewText: null,
      payloadJson: {
        type: "CUSTOMER_BILL",
        invoiceNumber: "INV-00404",
        tableNumber: "T-01",
        items: [{ itemName: "Cappuccino", quantity: 1, unitPrice: 150, lineTotal: 150 }],
        subtotal: 150,
        grandTotal: 150,
      },
      createdAt: new Date().toISOString(),
    });

    assert.equal(attempts, 2);
    assert.equal(statusReports.length, 1);
    assert.equal(statusReports[0].payload.status, "PRINTED");
    assert.equal(statusReports[0].payload.printerName, "POS80");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
