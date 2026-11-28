import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { renderKotTicket, renderCustomerInvoice } from "../lib/printTemplates.js";
import { pool } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import { createApp } from "../app.js";
import { signAdminToken } from "../lib/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRINTER_SERVICE_PATH = path.resolve(__dirname, "../../../printer-service/server.mjs");

let passed = 0;
let total = 0;

function assert(condition: boolean, msg: string) {
  total++;
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ PASS: ${msg}`);
  passed++;
}

async function waitForService(port: number, token: string) {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for printer service");
}

function startMockPrinterService(port: number, token: string, dataDir: string, online = true): ChildProcess {
  return spawn("node", [PRINTER_SERVICE_PATH], {
    env: {
      ...process.env,
      PRINTER_SERVICE_PORT: String(port),
      PRINTER_SERVICE_HOST: "127.0.0.1",
      PRINTER_SERVICE_TOKEN: token,
      PRINTER_DRIVER: "mock",
      PRINTER_DATA_DIR: dataDir,
      PRINTER_MAX_RETRIES: "1",
      PRINTER_RETRY_DELAY_MS: "150",
      MOCK_PRINTER_ONLINE: online ? "true" : "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function stopChild(proc: ChildProcess) {
  if (proc.killed || proc.exitCode !== null) return;
  proc.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    proc.once("exit", () => resolve());
    setTimeout(resolve, 2000);
  });
}

async function runTests() {
  console.log("=== RUNNING KOT & BILLING USB PRINTER INTEGRATION TESTS ===\n");

  // ------------------------------------------------------------------
  // 1. 80mm ESC/POS Template Tests (KOT & Customer Bill)
  // ------------------------------------------------------------------
  console.log("--- 1. 80mm ESC/POS KOT & Invoice Templates ---");
  const kot = renderKotTicket({
    cafeName: "Kusum Kunja Café",
    kotNumber: "KOT-00001",
    tableNumber: "5",
    orderNumbers: [101],
    createdAt: new Date("2026-11-26T12:30:00Z"),
    items: [
      {
        itemName: "Iced Pour Over",
        quantity: 2,
        orderId: 101,
        variations: ["Oat Milk", "Extra Shot"],
        specialInstructions: "Less ice please",
      },
    ],
    orderNotes: [{ orderId: 101, note: "Serve quickly" }],
    isReprint: false,
  });

  const kotBuf = Buffer.from(kot.escposBase64, "base64");
  assert(kotBuf.subarray(0, 2).equals(Buffer.from([0x1b, 0x40])), "KOT starts with ESC @ reset");
  assert(kotBuf.subarray(-4).equals(Buffer.from([0x1d, 0x56, 0x42, 0x00])), "KOT ends with GS V auto-cut command");
  assert(kot.previewText.includes("Kusum Kunja Cafe"), "KOT includes cafe name");
  assert(kot.previewText.includes("KITCHEN ORDER TICKET"), "KOT includes KITCHEN ORDER TICKET heading");
  assert(kot.previewText.includes("KOT-00001") && kot.previewText.includes("Table: 5"), "KOT includes KOT number & table");
  assert(kot.previewText.includes("#101"), "KOT includes order number");
  assert(kot.previewText.includes("Iced Pour Over") && kot.previewText.includes("x2"), "KOT includes item name and quantity");
  assert(kot.previewText.includes("Oat Milk") && kot.previewText.includes("Extra Shot"), "KOT includes item variations/add-ons");
  assert(kot.previewText.includes("Less ice please"), "KOT includes special cooking instructions");
  assert(kot.previewText.includes("Serve quickly"), "KOT includes order notes");
  assert(
    !kot.previewText.includes("Rs.") &&
      !kot.previewText.includes("Subtotal") &&
      !kot.previewText.includes("GRAND TOTAL") &&
      !kot.previewText.includes("Discount") &&
      !kot.previewText.includes("Tax"),
    "KOT omits all prices, discounts, taxes, and grand total"
  );

  const kotReprint = renderKotTicket({
    cafeName: "Kusum Kunja Café",
    kotNumber: "KOT-00001",
    tableNumber: "5",
    orderNumbers: [101],
    createdAt: new Date("2026-11-26T12:30:00Z"),
    items: [{ itemName: "Iced Pour Over", quantity: 2, orderId: 101 }],
    isReprint: true,
  });
  assert(kotReprint.previewText.includes("DUPLICATE / REPRINT"), "Reprinted KOT clearly marks DUPLICATE / REPRINT");

  const bill = renderCustomerInvoice({
    cafeName: "Kusum Kunja Café",
    cafeTagline: "Crafted with passion",
    cafeAddress: "14 Park Street, Kolkata",
    cafePhone: "+91 7291904356 / +91 9271660756",
    gstin: "19ABCDE1234F1Z5",
    invoiceNumber: "INV-00001",
    tableNumber: "5",
    sessionId: 42,
    createdAt: new Date("2026-11-26T12:45:00Z"),
    items: [{ itemName: "Butter Croissant", quantity: 2, unitPrice: 150, lineTotal: 300 }],
    subtotal: 300,
    discountAmount: 30,
    promoCodes: ["FLAT30"],
    taxAmount: 13.5,
    grandTotal: 283.5,
    paymentStatus: "unpaid",
    isReprint: false,
  });

  const billBuf = Buffer.from(bill.escposBase64, "base64");
  assert(billBuf.subarray(-4).equals(Buffer.from([0x1d, 0x56, 0x42, 0x00])), "Invoice ends with GS V auto-cut command");
  assert(bill.previewText.includes("CUSTOMER BILL"), "Invoice displays CUSTOMER BILL heading");
  assert(bill.previewText.includes("14 Park Street, Kolkata") && bill.previewText.includes("+91 7291904356"), "Invoice includes cafe address & phone");
  assert(bill.previewText.includes("--[Table 5]"), "Invoice includes --[Table 5]-- section header");
  assert(bill.previewText.includes("INV-00001") && bill.previewText.includes("Session #42"), "Invoice includes bill number and session ID");
  assert(bill.previewText.includes("Butter Croissant") && bill.previewText.includes("150.00") && bill.previewText.includes("300.00"), "Invoice includes item, qty, unit price, and item total");
  assert(bill.previewText.includes("Subtotal") && bill.previewText.includes("Discount") && bill.previewText.includes("Tax") && bill.previewText.includes("Total"), "Invoice includes subtotal, discounts, taxes, and total");
  assert(bill.previewText.includes("Thanks for being with us!"), "Invoice includes footer greeting");
  assert(bill.previewText.includes("UNPAID"), "Invoice preserves unpaid status");

  // ------------------------------------------------------------------
  // 2. Windows Printing Service Tests (Auth, Queue, Disconnect, Restart)
  // ------------------------------------------------------------------
  console.log("\n--- 2. Printer Service Auth, Queue Persistence, Disconnect & Restart ---");
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kusum-printer-test-"));
  const svcPort = 19105;
  const svcToken = "test_printer_secret_token_12345";
  let svcProc = startMockPrinterService(svcPort, svcToken, tempDataDir, true);

  try {
    await waitForService(svcPort, svcToken);

    // 2a. Unauthorized request rejected
    const unauthRes = await fetch(`http://127.0.0.1:${svcPort}/status`);
    assert(unauthRes.status === 401, "Printer service rejects unauthenticated requests with 401");

    // 2b. Print & duplicate protection
    const print1 = await fetch(`http://127.0.0.1:${svcPort}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svcToken}` },
      body: JSON.stringify({
        jobId: 1,
        idempotencyKey: "kot-orig-1",
        printType: "KOT",
        escposBase64: kot.escposBase64,
        previewText: kot.previewText,
      }),
    });
    const print1Json: any = await print1.json();
    assert(print1.status === 200 && print1Json.job.status === "PRINTED", "Printer service prints KOT job synchronously when online");

    const dupPrint = await fetch(`http://127.0.0.1:${svcPort}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svcToken}` },
      body: JSON.stringify({
        jobId: 1,
        idempotencyKey: "kot-orig-1",
        printType: "KOT",
        escposBase64: kot.escposBase64,
      }),
    });
    const dupJson: any = await dupPrint.json();
    assert(dupJson.duplicatePrevented === true, "Printer service blocks duplicate print for same idempotency key");

    // 2c. Disconnect USB printer during printing -> auto-retry -> persisted FAILED
    await fetch(`http://127.0.0.1:${svcPort}/mock/printer`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svcToken}` },
      body: JSON.stringify({ online: false }),
    });

    const failReq = await fetch(`http://127.0.0.1:${svcPort}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svcToken}` },
      body: JSON.stringify({
        jobId: 2,
        idempotencyKey: "inv-orig-2",
        printType: "INVOICE",
        escposBase64: bill.escposBase64,
        previewText: bill.previewText,
      }),
    });
    assert(failReq.status === 202, "Disconnected printer queues job for automatic retry");

    // Wait for backoff retry to exhaust into FAILED
    let failedJob: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const jRes = await fetch(`http://127.0.0.1:${svcPort}/jobs/2`, {
        headers: { Authorization: `Bearer ${svcToken}` },
      });
      const jData: any = await jRes.json();
      if (jData.job?.status === "FAILED") {
        failedJob = jData.job;
        break;
      }
    }
    assert(failedJob?.status === "FAILED" && Boolean(failedJob.errorMessage), "Disconnected printer persists FAILED job with error reason");

    // Queue a deferred PENDING job while offline, then restart service to test disk persistence
    await fetch(`http://127.0.0.1:${svcPort}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svcToken}` },
      body: JSON.stringify({
        jobId: 3,
        idempotencyKey: "kot-orig-3",
        printType: "KOT",
        escposBase64: kot.escposBase64,
        immediate: false,
      }),
    });

    await stopChild(svcProc);
    svcProc = startMockPrinterService(svcPort, svcToken, tempDataDir, true);
    await waitForService(svcPort, svcToken);

    // Wait briefly for startup recovery to print Job #3
    let job3Status = "";
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const j3Res = await fetch(`http://127.0.0.1:${svcPort}/jobs/3`, {
        headers: { Authorization: `Bearer ${svcToken}` },
      });
      const j3Data: any = await j3Res.json();
      job3Status = j3Data.job?.status;
      if (job3Status === "PRINTED") break;
    }
    assert(job3Status === "PRINTED", "Pending job #3 survived service restart and printed when printer came online");

    // Verify Job #2 remained FAILED across restart until explicit retry
    const j2AfterRestart: any = await (await fetch(`http://127.0.0.1:${svcPort}/jobs/2`, {
      headers: { Authorization: `Bearer ${svcToken}` },
    })).json();
    assert(j2AfterRestart.job?.status === "FAILED", "Failed job #2 survived service restart without silent discard");

    const retryRes = await fetch(`http://127.0.0.1:${svcPort}/jobs/2/retry`, {
      method: "POST",
      headers: { Authorization: `Bearer ${svcToken}` },
    });
    const retryJson: any = await retryRes.json();
    assert(retryJson.job?.status === "PRINTED", "Reconnecting printer and retrying failed job prints successfully");

    // Check logs exist with timestamps
    const logsRes: any = await (await fetch(`http://127.0.0.1:${svcPort}/logs`, {
      headers: { Authorization: `Bearer ${svcToken}` },
    })).json();
    assert(Array.isArray(logsRes.logs) && logsRes.logs.length > 0 && Boolean(logsRes.logs[0].timestamp), "Printer service stores timestamped print logs");

    // ------------------------------------------------------------------
    // 3. Full Backend + PostgreSQL API Tests (when Postgres is reachable)
    // ------------------------------------------------------------------
    console.log("\n--- 3. Full Backend API + Database Transaction Tests ---");
    process.env.PRINTER_SERVICE_URL = `http://127.0.0.1:${svcPort}`;
    process.env.PRINTER_SERVICE_TOKEN = svcToken;
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test_jwt_secret_key_for_local_integration_only";

    let dbReachable = false;
    try {
      const client = await pool.connect();
      client.release();
      dbReachable = true;
    } catch {
      console.log("ℹ️ Live Postgres is not running on localhost:5432. Skipping live DB/Express API scenario tests.");
    }

    if (dbReachable) {
      await runMigrations();
      const app = createApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address() as any;
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const adminToken = signAdminToken({ id: 1, email: "test-admin@kusumkunja.local" });
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      };

      const testTableA = "901";
      const testTableB = "902";
      // Cleanup any leftover test sessions
      await pool.query("DELETE FROM table_sessions WHERE table_number IN ($1, $2)", [testTableA, testTableB]);

      try {
        // Create two active sessions A and B
        const sessARes = await pool.query(
          "INSERT INTO table_sessions (table_number, party_size, status) VALUES ($1, 2, 'active') RETURNING id",
          [testTableA]
        );
        const sessA = sessARes.rows[0].id;
        const sessBRes = await pool.query(
          "INSERT INTO table_sessions (table_number, party_size, status) VALUES ($1, 2, 'active') RETURNING id",
          [testTableB]
        );
        const sessB = sessBRes.rows[0].id;

        // Order 1 on Session A
        const ord1Res = await pool.query(
          `INSERT INTO orders (table_number, subtotal, discount, tax, total, status, is_paid, notes, session_id)
           VALUES ($1, 200, 0, 0, 200, 'pending', false, 'Extra hot', $2) RETURNING id`,
          [testTableA, sessA]
        );
        const ord1 = ord1Res.rows[0].id;
        await pool.query(
          `INSERT INTO order_items (order_id, item_name, quantity, price, variations, special_instructions)
           VALUES ($1, 'Masala Chai', 2, 100, '["Less Sugar"]'::jsonb, 'Ginger extra')`,
          [ord1]
        );

        // Concurrent Print KOT clicks on Session A -> only 1 KOT created!
        const [k1, k2] = await Promise.all([
          fetch(`${baseUrl}/api/sessions/${sessA}/kot`, { method: "POST", headers: authHeaders }),
          fetch(`${baseUrl}/api/sessions/${sessA}/kot`, { method: "POST", headers: authHeaders }),
        ]);
        const k1Body: any = await k1.json();
        const k2Body: any = await k2.json();
        assert(
          (k1.status === 200 && k2.status === 409) || (k2.status === 200 && k1.status === 409),
          "Concurrent Print KOT clicks generate exactly one KOT and prevent duplicate"
        );
        const firstKotId = k1.status === 200 ? k1Body.kot.id : k2Body.kot.id;

        // Verify order payment status untouched
        const ord1Check = await pool.query("SELECT is_paid FROM orders WHERE id = $1", [ord1]);
        assert(ord1Check.rows[0].is_paid === false, "Printing KOT does not modify order payment status");

        // Add additional item to Session A -> second KOT contains ONLY the new item
        const ord2Res = await pool.query(
          `INSERT INTO orders (table_number, subtotal, discount, tax, total, status, is_paid, session_id)
           VALUES ($1, 150, 0, 0, 150, 'pending', false, $2) RETURNING id`,
          [testTableA, sessA]
        );
        await pool.query(
          `INSERT INTO order_items (order_id, item_name, quantity, price) VALUES ($1, 'Cold Coffee', 1, 150)`,
          [ord2Res.rows[0].id]
        );
        const secondKotRes = await fetch(`${baseUrl}/api/sessions/${sessA}/kot`, {
          method: "POST",
          headers: authHeaders,
        });
        const secondKotJson: any = await secondKotRes.json();
        assert(
          secondKotRes.status === 200 &&
            secondKotJson.printJob.preview_text.includes("Cold Coffee") &&
            !secondKotJson.printJob.preview_text.includes("Masala Chai"),
          "Second KOT contains only newly added unprinted item (Cold Coffee), excluding already printed Masala Chai"
        );

        // Reprint first KOT -> marked DUPLICATE / REPRINT
        const reprintKotRes = await fetch(`${baseUrl}/api/kots/${firstKotId}/reprint`, {
          method: "POST",
          headers: authHeaders,
        });
        const reprintKotJson: any = await reprintKotRes.json();
        assert(
          reprintKotRes.status === 200 && reprintKotJson.printJob.preview_text.includes("DUPLICATE / REPRINT"),
          "Reprint KOT clearly marks DUPLICATE / REPRINT"
        );

        // Generate Bill on Session A -> session remains active and unpaid
        const billRes = await fetch(`${baseUrl}/api/sessions/${sessA}/bill`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({}),
        });
        const billJson: any = await billRes.json();
        assert(billRes.status === 200 && Boolean(billJson.invoice?.invoice_number), "Generate Bill creates and prints invoice");

        const sessACheck = await pool.query("SELECT status, is_paid FROM table_sessions WHERE id = $1", [sessA]);
        assert(
          sessACheck.rows[0].status === "active" && sessACheck.rows[0].is_paid === false,
          "Generating bill does NOT close table session or mark it paid"
        );

        // Reprint Invoice -> no duplicate invoice row created
        const reprintInvRes = await fetch(`${baseUrl}/api/invoices/${billJson.invoice.id}/reprint`, {
          method: "POST",
          headers: authHeaders,
        });
        const reprintInvJson: any = await reprintInvRes.json();
        const invCountRes = await pool.query("SELECT COUNT(*) FROM invoice_records WHERE session_id = $1", [sessA]);
        assert(
          reprintInvRes.status === 200 &&
            Number(invCountRes.rows[0].count) === 1 &&
            reprintInvJson.printJob.preview_text.includes("DUPLICATE / REPRINT"),
          "Reprinting invoice prints DUPLICATE / REPRINT without creating a duplicate invoice"
        );

        // Print from Session B independently
        const ordBRes = await pool.query(
          `INSERT INTO orders (table_number, subtotal, discount, tax, total, status, is_paid, session_id)
           VALUES ($1, 120, 0, 0, 120, 'pending', false, $2) RETURNING id`,
          [testTableB, sessB]
        );
        await pool.query(
          `INSERT INTO order_items (order_id, item_name, quantity, price) VALUES ($1, 'Espresso', 1, 120)`,
          [ordBRes.rows[0].id]
        );
        const kotBRes = await fetch(`${baseUrl}/api/sessions/${sessB}/kot`, {
          method: "POST",
          headers: authHeaders,
        });
        const kotBJson: any = await kotBRes.json();
        assert(
          kotBRes.status === 200 &&
            kotBJson.printJob.preview_text.includes("Espresso") &&
            !kotBJson.printJob.preview_text.includes("Masala Chai"),
          "Session B prints independently with zero cross-session leakage"
        );
      } finally {
        await pool.query("DELETE FROM table_sessions WHERE table_number IN ($1, $2)", [testTableA, testTableB]);
        server.close();
      }
    }
  } finally {
    await stopChild(svcProc);
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }

  console.log(`\n🎉 ALL ${passed}/${total} PRINTING INTEGRATION TESTS PASSED!\n`);
  process.exit(0);
}

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
