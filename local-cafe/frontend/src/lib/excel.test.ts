import assert from "node:assert/strict";
import test from "node:test";
import { buildXlsxBytes } from "./excel.js";
import { calculatePaymentModes, getOrderPaymentMode } from "./analytics/revenue.js";
import type { Order } from "./analytics/types.js";

test("buildXlsxBytes emits valid PKZIP OOXML workbook with escaped cells", () => {
  const bytes = buildXlsxBytes([
    {
      name: "Summary & Modes",
      rows: [
        ["Metric", "Value"],
        ["Cash & UPI <Test>", 1250],
      ],
    },
    {
      name: "Orders",
      rows: [
        ["Order #", "Payment Mode", "Total"],
        [1, "UPI", 198],
        [2, "Cash", 250],
      ],
    },
  ]);

  // Starts with PK local file header and contains EOCD signature
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const eocdOffset = bytes.length - 22;
  assert.equal(bytes[eocdOffset], 0x50);
  assert.equal(bytes[eocdOffset + 1], 0x4b);
  assert.equal(bytes[eocdOffset + 2], 0x05);
  assert.equal(bytes[eocdOffset + 3], 0x06);

  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes("Cash &amp; UPI &lt;Test&gt;"));
  assert.ok(text.includes("<v>1250</v>"));
  assert.ok(text.includes("xl/worksheets/sheet1.xml"));
  assert.ok(text.includes("xl/worksheets/sheet2.xml"));
});

test("calculatePaymentModes separates Cash, UPI, and Unpaid accurately", () => {
  const sampleOrders: Order[] = [
    { id: 1, status: "completed", total: 200, is_paid: true, session_payment_method: "UPI" },
    { id: 2, status: "served", total: 150, session_is_paid: true, session_payment_method: "Cash" },
    { id: 3, status: "served", total: 100, is_paid: false, session_status: "active" },
    { id: 4, status: "cancelled", total: 500, is_paid: false },
  ];

  assert.equal(getOrderPaymentMode(sampleOrders[0]), "UPI");
  assert.equal(getOrderPaymentMode(sampleOrders[1]), "Cash");
  assert.equal(getOrderPaymentMode(sampleOrders[2]), "Unpaid");
  assert.equal(getOrderPaymentMode(sampleOrders[3]), "Cancelled");

  const modes = calculatePaymentModes(sampleOrders);
  const cash = modes.find((m) => m.mode === "Cash");
  const upi = modes.find((m) => m.mode === "UPI");
  const unpaid = modes.find((m) => m.mode === "Unpaid");

  assert.equal(cash?.revenue, 150);
  assert.equal(cash?.orders, 1);
  assert.equal(upi?.revenue, 200);
  assert.equal(upi?.orders, 1);
  assert.equal(unpaid?.revenue, 100);
  assert.equal(unpaid?.orders, 1);
});
