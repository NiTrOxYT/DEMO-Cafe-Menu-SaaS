import assert from "node:assert/strict";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-print-agent";

import {
  renderCalibrationReceipt,
  renderCustomerInvoice,
  renderKotTicket,
  renderTestReceipt,
} from "../lib/printTemplates.js";
import { requirePrintAgent } from "../routes/printAgent.js";

async function run() {
  // 1. Kitchen Ticket ESC/POS template omits prices, initializes GS L = 0 & GS W, wraps long names inside 42 cols
  const kot = renderKotTicket({
    cafeName: "Kusum Kunja Cafe",
    kotNumber: "KOT-00010",
    tableNumber: "4",
    orderNumbers: [99],
    createdAt: new Date(),
    items: [
      {
        orderId: 99,
        itemName: "Triple Chocolate Hazelnut Cold Coffee Supreme Extra Tall",
        quantity: 2,
        variations: ["Oat Milk"],
        specialInstructions: "No ice",
      },
    ],
    orderNotes: [{ orderId: 99, note: "Ring bell when ready" }],
    isReprint: false,
  });

  const kotBytes = Buffer.from(kot.escposBase64, "base64");
  assert.ok(!kotBytes.includes(Buffer.from([0x1d, 0x4c])), "Must omit GS L (POS80 prints unconsumed arg bytes)");
  assert.ok(!kotBytes.includes(Buffer.from([0x1d, 0x57])), "Must omit GS W (POS80 prints unconsumed arg bytes)");
  assert.ok(kotBytes.includes(Buffer.from([0x1b, 0x4d, 0x00])), "Must select Font A explicitly");
  assert.equal(kot.profile.columns, 48);

  const kot42 = renderKotTicket({
    cafeName: "Kusum Kunja Cafe",
    kotNumber: "KOT-00011",
    tableNumber: "4",
    orderNumbers: [100],
    createdAt: new Date(),
    items: [{ orderId: 100, itemName: "Espresso", quantity: 1 }],
    isReprint: false,
    profile: { columns: 42 },
  });
  for (const line of kot42.previewText.split("\n")) {
    assert.ok(line.length <= 42, `42-col KOT line exceeded 42 cols: "${line}" (${line.length})`);
  }
  assert.ok(kot.previewText.includes("KOT-00010"));
  assert.ok(kot.previewText.includes("Cold Coffee"));
  assert.ok(kot.previewText.includes("x2"));
  assert.ok(kot.previewText.includes("Oat Milk"));
  assert.ok(kot.previewText.includes("No ice"));
  assert.ok(kot.previewText.includes("Ring bell when ready"));
  assert.ok(!kot.previewText.includes("Rs."));
  for (const line of kot.previewText.split("\n")) {
    assert.ok(line.length <= 48, `KOT line exceeded 48 cols: "${line}" (${line.length})`);
  }

  // 2. Customer Bill template formats 4-col items (ITEM QTY RATE AMT), Rs., GST, discount, strictly <= 48 cols
  const inv = renderCustomerInvoice({
    cafeName: "Kusum Kunja Cafe",
    cafeAddress: "Gangtok",
    gstin: "11ABCDE1234F1Z5",
    invoiceNumber: "INV-00025",
    tableNumber: "4",
    sessionId: 12,
    createdAt: new Date(),
    items: [
      { itemName: "Artisan Filter Espresso Shot Double", quantity: 2, unitPrice: 120, lineTotal: 240 },
    ],
    subtotal: 240,
    discountAmount: 20,
    promoCodes: ["CAFE20"],
    taxAmount: 11,
    grandTotal: 231,
    paymentStatus: "paid",
    paymentMethod: "UPI",
    isReprint: true,
  });

  assert.ok(inv.previewText.includes("INV-00025"));
  assert.ok(inv.previewText.includes("ITEM"));
  assert.ok(inv.previewText.includes("RATE"));
  assert.ok(inv.previewText.includes("Rs.231.00"));
  assert.ok(inv.previewText.includes("DUPLICATE / REPRINT"));
  const invBytes = Buffer.from(inv.escposBase64, "base64");
  assert.ok(invBytes.includes(Buffer.from([0x1d, 0x76, 0x30, 0x00])), "Customer Bill ESC/POS must include GS v 0 logo bitmap");
  assert.ok(!invBytes.includes(Buffer.from([0x1b, 0x4a])), "Must use LF instead of ESC J after logo (POS80 ignores ESC J)");
  for (const line of inv.previewText.split("\n")) {
    assert.ok(line.length <= 48, `Bill line exceeded 48 cols: "${line}" (${line.length})`);
  }

  // 3. Test Receipt & Calibration Ruler templates
  const testSlip = renderTestReceipt({
    cafeName: "Kusum Kunja Cafe",
    printerName: "EPSON TM-T82III",
    agentLabel: "Counter PC",
  });
  assert.ok(testSlip.previewText.includes("PRINTER SELF-TEST RECEIPT"));
  assert.ok(testSlip.previewText.includes("EPSON TM-T82III"));

  const calSlip = renderCalibrationReceipt({
    cafeName: "Kusum Kunja Cafe",
    printerName: "EPSON TM-T82III",
  });
  assert.ok(calSlip.previewText.includes("[L]"));
  assert.ok(calSlip.previewText.includes("[R]"));
  assert.ok(calSlip.previewText.includes("|40"));
  assert.ok(calSlip.previewText.includes("|42"));
  assert.ok(calSlip.previewText.includes("|48"));
  assert.ok(calSlip.previewText.includes("CENTER ALIGNED"));

  // 4. requirePrintAgent rejects missing headers cleanly with 401
  let statusCode = 0;
  let body: any = null;
  let nextCalled = false;
  await requirePrintAgent(
    {
      get: () => "",
    } as any,
    {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        body = payload;
      },
    } as any,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, false);
  assert.equal(statusCode, 401);
  assert.ok(body?.error);

  console.log("All backend print-agent checks passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
