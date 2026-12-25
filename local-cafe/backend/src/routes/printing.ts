import { Router, Request, Response } from "express";
import crypto from "crypto";
import { pool, query } from "../db/index.js";
import { requirePermission } from "../lib/auth.js";
import {
  renderKotTicket,
  renderCustomerInvoice,
  renderTestReceipt,
  renderCalibrationReceipt,
  normalizePrinterProfile,
} from "../lib/printTemplates.js";
import { getLogoBitmapForUrl } from "../lib/logoBitmap.js";
import { buildOrderKotNotes, enqueueOrderKotJob } from "../lib/kotQueue.js";
import {
  fetchPrinterStatus,
  fetchAvailablePrinters,
  dispatchPrintJob,
  applyJobStatusToDb,
  triggerRetryOnService,
  syncPendingPrintJobs,
  reconcileStaleProcessingJobs,
  hasRegisteredOutboundAgents,
  hasLiveOnlineOutboundAgent,
  isAnyPrinterOnlineNow,
  notifyPrintAgentJobReady,
  waitForJobSettlement,
} from "../lib/printerClient.js";

const router = Router();

async function getCafeSettings() {
  const res = await query(
    `SELECT restaurant_name, tagline, address, gstin, phone_number, whatsapp_number, logo_url,
            auto_print_kot, allow_customer_bill_print, selected_printer_name,
            printer_paper_width_mm, printer_printable_width_mm, printer_columns,
            printer_left_margin_dots, printer_printable_width_dots, printer_horizontal_offset_mm,
            printer_font, printer_cut_enabled
     FROM restaurant_settings LIMIT 1`
  );
  return (
    res.rows[0] || {
      restaurant_name: "Kusum Kunja Cafe",
      tagline: null,
      address: "",
      gstin: null,
      phone_number: null,
      whatsapp_number: null,
      logo_url: null,
      auto_print_kot: true,
      allow_customer_bill_print: true,
      selected_printer_name: null,
      printer_paper_width_mm: 80,
      printer_printable_width_mm: 72,
      printer_columns: 48,
      printer_left_margin_dots: 0,
      printer_printable_width_dots: 0,
      printer_horizontal_offset_mm: -4.1,
      printer_font: "A",
      printer_cut_enabled: true,
    }
  );
}

function buildCustomerBillPayload(params: {
  settings: any;
  invoiceNumber: string;
  tableNumber: string;
  sessionId: number;
  createdAt: string | Date;
  items: any[];
  subtotal: number;
  discountAmount: number;
  promoCodes: string[];
  taxAmount: number;
  grandTotal: number;
  paymentStatus: "paid" | "unpaid";
  paymentMethod: string | null;
  isReprint: boolean;
  profile?: any;
}) {
  return {
    type: "CUSTOMER_BILL",
    cafeName: params.settings.restaurant_name || "Kusum Kunja Cafe",
    cafeTagline: params.settings.tagline || null,
    cafeAddress: params.settings.address || null,
    cafePhone: params.settings.phone_number || params.settings.whatsapp_number || null,
    gstin: params.settings.gstin || null,
    invoiceNumber: params.invoiceNumber,
    tableNumber: params.tableNumber,
    sessionId: params.sessionId,
    createdAt: new Date(params.createdAt || new Date()).toISOString(),
    items: params.items,
    subtotal: params.subtotal,
    discountAmount: params.discountAmount,
    promoCodes: params.promoCodes,
    taxAmount: params.taxAmount,
    grandTotal: params.grandTotal,
    paymentStatus: params.paymentStatus,
    paymentMethod: params.paymentMethod,
    isReprint: params.isReprint,
    logoBitmap: getLogoBitmapForUrl(params.settings?.logo_url),
    profile: normalizePrinterProfile(params.profile || params.settings),
  };
}

function buildBillSignature(
  orders: any[],
  extra?: { paymentStatus?: string; paymentMethod?: string | null; manualDiscount?: number }
): string {
  const canonical = {
    orders: orders.map((o) => ({
      id: o.id,
      subtotal: Number(o.subtotal || 0).toFixed(2),
      discount: Number(o.discount || 0).toFixed(2),
      tax: Number(o.tax || 0).toFixed(2),
      total: Number(o.total || 0).toFixed(2),
      items: (o.items || []).map((it: any) => ({
        id: it.id,
        name: it.item_name,
        qty: Number(it.quantity),
        price: Number(it.price).toFixed(2),
      })),
    })),
    paymentStatus: extra?.paymentStatus || "unpaid",
    paymentMethod: extra?.paymentMethod || null,
    manualDiscount: Number(extra?.manualDiscount || 0).toFixed(2),
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

// GET /api/printing/status - Live Windows agent & printer status + DB queue summary
router.get("/printing/status", requirePermission("printers", "orders"), async (_req: Request, res: Response) => {
  try {
    await syncPendingPrintJobs().catch(() => {});

    const [settings, agentsRes, dbCountsRes] = await Promise.all([
      getCafeSettings(),
      query(`
        SELECT
          agent_id, label, printer_name, printer_online, printer_reason,
          available_printers, status, agent_version, last_heartbeat_at,
          (last_heartbeat_at IS NOT NULL AND last_heartbeat_at > NOW() - INTERVAL '45 seconds') AS is_live
        FROM print_agents
        WHERE is_active = TRUE
        ORDER BY last_heartbeat_at DESC NULLS LAST, id DESC
      `),
      query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'PENDING') AS pending_count,
          COUNT(*) FILTER (WHERE status = 'PROCESSING') AS processing_count,
          COUNT(*) FILTER (WHERE status = 'FAILED') AS failed_count,
          COUNT(*) FILTER (WHERE status = 'PRINTED') AS printed_count,
          COUNT(*) FILTER (WHERE status = 'UNCERTAIN') AS uncertain_count,
          MAX(printed_at) FILTER (WHERE status = 'PRINTED') AS last_printed_at
        FROM print_jobs
      `),
    ]);

    const counts = dbCountsRes.rows[0] || {};
    const agents = agentsRes.rows;
    const latestAgent = agents[0] || null;

    let serviceOnline = false;
    let agentOnline = false;
    let driver = "windows-print-agent";
    let printer = {
      online: false,
      reason: "No Windows print agent registered yet",
      printerName: settings.selected_printer_name || "Unconfigured",
      portName: null as string | null,
    };

    if (latestAgent) {
      agentOnline = Boolean(latestAgent.is_live);
      serviceOnline = agentOnline;
      printer = {
        online: agentOnline && Boolean(latestAgent.printer_online),
        reason: !agentOnline
          ? latestAgent.last_heartbeat_at
            ? "Windows print agent offline (heartbeat timed out)"
            : "Agent registered — waiting for first connection from Windows PC"
          : latestAgent.printer_reason ||
            (latestAgent.printer_online ? "Printer online and ready" : "Printer offline or disconnected"),
        printerName: settings.selected_printer_name || latestAgent.printer_name || "Windows Default",
        portName: "USB / Windows Spooler",
      };
    } else {
      const legacyStatus = await fetchPrinterStatus();
      serviceOnline = legacyStatus.serviceOnline;
      driver = legacyStatus.driver || "legacy-local-service";
      printer = {
        ...legacyStatus.printer,
        portName: legacyStatus.printer.portName ?? null,
      };
    }

    res.json({
      serviceOnline,
      agentOnline,
      driver,
      printer,
      agent: latestAgent
        ? {
            agentId: latestAgent.agent_id,
            label: latestAgent.label,
            agentVersion: latestAgent.agent_version,
            lastHeartbeatAt: latestAgent.last_heartbeat_at,
            availablePrinters: Array.isArray(latestAgent.available_printers)
              ? latestAgent.available_printers
              : [],
            printerName: latestAgent.printer_name,
          }
        : null,
      settings: {
        autoPrintKot: settings.auto_print_kot !== false,
        allowCustomerBillPrint: settings.allow_customer_bill_print !== false,
        selectedPrinterName: settings.selected_printer_name || null,
        layout: normalizePrinterProfile(settings),
      },
      dbQueue: {
        pendingCount:
          parseInt(counts.pending_count || "0", 10) +
          parseInt(counts.processing_count || "0", 10),
        processingCount: parseInt(counts.processing_count || "0", 10),
        failedCount: parseInt(counts.failed_count || "0", 10),
        printedCount: parseInt(counts.printed_count || "0", 10),
        uncertainCount: parseInt(counts.uncertain_count || "0", 10),
        lastPrintedAt: counts.last_printed_at || null,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to check printer status", details: err.message });
  }
});

// GET /api/printing/printers - List Windows printers reported by connected agent (or legacy service)
router.get("/printing/printers", requirePermission("printers", "orders"), async (_req: Request, res: Response) => {
  try {
    if (await hasRegisteredOutboundAgents()) {
      const agentRes = await query(
        `SELECT available_printers,
                (last_heartbeat_at IS NOT NULL AND last_heartbeat_at > NOW() - INTERVAL '45 seconds') AS is_live
         FROM print_agents
         WHERE is_active = TRUE
         ORDER BY last_heartbeat_at DESC NULLS LAST, id DESC
         LIMIT 1`
      );
      const row = agentRes.rows[0];
      res.json({
        printers: Array.isArray(row?.available_printers) ? row.available_printers : [],
        agentOnline: Boolean(row?.is_live),
      });
      return;
    }

    const printers = await fetchAvailablePrinters();
    res.json({ printers });
  } catch (err: any) {
    res.status(502).json({ error: "Windows printer agent unavailable", details: err.message });
  }
});

// GET /api/printing/history - Print job history across sessions
router.get("/printing/history", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    await syncPendingPrintJobs().catch(() => {});
    const sessionId = req.query.sessionId ? parseInt(String(req.query.sessionId), 10) : null;
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10)));

    const [settings, jobsRes] = await Promise.all([
      getCafeSettings(),
      query(
        `SELECT
          pj.id, pj.session_id, pj.table_id, pj.table_number, pj.print_type,
          pj.order_id, pj.kot_id, pj.invoice_id, pj.is_reprint, pj.status,
          pj.printer_name, pj.created_at, pj.printed_at, pj.error_message,
          pj.retry_count, pj.preview_text, pj.uncertain_reason, pj.claimed_by_agent_id,
          pj.claimed_at, pj.next_retry_at,
          kr.kot_number,
          ir.invoice_number,
          ir.items_snapshot AS invoice_items,
          ir.subtotal AS invoice_subtotal,
          ir.discount_amount AS invoice_discount,
          ir.tax_amount AS invoice_tax,
          ir.grand_total AS invoice_total,
          ir.payment_status AS invoice_payment_status,
          ir.payment_method AS invoice_payment_method,
          ir.discount_breakdown AS invoice_discount_breakdown,
          ir.created_at AS invoice_created_at
         FROM print_jobs pj
         LEFT JOIN kot_records kr ON pj.kot_id = kr.id
         LEFT JOIN invoice_records ir ON pj.invoice_id = ir.id
         ${sessionId ? "WHERE pj.session_id = $1" : ""}
         ORDER BY pj.created_at DESC, pj.id DESC
         LIMIT $${sessionId ? 2 : 1}`,
        sessionId ? [sessionId, limit] : [limit]
      ),
    ]);

    res.json({
      cafe: {
        name: settings.restaurant_name || "Kusum Kunja Cafe",
        tagline: settings.tagline || null,
        address: settings.address || null,
        phone: settings.phone_number || settings.whatsapp_number || null,
        gstin: settings.gstin || null,
        logoUrl: settings.logo_url || null,
      },
      jobs: jobsRes.rows,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load print history", details: err.message });
  }
});

// GET /api/sessions/:id/print-summary - KOTs, invoices, jobs, and unprinted count for a session
router.get("/sessions/:id/print-summary", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    const sessionId = parseInt(String(req.params.id), 10);
    await syncPendingPrintJobs().catch(() => {});

    const [settings, kotsRes, invoicesRes, jobsRes, unprintedRes] = await Promise.all([
      getCafeSettings(),
      query(
        `SELECT id, kot_number, session_id, table_number, order_ids, items_snapshot, status, is_reprint, original_kot_id, reprint_count, created_at
         FROM kot_records
         WHERE session_id = $1 AND is_reprint = FALSE
         ORDER BY created_at DESC, id DESC`,
        [sessionId]
      ),
      query(
        `SELECT id, invoice_number, session_id, table_number, subtotal, discount_amount, tax_amount, grand_total, payment_status, payment_method, is_superseded, reprint_count, created_at
         FROM invoice_records
         WHERE session_id = $1
         ORDER BY created_at DESC, id DESC`,
        [sessionId]
      ),
      query(
        `SELECT pj.id, pj.session_id, pj.table_number, pj.print_type, pj.kot_id, pj.invoice_id,
                pj.is_reprint, pj.status, pj.printer_name, pj.created_at, pj.printed_at,
                pj.error_message, pj.retry_count, pj.preview_text,
                kr.kot_number, ir.invoice_number,
                ir.items_snapshot AS invoice_items,
                ir.subtotal AS invoice_subtotal,
                ir.discount_amount AS invoice_discount,
                ir.tax_amount AS invoice_tax,
                ir.grand_total AS invoice_total,
                ir.payment_status AS invoice_payment_status,
                ir.payment_method AS invoice_payment_method,
                ir.discount_breakdown AS invoice_discount_breakdown,
                ir.created_at AS invoice_created_at
         FROM print_jobs pj
         LEFT JOIN kot_records kr ON pj.kot_id = kr.id
         LEFT JOIN invoice_records ir ON pj.invoice_id = ir.id
         WHERE pj.session_id = $1
         ORDER BY pj.created_at DESC, pj.id DESC`,
        [sessionId]
      ),
      query(
        `SELECT COUNT(oi.id) AS count
         FROM order_items oi
         JOIN orders o ON oi.order_id = o.id
         LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
         WHERE o.session_id = $1 AND o.status != 'cancelled' AND koi.order_item_id IS NULL`,
        [sessionId]
      ),
    ]);

    res.json({
      cafe: {
        name: settings.restaurant_name || "Kusum Kunja Cafe",
        tagline: settings.tagline || null,
        address: settings.address || null,
        phone: settings.phone_number || settings.whatsapp_number || null,
        gstin: settings.gstin || null,
        logoUrl: settings.logo_url || null,
      },
      kots: kotsRes.rows,
      invoices: invoicesRes.rows,
      jobs: jobsRes.rows,
      unprintedItemsCount: parseInt(unprintedRes.rows[0]?.count || "0", 10),
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load session print summary", details: err.message });
  }
});

// GET /api/orders/:id/kot-preview - Preview 80mm KOT for a single order without persisting
router.get("/orders/:id/kot-preview", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    const orderId = parseInt(String(req.params.id), 10);
    const orderRes = await query(
      `SELECT id, daily_order_number, session_id, table_id, table_number,
              customer_name, customer_phone, pickup_time, status, notes, created_at
       FROM orders WHERE id = $1`,
      [orderId]
    );
    if (orderRes.rows.length === 0) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    const order = orderRes.rows[0];
    if (order.status === "cancelled") {
      res.status(400).json({ error: "Cannot print KOT for a cancelled order" });
      return;
    }

    const itemsRes = await query(
      `SELECT oi.id AS order_item_id, oi.order_id, oi.item_name, oi.quantity,
              oi.variations, oi.special_instructions, koi.kot_id
       FROM order_items oi
       LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
       WHERE oi.order_id = $1
       ORDER BY oi.id ASC`,
      [orderId]
    );

    if (itemsRes.rows.length === 0) {
      res.status(400).json({ error: "Order has no items to print" });
      return;
    }

    const unprintedRows = itemsRes.rows.filter((r) => !r.kot_id);
    const settings = await getCafeSettings();
    const tableNum = String(order.table_number || order.table_id || "1");
    const displayOrderNum = Number(order.daily_order_number || order.id);
    const orderNotes = buildOrderKotNotes(order);
    const allOrderItems = itemsRes.rows.map((r) => ({
      orderItemId: r.order_item_id,
      orderId: r.order_id,
      itemName: r.item_name,
      quantity: Number(r.quantity),
      variations: r.variations || null,
      specialInstructions: r.special_instructions || null,
    }));

    if (unprintedRows.length > 0) {
      const rendered = renderKotTicket({
        cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
        kotNumber: "NEW KOT",
        tableNumber: tableNum,
        orderNumbers: [displayOrderNum],
        createdAt: order.created_at || new Date(),
        items: allOrderItems,
        orderNotes,
        isReprint: false,
        profile: settings,
      });

      res.json({
        mode: "NEW" as const,
        orderId: order.id,
        orderDisplayNumber: displayOrderNum,
        sessionId: order.session_id,
        tableNumber: tableNum,
        kotId: null,
        kotNumber: null,
        unprintedCount: unprintedRows.length,
        totalItemsCount: itemsRes.rows.length,
        previewText: rendered.previewText,
        printerLayout: rendered.profile,
      });
      return;
    }

    // All items already belong to a KOT -> prepare reprint preview using the full current order
    const latestKotId = itemsRes.rows[itemsRes.rows.length - 1].kot_id;
    const kotRes = await query("SELECT * FROM kot_records WHERE id = $1", [latestKotId]);
    const origKot = kotRes.rows[0];

    const rendered = renderKotTicket({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      kotNumber: origKot?.kot_number || `KOT-${latestKotId}`,
      tableNumber: tableNum,
      orderNumbers: [displayOrderNum],
      createdAt: origKot?.created_at || order.created_at,
      items: allOrderItems,
      orderNotes,
      isReprint: true,
      profile: settings,
    });

    res.json({
      mode: "REPRINT" as const,
      orderId: order.id,
      orderDisplayNumber: displayOrderNum,
      sessionId: order.session_id,
      tableNumber: tableNum,
      kotId: origKot?.id || latestKotId,
      kotNumber: origKot?.kot_number || null,
      unprintedCount: 0,
      totalItemsCount: itemsRes.rows.length,
      previewText: rendered.previewText,
      printerLayout: rendered.profile,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to build KOT preview", details: err.message });
  }
});

// POST /api/orders/:id/kot - Generate & print KOT for unprinted items of a specific order
router.post("/orders/:id/kot", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  const orderId = parseInt(String(req.params.id), 10);
  try {
    const result = await enqueueOrderKotJob(orderId, { auto: false, waitForPrint: true });
    if (result.skipped) {
      res.status(409).json({ error: "KOT already queued or no unprinted items.", code: result.reason });
      return;
    }
    res.status(result.printJob.status === "PRINTED" ? 200 : 202).json({
      kot: result.kot,
      printJob: result.printJob,
    });
  } catch (err: any) {
    if (err?.code === "23505" || err?.code === "DUPLICATE_KOT_PREVENTED") {
      res.status(409).json({
        error: "Concurrent KOT generation detected for this order. Please refresh.",
        code: "DUPLICATE_KOT_PREVENTED",
      });
      return;
    }
    const statusCode = Number(err?.status) || 500;
    res.status(statusCode).json({
      error: err?.message || "Failed to generate order KOT",
      ...(err?.code ? { code: err.code } : {}),
    });
  }
});

// GET /api/sessions/:id/bill-preview - Preview 80mm Customer Bill without persisting or closing session
router.get("/sessions/:id/bill-preview", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    const sessionId = parseInt(String(req.params.id), 10);
    const sessionRes = await query(
      "SELECT id, table_number, status, is_paid, payment_method, COALESCE(upi_amount, 0) AS upi_amount, COALESCE(cash_amount, 0) AS cash_amount, COALESCE(manual_discount, 0) AS manual_discount FROM table_sessions WHERE id = $1",
      [sessionId]
    );
    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Table session not found" });
      return;
    }
    const session = sessionRes.rows[0];

    const ordersRes = await query(
      `SELECT o.id, o.table_id, o.subtotal, o.discount, o.promo_code, o.tax, o.total
       FROM orders o
       WHERE o.session_id = $1 AND o.status != 'cancelled'
       ORDER BY o.created_at ASC, o.id ASC`,
      [sessionId]
    );
    if (ordersRes.rows.length === 0) {
      res.status(400).json({ error: "No billable orders in this table session." });
      return;
    }

    const orderIds = ordersRes.rows.map((o) => o.id);
    const itemsRes = await query(
      `SELECT id, order_id, item_name, quantity, price
       FROM order_items
       WHERE order_id = ANY($1)
       ORDER BY order_id ASC, id ASC`,
      [orderIds]
    );

    const itemsByOrder = new Map<number, any[]>();
    for (const it of itemsRes.rows) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id)!.push(it);
    }

    const paymentStatus: "paid" | "unpaid" =
      session.is_paid || session.status !== "active" ? "paid" : "unpaid";
    const paymentMethod: string | null =
      session.payment_method === "Partial"
        ? `Partial: UPI ${Number(session.upi_amount || 0).toFixed(0)} + Cash ${Number(session.cash_amount || 0).toFixed(0)}`
        : session.payment_method || null;
    const manualDiscount = Number(session.manual_discount || 0);

    const billSignature = buildBillSignature(
      ordersRes.rows.map((o) => ({ ...o, items: itemsByOrder.get(o.id) || [] })),
      { paymentStatus, paymentMethod, manualDiscount }
    );

    const subtotal = ordersRes.rows.reduce((s, o) => s + Number(o.subtotal || 0), 0);
    const orderDiscounts = ordersRes.rows.reduce((s, o) => s + Number(o.discount || 0), 0);
    const discountAmount = Math.round((orderDiscounts + manualDiscount) * 100) / 100;
    const taxAmount = ordersRes.rows.reduce((s, o) => s + Number(o.tax || 0), 0);
    const rawOrderTotal = ordersRes.rows.reduce((s, o) => s + Number(o.total || 0), 0);
    const grandTotal = Math.max(0, Math.round((rawOrderTotal - manualDiscount) * 100) / 100);
    const promoCodes = Array.from(
      new Set(ordersRes.rows.map((o) => o.promo_code).filter((c) => Boolean(c)))
    ) as string[];

    const itemsSnapshot = itemsRes.rows.map((it) => ({
      itemName: it.item_name,
      quantity: Number(it.quantity),
      unitPrice: Number(it.price),
      lineTotal: Math.round(Number(it.price) * Number(it.quantity) * 100) / 100,
    }));

    const existingInvRes = await query(
      `SELECT id, invoice_number, bill_signature, created_at
       FROM invoice_records
       WHERE session_id = $1 AND is_superseded = FALSE
       LIMIT 1`,
      [sessionId]
    );

    let existingInvoiceId: number | null = null;
    let existingInvoiceNumber: string | null = null;
    let alreadyPrinted = false;

    if (existingInvRes.rows.length > 0 && existingInvRes.rows[0].bill_signature === billSignature) {
      existingInvoiceId = existingInvRes.rows[0].id;
      existingInvoiceNumber = existingInvRes.rows[0].invoice_number;
      const jobRes = await query(
        `SELECT status FROM print_jobs WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1`,
        [existingInvoiceId]
      );
      alreadyPrinted = jobRes.rows[0]?.status === "PRINTED";
    }

    const settings = await getCafeSettings();
    const cafePhone = settings.phone_number || settings.whatsapp_number || null;
    const createdAt = existingInvRes.rows[0]?.created_at || new Date();
    const rendered = renderCustomerInvoice({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      cafeTagline: settings.tagline,
      cafeAddress: settings.address,
      cafePhone,
      gstin: settings.gstin,
      logoUrl: settings.logo_url,
      invoiceNumber: existingInvoiceNumber || "NEW BILL",
      tableNumber: String(session.table_number),
      sessionId,
      createdAt,
      items: itemsSnapshot,
      subtotal,
      discountAmount,
      promoCodes,
      taxAmount,
      grandTotal,
      paymentStatus,
      paymentMethod,
      isReprint: alreadyPrinted,
      profile: settings,
    });

    res.json({
      mode: existingInvoiceId ? ("EXISTING" as const) : ("NEW" as const),
      alreadyPrinted,
      existingInvoiceId,
      existingInvoiceNumber,
      sessionId,
      tableNumber: String(session.table_number),
      createdAt,
      cafe: {
        name: settings.restaurant_name || "Kusum Kunja Cafe",
        tagline: settings.tagline || null,
        address: settings.address || null,
        phone: cafePhone,
        gstin: settings.gstin || null,
        logoUrl: settings.logo_url || null,
      },
      items: itemsSnapshot,
      subtotal,
      discountAmount,
      promoCodes,
      taxAmount,
      grandTotal,
      paymentStatus,
      paymentMethod,
      previewText: rendered.previewText,
      printerLayout: rendered.profile,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to build bill preview", details: err.message });
  }
});

// POST /api/sessions/:id/kot - Generate & print KOT for all unprinted eligible items in session
router.post("/sessions/:id/kot", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  const sessionId = parseInt(String(req.params.id), 10);
  const client = await pool.connect();

  let createdKot: any = null;
  let createdJob: any = null;

  try {
    await client.query("BEGIN");

    // Lock session row to prevent concurrent Print KOT clicks from generating duplicate KOTs
    const sessionRes = await client.query(
      "SELECT id, table_number, status FROM table_sessions WHERE id = $1 FOR UPDATE",
      [sessionId]
    );
    if (sessionRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Table session not found" });
      return;
    }
    const session = sessionRes.rows[0];

    // Select all non-cancelled order_items in this session not yet mapped in kot_order_items
    const unprintedRes = await client.query(
      `SELECT
        oi.id AS order_item_id,
        oi.order_id,
        oi.item_name,
        oi.quantity,
        oi.variations,
        oi.special_instructions,
        o.notes AS order_notes,
        o.table_id,
        o.daily_order_number
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
       WHERE o.session_id = $1
         AND o.status != 'cancelled'
         AND koi.order_item_id IS NULL
       ORDER BY o.created_at ASC, oi.id ASC`,
      [sessionId]
    );

    if (unprintedRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: "No new unprinted items in this session. Use Reprint KOT to reprint an existing ticket.",
        code: "NO_UNPRINTED_ITEMS",
      });
      return;
    }

    const seqRes = await client.query("SELECT nextval('kot_number_seq') AS seq");
    const kotNumber = `KOT-${String(seqRes.rows[0].seq).padStart(5, "0")}`;

    const orderIds = Array.from(new Set(unprintedRes.rows.map((r) => Number(r.order_id))));
    const displayNumMap = new Map<number, number>();
    for (const row of unprintedRes.rows) {
      displayNumMap.set(Number(row.order_id), Number(row.daily_order_number || row.order_id));
    }
    const displayOrderNumbers = orderIds.map((id) => displayNumMap.get(id) ?? id);
    const notesMap = new Map<number, string>();
    for (const row of unprintedRes.rows) {
      if (row.order_notes && String(row.order_notes).trim()) {
        notesMap.set(Number(row.daily_order_number || row.order_id), String(row.order_notes).trim());
      }
    }
    const orderNotes = Array.from(notesMap.entries()).map(([orderId, note]) => ({ orderId, note }));

    const itemsSnapshot = unprintedRes.rows.map((r) => ({
      orderItemId: r.order_item_id,
      orderId: Number(r.daily_order_number || r.order_id),
      itemName: r.item_name,
      quantity: Number(r.quantity),
      variations: r.variations || null,
      specialInstructions: r.special_instructions || null,
    }));

    const settings = await getCafeSettings();
    const rendered = renderKotTicket({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      kotNumber,
      tableNumber: String(session.table_number),
      orderNumbers: displayOrderNumbers,
      createdAt: new Date(),
      items: itemsSnapshot,
      orderNotes,
      isReprint: false,
      profile: settings,
    });

    const kotInsert = await client.query(
      `INSERT INTO kot_records (
        kot_number, session_id, table_number, order_ids, items_snapshot, status, is_reprint, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'PENDING', FALSE, NOW())
      RETURNING *`,
      [
        kotNumber,
        sessionId,
        String(session.table_number),
        JSON.stringify(orderIds),
        JSON.stringify({ items: itemsSnapshot, orderNotes }),
      ]
    );
    createdKot = kotInsert.rows[0];

    // Map each order_item_id -> kot_id (PK constraint guarantees no item can belong to two original KOTs)
    if (unprintedRes.rows.length > 0) {
      await client.query(
        `INSERT INTO kot_order_items (order_item_id, kot_id, order_id, created_at)
         SELECT u_item_id, $2, u_order_id, NOW()
         FROM unnest($1::int[], $3::int[]) AS t(u_item_id, u_order_id)`,
        [
          unprintedRes.rows.map((r) => Number(r.order_item_id)),
          createdKot.id,
          unprintedRes.rows.map((r) => Number(r.order_id)),
        ]
      );
    }

    const tableId = unprintedRes.rows[0]?.table_id || null;
    const jobInsert = await client.query(
      `INSERT INTO print_jobs (
        session_id, table_id, table_number, print_type, order_id, kot_id, is_reprint,
        status, idempotency_key, escpos_payload, preview_text, created_at
      ) VALUES ($1, $2, $3, 'KOT', $4, $5, FALSE, 'PENDING', $6, $7, $8, NOW())
      RETURNING *`,
      [
        sessionId,
        tableId,
        String(session.table_number),
        orderIds.length === 1 ? orderIds[0] : null,
        createdKot.id,
        `kot-orig-${createdKot.id}-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
      ]
    );
    createdJob = jobInsert.rows[0];

    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res.status(409).json({
        error: "Concurrent KOT generation detected for the same items. Please refresh.",
        code: "DUPLICATE_KOT_PREVENTED",
      });
      return;
    }
    res.status(500).json({ error: "Failed to generate KOT", details: err.message });
    return;
  } finally {
    client.release();
  }

  // Dispatch outside DB transaction so network failure never rolls back persisted KOT & job
  const dispatchResult = await dispatchPrintJob({
    ...createdJob,
    metadata: { ticketNumber: createdKot.kot_number, sessionId, tableNumber: createdKot.table_number },
  });
  const finalJob = await applyJobStatusToDb(createdJob.id, dispatchResult);

  res.status(finalJob.status === "PRINTED" ? 200 : 202).json({
    kot: { ...createdKot, status: finalJob.status },
    printJob: finalJob,
  });
});

// POST /api/kots/:id/reprint - Explicitly reprint an existing KOT marked DUPLICATE / REPRINT
router.post("/kots/:id/reprint", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  const kotId = parseInt(String(req.params.id), 10);
  const client = await pool.connect();

  let targetKot: any = null;
  let createdJob: any = null;

  try {
    await client.query("BEGIN");

    const kotRes = await client.query(
      "SELECT * FROM kot_records WHERE id = $1 FOR UPDATE",
      [kotId]
    );
    if (kotRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "KOT record not found" });
      return;
    }

    const origId = kotRes.rows[0].original_kot_id || kotRes.rows[0].id;
    const origRes = await client.query(
      `UPDATE kot_records
       SET reprint_count = reprint_count + 1
       WHERE id = $1
       RETURNING *`,
      [origId]
    );
    targetKot = origRes.rows[0];

    const snapshot = targetKot.items_snapshot || {};
    const requestedOrderId = Number(req.body?.orderId);
    const kotOrderIds = Array.isArray(targetKot.order_ids) ? targetKot.order_ids.map(Number) : [];
    const targetOrderIds =
      Number.isInteger(requestedOrderId) && requestedOrderId > 0
        ? [requestedOrderId]
        : kotOrderIds;

    let items = Array.isArray(snapshot) ? snapshot : snapshot.items || [];
    let orderNotes = Array.isArray(snapshot) ? [] : snapshot.orderNotes || [];
    let displayOrderNumbers = targetOrderIds;

    if (targetOrderIds.length > 0) {
      const liveOrdersRes = await client.query(
        `SELECT id, daily_order_number, customer_name, customer_phone, pickup_time, notes
         FROM orders
         WHERE id = ANY($1::int[]) AND status != 'cancelled'
         ORDER BY id ASC`,
        [targetOrderIds]
      );
      const liveItemsRes = await client.query(
        `SELECT oi.id AS order_item_id, oi.order_id, oi.item_name, oi.quantity,
                oi.variations, oi.special_instructions
         FROM order_items oi
         JOIN orders o ON oi.order_id = o.id
         WHERE oi.order_id = ANY($1::int[]) AND o.status != 'cancelled'
         ORDER BY oi.order_id ASC, oi.id ASC`,
        [targetOrderIds]
      );

      if (liveItemsRes.rows.length > 0) {
        items = liveItemsRes.rows.map((r) => ({
          orderItemId: r.order_item_id,
          orderId: r.order_id,
          itemName: r.item_name,
          quantity: Number(r.quantity),
          variations: r.variations || null,
          specialInstructions: r.special_instructions || null,
        }));
      }
      if (liveOrdersRes.rows.length > 0) {
        displayOrderNumbers = liveOrdersRes.rows.map((r) => Number(r.daily_order_number || r.id));
        orderNotes = liveOrdersRes.rows.flatMap((o) => buildOrderKotNotes(o));
      }
    }

    const settings = await getCafeSettings();
    const rendered = renderKotTicket({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      kotNumber: targetKot.kot_number,
      tableNumber: String(targetKot.table_number),
      orderNumbers: displayOrderNumbers,
      createdAt: targetKot.created_at,
      items,
      orderNotes,
      isReprint: true,
      profile: settings,
    });

    const jobInsert = await client.query(
      `INSERT INTO print_jobs (
        session_id, table_number, print_type, kot_id, is_reprint,
        status, idempotency_key, escpos_payload, preview_text, created_at
      ) VALUES ($1, $2, 'KOT', $3, TRUE, 'PENDING', $4, $5, $6, NOW())
      RETURNING *`,
      [
        targetKot.session_id,
        String(targetKot.table_number),
        targetKot.id,
        `kot-reprint-${targetKot.id}-${targetKot.reprint_count}-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
      ]
    );
    createdJob = jobInsert.rows[0];

    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: "Failed to reprint KOT", details: err.message });
    return;
  } finally {
    client.release();
  }

  const dispatchResult = await dispatchPrintJob({
    ...createdJob,
    metadata: { ticketNumber: targetKot.kot_number, isReprint: true },
  });
  const finalJob = await applyJobStatusToDb(createdJob.id, dispatchResult);

  res.status(finalJob.status === "PRINTED" ? 200 : 202).json({
    kot: targetKot,
    printJob: finalJob,
  });
});

// POST /api/sessions/:id/bill - Generate & print Customer Bill without closing session or marking paid
router.post("/sessions/:id/bill", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  const sessionId = parseInt(String(req.params.id), 10);
  const allowReprint = Boolean(req.body?.reprint);
  const client = await pool.connect();

  let targetInvoice: any = null;
  let printJobToDispatch: any = null;
  let alreadyGenerated = false;

  try {
    await client.query("BEGIN");

    // Lock session row to prevent concurrent duplicate invoice generation
    const sessionRes = await client.query(
      "SELECT id, table_number, status, is_paid, payment_method, COALESCE(upi_amount, 0) AS upi_amount, COALESCE(cash_amount, 0) AS cash_amount, COALESCE(manual_discount, 0) AS manual_discount FROM table_sessions WHERE id = $1 FOR UPDATE",
      [sessionId]
    );
    if (sessionRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Table session not found" });
      return;
    }
    const session = sessionRes.rows[0];

    const ordersRes = await client.query(
      `SELECT o.id, o.table_id, o.subtotal, o.discount, o.promo_code, o.tax, o.total, o.is_paid
       FROM orders o
       WHERE o.session_id = $1 AND o.status != 'cancelled'
       ORDER BY o.created_at ASC, o.id ASC`,
      [sessionId]
    );

    if (ordersRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Cannot generate bill: no active orders in this table session." });
      return;
    }

    const orderIds = ordersRes.rows.map((o) => o.id);
    const itemsRes = await client.query(
      `SELECT id, order_id, item_name, quantity, price
       FROM order_items
       WHERE order_id = ANY($1)
       ORDER BY order_id ASC, id ASC`,
      [orderIds]
    );

    const itemsByOrder = new Map<number, any[]>();
    for (const it of itemsRes.rows) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id)!.push(it);
    }

    const paymentStatus: "paid" | "unpaid" =
      session.is_paid || session.status !== "active" ? "paid" : "unpaid";
    const paymentMethod: string | null =
      session.payment_method === "Partial"
        ? `Partial: UPI ${Number(session.upi_amount || 0).toFixed(0)} + Cash ${Number(session.cash_amount || 0).toFixed(0)}`
        : session.payment_method || null;
    const manualDiscount = Number(session.manual_discount || 0);

    const ordersWithItems = ordersRes.rows.map((o) => ({
      ...o,
      items: itemsByOrder.get(o.id) || [],
    }));
    const billSignature = buildBillSignature(ordersWithItems, {
      paymentStatus,
      paymentMethod,
      manualDiscount,
    });

    const subtotal = ordersRes.rows.reduce((s, o) => s + Number(o.subtotal || 0), 0);
    const orderDiscounts = ordersRes.rows.reduce((s, o) => s + Number(o.discount || 0), 0);
    const discountAmount = Math.round((orderDiscounts + manualDiscount) * 100) / 100;
    const taxAmount = ordersRes.rows.reduce((s, o) => s + Number(o.tax || 0), 0);
    const rawOrderTotal = ordersRes.rows.reduce((s, o) => s + Number(o.total || 0), 0);
    const grandTotal = Math.max(0, Math.round((rawOrderTotal - manualDiscount) * 100) / 100);
    const promoCodes = Array.from(
      new Set(ordersRes.rows.map((o) => o.promo_code).filter((c) => Boolean(c)))
    ) as string[];

    const itemsSnapshot = itemsRes.rows.map((it) => ({
      orderItemId: it.id,
      orderId: it.order_id,
      itemName: it.item_name,
      quantity: Number(it.quantity),
      unitPrice: Number(it.price),
      lineTotal: Math.round(Number(it.price) * Number(it.quantity) * 100) / 100,
    }));

    const existingInvRes = await client.query(
      `SELECT * FROM invoice_records
       WHERE session_id = $1 AND is_superseded = FALSE
       LIMIT 1`,
      [sessionId]
    );

    const settings = await getCafeSettings();
    if (settings.allow_customer_bill_print === false) {
      await client.query("ROLLBACK");
      res.status(403).json({
        error: "Customer bill printing is currently disabled in Printer Management.",
        code: "CUSTOMER_BILL_PRINT_DISABLED",
      });
      return;
    }

    if (existingInvRes.rows.length > 0 && existingInvRes.rows[0].bill_signature === billSignature) {
      targetInvoice = existingInvRes.rows[0];
      alreadyGenerated = true;

      // Check existing print job state for this invoice
      const existingJobRes = await client.query(
        `SELECT * FROM print_jobs
         WHERE invoice_id = $1
         ORDER BY id DESC
         LIMIT 1`,
        [targetInvoice.id]
      );
      const latestJob = existingJobRes.rows[0];

      if (latestJob && latestJob.status === "UNCERTAIN" && !req.body?.forceAfterUncertain) {
        await client.query("COMMIT");
        res.status(409).json({
          invoice: targetInvoice,
          printJob: latestJob,
          alreadyGenerated: true,
          code: "UNCERTAIN_JOB_EXISTS",
          error: "Latest bill print job status is UNCERTAIN. Check the physical printer receipt and resolve it in Printer Management before reprinting.",
        });
        return;
      }

      if (latestJob && (latestJob.status === "PENDING" || latestJob.status === "PROCESSING")) {
        await client.query("COMMIT");
        res.status(202).json({
          invoice: targetInvoice,
          printJob: latestJob,
          alreadyGenerated: true,
          message: `Bill ${targetInvoice.invoice_number} is already queued for printing.`,
        });
        return;
      }

      if (latestJob && latestJob.status === "FAILED") {
        // Re-attempt failed original print without creating a new invoice or marking reprint
        await client.query(
          `UPDATE print_jobs SET status = 'PENDING', error_message = NULL, next_retry_at = NULL WHERE id = $1`,
          [latestJob.id]
        );
        printJobToDispatch = latestJob;
      } else if (allowReprint) {
        await client.query(
          `UPDATE invoice_records SET reprint_count = reprint_count + 1, updated_at = NOW() WHERE id = $1`,
          [targetInvoice.id]
        );
        const billPayload = buildCustomerBillPayload({
          settings,
          invoiceNumber: targetInvoice.invoice_number,
          tableNumber: String(session.table_number),
          sessionId,
          createdAt: targetInvoice.created_at,
          items: itemsSnapshot,
          subtotal,
          discountAmount,
          promoCodes,
          taxAmount,
          grandTotal,
          paymentStatus,
          paymentMethod,
          isReprint: true,
          profile: settings,
        });
        const rendered = renderCustomerInvoice({
          cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
          cafeTagline: settings.tagline,
          cafeAddress: settings.address,
          cafePhone: settings.phone_number || settings.whatsapp_number || null,
          gstin: settings.gstin,
          logoUrl: settings.logo_url,
          invoiceNumber: targetInvoice.invoice_number,
          tableNumber: String(session.table_number),
          sessionId,
          createdAt: targetInvoice.created_at,
          items: itemsSnapshot,
          subtotal,
          discountAmount,
          promoCodes,
          taxAmount,
          grandTotal,
          paymentStatus,
          paymentMethod,
          isReprint: true,
          profile: settings,
        });
        const jobInsert = await client.query(
          `INSERT INTO print_jobs (
            session_id, table_id, table_number, print_type, invoice_id, is_reprint,
            status, printer_name, idempotency_key, escpos_payload, preview_text, payload_json, created_at
          ) VALUES ($1, $2, $3, 'INVOICE', $4, TRUE, 'PENDING', $5, $6, $7, $8, $9, NOW())
          RETURNING *`,
          [
            sessionId,
            ordersRes.rows[0]?.table_id || null,
            String(session.table_number),
            targetInvoice.id,
            settings.selected_printer_name || null,
            `inv-reprint-${targetInvoice.id}-${crypto.randomUUID()}`,
            rendered.escposBase64,
            rendered.previewText,
            JSON.stringify(billPayload),
          ]
        );
        printJobToDispatch = jobInsert.rows[0];
      } else {
        await client.query("COMMIT");
        res.status(200).json({
          invoice: targetInvoice,
          printJob: latestJob || null,
          alreadyGenerated: true,
          message: `Bill ${targetInvoice.invoice_number} is already generated. Use Reprint Bill to print another copy.`,
        });
        return;
      }
    } else {
      // Either first invoice for session OR session orders changed since prior invoice
      if (existingInvRes.rows.length > 0) {
        await client.query(
          `UPDATE invoice_records SET is_superseded = TRUE, updated_at = NOW() WHERE id = $1`,
          [existingInvRes.rows[0].id]
        );
      }

      const seqRes = await client.query("SELECT nextval('invoice_number_seq') AS seq");
      const invoiceNumber = `INV-${String(seqRes.rows[0].seq).padStart(5, "0")}`;

      const invInsert = await client.query(
        `INSERT INTO invoice_records (
          invoice_number, session_id, table_number, bill_signature, items_snapshot,
          subtotal, discount_amount, tax_amount, tax_breakdown, discount_breakdown,
          grand_total, payment_status, payment_method, is_superseded, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, FALSE, NOW(), NOW())
        RETURNING *`,
        [
          invoiceNumber,
          sessionId,
          String(session.table_number),
          billSignature,
          JSON.stringify(itemsSnapshot),
          subtotal,
          discountAmount,
          taxAmount,
          JSON.stringify({ totalTax: taxAmount }),
          JSON.stringify({ totalDiscount: discountAmount, promoCodes }),
          grandTotal,
          paymentStatus,
          paymentMethod,
        ]
      );
      targetInvoice = invInsert.rows[0];

      const rendered = renderCustomerInvoice({
        cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
        cafeTagline: settings.tagline,
        cafeAddress: settings.address,
        cafePhone: settings.phone_number || settings.whatsapp_number || null,
        gstin: settings.gstin,
        logoUrl: settings.logo_url,
        invoiceNumber,
        tableNumber: String(session.table_number),
        sessionId,
        createdAt: targetInvoice.created_at,
        items: itemsSnapshot,
        subtotal,
        discountAmount,
        promoCodes,
        taxAmount,
        grandTotal,
        paymentStatus,
        paymentMethod,
        isReprint: false,
        profile: settings,
      });

      const billPayload = buildCustomerBillPayload({
        settings,
        invoiceNumber,
        tableNumber: String(session.table_number),
        sessionId,
        createdAt: targetInvoice.created_at,
        items: itemsSnapshot,
        subtotal,
        discountAmount,
        promoCodes,
        taxAmount,
        grandTotal,
        paymentStatus,
        paymentMethod,
        isReprint: false,
        profile: settings,
      });

      const jobInsert = await client.query(
        `INSERT INTO print_jobs (
          session_id, table_id, table_number, print_type, invoice_id, is_reprint,
          status, printer_name, idempotency_key, escpos_payload, preview_text, payload_json, created_at
        ) VALUES ($1, $2, $3, 'INVOICE', $4, FALSE, 'PENDING', $5, $6, $7, $8, $9, NOW())
        RETURNING *`,
        [
          sessionId,
          ordersRes.rows[0]?.table_id || null,
          String(session.table_number),
          targetInvoice.id,
          settings.selected_printer_name || null,
          `inv-orig-${targetInvoice.id}-${crypto.randomUUID()}`,
          rendered.escposBase64,
          rendered.previewText,
          JSON.stringify(billPayload),
        ]
      );
      printJobToDispatch = jobInsert.rows[0];
    }

    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err?.code === "23505") {
      res.status(409).json({
        error: "Bill generation already in progress for this session.",
        code: "DUPLICATE_INVOICE_PREVENTED",
      });
      return;
    }
    res.status(500).json({ error: "Failed to generate bill", details: err.message });
    return;
  } finally {
    client.release();
  }

  const dispatchResult = await dispatchPrintJob({
    ...printJobToDispatch,
    metadata: {
      ticketNumber: targetInvoice.invoice_number,
      sessionId,
      tableNumber: targetInvoice.table_number,
    },
  });
  const finalJob = await applyJobStatusToDb(printJobToDispatch.id, dispatchResult);
  const printerOnline = await isAnyPrinterOnlineNow();

  res.status(finalJob.status === "PRINTED" ? 200 : 202).json({
    invoice: targetInvoice,
    printJob: finalJob,
    alreadyGenerated,
    printerOnline,
  });
});

// POST /api/invoices/:id/reprint - Reprint an existing invoice without creating a duplicate invoice
router.post("/invoices/:id/reprint", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  const invoiceId = parseInt(String(req.params.id), 10);
  const client = await pool.connect();

  let invoice: any = null;
  let createdJob: any = null;

  try {
    await client.query("BEGIN");

    const invRes = await client.query(
      `UPDATE invoice_records
       SET reprint_count = reprint_count + 1, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [invoiceId]
    );
    if (invRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Invoice record not found" });
      return;
    }
    invoice = invRes.rows[0];

    const settings = await getCafeSettings();
    if (settings.allow_customer_bill_print === false) {
      await client.query("ROLLBACK");
      res.status(403).json({
        error: "Customer bill printing is currently disabled in Printer Management.",
        code: "CUSTOMER_BILL_PRINT_DISABLED",
      });
      return;
    }

    const itemsSnapshot = Array.isArray(invoice.items_snapshot) ? invoice.items_snapshot : [];
    const promoCodes = invoice.discount_breakdown?.promoCodes || [];

    const billPayload = buildCustomerBillPayload({
      settings,
      invoiceNumber: invoice.invoice_number,
      tableNumber: String(invoice.table_number),
      sessionId: invoice.session_id,
      createdAt: invoice.created_at,
      items: itemsSnapshot,
      subtotal: Number(invoice.subtotal),
      discountAmount: Number(invoice.discount_amount),
      promoCodes,
      taxAmount: Number(invoice.tax_amount),
      grandTotal: Number(invoice.grand_total),
      paymentStatus: invoice.payment_status === "paid" ? "paid" : "unpaid",
      paymentMethod: invoice.payment_method || null,
      isReprint: true,
      profile: settings,
    });

    const rendered = renderCustomerInvoice({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      cafeTagline: settings.tagline,
      cafeAddress: settings.address,
      cafePhone: settings.phone_number || settings.whatsapp_number || null,
      gstin: settings.gstin,
      logoUrl: settings.logo_url,
      invoiceNumber: invoice.invoice_number,
      tableNumber: String(invoice.table_number),
      sessionId: invoice.session_id,
      createdAt: invoice.created_at,
      items: itemsSnapshot,
      subtotal: Number(invoice.subtotal),
      discountAmount: Number(invoice.discount_amount),
      promoCodes,
      taxAmount: Number(invoice.tax_amount),
      grandTotal: Number(invoice.grand_total),
      paymentStatus: invoice.payment_status === "paid" ? "paid" : "unpaid",
      paymentMethod: invoice.payment_method || null,
      isReprint: true,
      profile: settings,
    });

    const jobInsert = await client.query(
      `INSERT INTO print_jobs (
        session_id, table_number, print_type, invoice_id, is_reprint,
        status, printer_name, idempotency_key, escpos_payload, preview_text, payload_json, created_at
      ) VALUES ($1, $2, 'INVOICE', $3, TRUE, 'PENDING', $4, $5, $6, $7, $8, NOW())
      RETURNING *`,
      [
        invoice.session_id,
        String(invoice.table_number),
        invoice.id,
        settings.selected_printer_name || null,
        `inv-reprint-${invoice.id}-${invoice.reprint_count}-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
        JSON.stringify(billPayload),
      ]
    );
    createdJob = jobInsert.rows[0];

    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: "Failed to reprint invoice", details: err.message });
    return;
  } finally {
    client.release();
  }

  const dispatchResult = await dispatchPrintJob({
    ...createdJob,
    metadata: { ticketNumber: invoice.invoice_number, isReprint: true },
  });
  const finalJob = await applyJobStatusToDb(createdJob.id, dispatchResult);

  res.status(finalJob.status === "PRINTED" ? 200 : 202).json({
    invoice,
    printJob: finalJob,
  });
});

// POST /api/print-jobs/:id/retry - Retry a failed or pending print job
router.post("/print-jobs/:id/retry", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    const jobId = parseInt(String(req.params.id), 10);
    const jobRes = await query("SELECT * FROM print_jobs WHERE id = $1", [jobId]);
    if (jobRes.rows.length === 0) {
      res.status(404).json({ error: "Print job not found" });
      return;
    }
    const job = jobRes.rows[0];
    if (job.status === "PRINTED") {
      res.json({ printJob: job, message: "Print job already completed" });
      return;
    }

    await query(
      `UPDATE print_jobs
       SET status = 'PENDING', error_message = NULL, next_retry_at = NULL, retry_count = retry_count + 1
       WHERE id = $1`,
      [jobId]
    );

    if (await hasRegisteredOutboundAgents()) {
      const liveOnline = await hasLiveOnlineOutboundAgent();
      const waitPromise = liveOnline ? waitForJobSettlement(jobId, 4500) : null;
      notifyPrintAgentJobReady();
      const refreshed = await applyJobStatusToDb(jobId, {
        status: "PENDING",
        printerName: job.printer_name || null,
        errorMessage: null,
        nextRetryAt: null,
      });
      const settled = waitPromise ? await waitPromise : null;
      const finalJob = settled || refreshed;
      res.status(finalJob.status === "PRINTED" ? 200 : 202).json({ printJob: finalJob });
      return;
    }

    let result;
    try {
      const svcJob = await triggerRetryOnService(jobId);
      result = {
        status: svcJob?.status || "PENDING",
        printerName: svcJob?.printerName,
        errorMessage: svcJob?.errorMessage || null,
        retryCount: svcJob?.retryCount,
        printedAt: svcJob?.printedAt,
      };
    } catch {
      // Service may have lost memory or was restarted before receiving it; re-dispatch full payload
      result = await dispatchPrintJob(job);
    }

    const updated = await applyJobStatusToDb(jobId, result);
    res.status(updated.status === "PRINTED" ? 200 : 202).json({ printJob: updated });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to retry print job", details: err.message });
  }
});

// GET /api/printing/agents - List registered outbound Windows print agents (never exposes token hashes)
router.get("/printing/agents", requirePermission("printers"), async (_req: Request, res: Response) => {
  try {
    const result = await query(
      `SELECT id, agent_id, label, printer_name, printer_online, printer_reason,
              available_printers, status, agent_version, is_active,
              last_heartbeat_at, created_at, updated_at,
              (is_active AND last_heartbeat_at IS NOT NULL AND last_heartbeat_at > NOW() - INTERVAL '45 seconds') AS is_live
       FROM print_agents
       ORDER BY created_at DESC, id DESC`
    );
    res.json({ agents: result.rows });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to load print agents", details: err.message });
  }
});

// POST /api/printing/agents - Generate new agentId + secret token (token returned ONCE)
router.post("/printing/agents", requirePermission("printers"), async (req: Request, res: Response) => {
  try {
    const rawLabel = typeof req.body?.label === "string" ? req.body.label.trim() : "";
    const label = rawLabel ? rawLabel.slice(0, 80) : "Cafe Counter Windows PC";
    const agentId = `win-agent-${crypto.randomBytes(4).toString("hex")}`;
    const agentToken = crypto.randomBytes(24).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(agentToken).digest("hex");

    const inserted = await query(
      `INSERT INTO print_agents (agent_id, token_hash, label, status, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, 'OFFLINE', TRUE, NOW(), NOW())
       RETURNING id, agent_id, label, status, is_active, created_at`,
      [agentId, tokenHash, label]
    );

    const forwardedProto = req.get("x-forwarded-proto") || req.protocol || "https";
    const forwardedHost = (req.get("x-forwarded-host") || req.get("host") || "menu.theaveniq.site").split(",")[0].trim();
    const backendUrl = `${forwardedProto}://${forwardedHost}`;

    res.status(201).json({
      agent: inserted.rows[0],
      agentId,
      agentToken,
      configTemplate: {
        backendUrl,
        agentId,
        agentToken,
        printerName: "",
        paperWidth: 80,
        printableWidthMm: 72,
        columns: 48,
        font: "A",
        leftMarginDots: 0,
        printableWidthDots: 0,
        marginLeft: 0,
        characterEncoding: "cp437",
        cutEnabled: true,
        pollingIntervalMs: 3000,
        heartbeatIntervalMs: 15000,
        maxRetries: 5,
        logLevel: "info",
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to generate print agent credentials", details: err.message });
  }
});

// DELETE /api/printing/agents/:agentId - Revoke/remove a Windows print agent
router.delete("/printing/agents/:agentId", requirePermission("printers"), async (req: Request, res: Response) => {
  try {
    const agentId = String(req.params.agentId || "").trim();
    if (!agentId) {
      res.status(400).json({ error: "Invalid agentId" });
      return;
    }
    const del = await query("DELETE FROM print_agents WHERE agent_id = $1 RETURNING agent_id", [agentId]);
    if (del.rows.length === 0) {
      res.status(404).json({ error: "Print agent not found" });
      return;
    }
    res.json({ ok: true, agentId });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to revoke print agent", details: err.message });
  }
});

// PATCH /api/printing/settings - Update auto KOT, customer bill toggle & printer calibration/layout
router.patch("/printing/settings", requirePermission("printers"), async (req: Request, res: Response) => {
  try {
    const {
      autoPrintKot,
      allowCustomerBillPrint,
      selectedPrinterName,
      paperWidthMm,
      printableWidthMm,
      columns,
      leftMarginDots,
      printableWidthDots,
      font,
      cutEnabled,
      horizontalOffsetMm,
    } = req.body || {};
    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (typeof autoPrintKot === "boolean") {
      updates.push(`auto_print_kot = $${idx++}`);
      values.push(autoPrintKot);
    }
    if (typeof allowCustomerBillPrint === "boolean") {
      updates.push(`allow_customer_bill_print = $${idx++}`);
      values.push(allowCustomerBillPrint);
    }
    if (selectedPrinterName !== undefined) {
      const cleaned =
        selectedPrinterName === null || String(selectedPrinterName).trim() === ""
          ? null
          : String(selectedPrinterName).trim().slice(0, 120);
      updates.push(`selected_printer_name = $${idx++}`);
      values.push(cleaned);
    }
    if (paperWidthMm !== undefined) {
      updates.push(`printer_paper_width_mm = $${idx++}`);
      values.push(Number(paperWidthMm) === 58 ? 58 : 80);
    }
    if (printableWidthMm !== undefined) {
      updates.push(`printer_printable_width_mm = $${idx++}`);
      values.push(Math.min(80, Math.max(40, Math.round(Number(printableWidthMm) || 72))));
    }
    if (columns !== undefined) {
      updates.push(`printer_columns = $${idx++}`);
      values.push(Math.min(64, Math.max(24, Math.round(Number(columns) || 48))));
    }
    if (leftMarginDots !== undefined) {
      updates.push(`printer_left_margin_dots = $${idx++}`);
      values.push(Math.min(240, Math.max(0, Math.round(Number(leftMarginDots) || 0))));
    }
    if (printableWidthDots !== undefined) {
      updates.push(`printer_printable_width_dots = $${idx++}`);
      values.push(Math.min(640, Math.max(0, Math.round(Number(printableWidthDots) || 0))));
    }
    if (font !== undefined) {
      updates.push(`printer_font = $${idx++}`);
      values.push(String(font).toUpperCase() === "B" ? "B" : "A");
    }
    if (typeof cutEnabled === "boolean") {
      updates.push(`printer_cut_enabled = $${idx++}`);
      values.push(cutEnabled);
    }
    if (horizontalOffsetMm !== undefined) {
      const clampedOffset = Math.min(15, Math.max(-15, Math.round(Number(horizontalOffsetMm || 0) * 10) / 10));
      updates.push(`printer_horizontal_offset_mm = $${idx++}`);
      values.push(clampedOffset);
    }

    if (updates.length === 0) {
      res.status(400).json({ error: "No printer settings provided to update." });
      return;
    }

    const updated = await query(
      `UPDATE restaurant_settings
       SET ${updates.join(", ")}
       WHERE id = (SELECT id FROM restaurant_settings LIMIT 1)
       RETURNING auto_print_kot, allow_customer_bill_print, selected_printer_name,
                 printer_paper_width_mm, printer_printable_width_mm, printer_columns,
                 printer_left_margin_dots, printer_printable_width_dots, printer_horizontal_offset_mm,
                 printer_font, printer_cut_enabled`,
      values
    );

    const row = updated.rows[0] || {};
    res.json({
      autoPrintKot: row.auto_print_kot !== false,
      allowCustomerBillPrint: row.allow_customer_bill_print !== false,
      selectedPrinterName: row.selected_printer_name || null,
      layout: normalizePrinterProfile(row),
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update printer settings", details: err.message });
  }
});

// POST /api/printing/test-print - Enqueue a diagnostic 80mm Test Receipt job
router.post("/printing/test-print", requirePermission("printers"), async (req: Request, res: Response) => {
  try {
    const settings = await getCafeSettings();
    const requestedPrinter =
      typeof req.body?.printerName === "string" && req.body.printerName.trim()
        ? req.body.printerName.trim().slice(0, 120)
        : settings.selected_printer_name || null;

    const agentRes = await query(
      `SELECT label, printer_name FROM print_agents WHERE is_active = TRUE ORDER BY last_heartbeat_at DESC NULLS LAST LIMIT 1`
    );
    const activeAgent = agentRes.rows[0];
    const targetPrinter = requestedPrinter || activeAgent?.printer_name || null;

    const rendered = renderTestReceipt({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      printerName: targetPrinter,
      agentLabel: activeAgent?.label || null,
      createdAt: new Date(),
      profile: settings,
    });

    const payloadJson = {
      type: "TEST",
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      printerName: targetPrinter,
      agentLabel: activeAgent?.label || null,
      createdAt: new Date().toISOString(),
    };

    const inserted = await query(
      `INSERT INTO print_jobs (
        table_number, print_type, is_reprint, status, printer_name,
        idempotency_key, escpos_payload, preview_text, payload_json, created_at
      ) VALUES ('TEST', 'TEST', FALSE, 'PENDING', $1, $2, $3, $4, $5, NOW())
      RETURNING *`,
      [
        targetPrinter,
        `test-print-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
        JSON.stringify(payloadJson),
      ]
    );
    const job = inserted.rows[0];

    const dispatchResult = await dispatchPrintJob({
      ...job,
      metadata: { ticketNumber: "TEST-PRINT", isTest: true },
    });
    const finalJob = await applyJobStatusToDb(job.id, dispatchResult);

    res.status(finalJob.status === "PRINTED" ? 200 : 202).json({ printJob: finalJob });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to queue test print", details: err.message });
  }
});

// POST /api/printing/calibration-print - Enqueue hardware printable-area & ruler calibration sheet
router.post("/printing/calibration-print", requirePermission("printers"), async (req: Request, res: Response) => {
  try {
    const settings = await getCafeSettings();
    const overrideProfile = req.body?.profile
      ? normalizePrinterProfile({ ...settings, ...req.body.profile })
      : normalizePrinterProfile(settings);

    const agentRes = await query(
      `SELECT label, printer_name FROM print_agents WHERE is_active = TRUE ORDER BY last_heartbeat_at DESC NULLS LAST LIMIT 1`
    );
    const activeAgent = agentRes.rows[0];
    const targetPrinter = settings.selected_printer_name || activeAgent?.printer_name || null;

    const rendered = renderCalibrationReceipt({
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      printerName: targetPrinter,
      profile: overrideProfile,
    });

    const payloadJson = {
      type: "CALIBRATION",
      cafeName: settings.restaurant_name || "Kusum Kunja Cafe",
      printerName: targetPrinter,
      profile: overrideProfile,
    };

    const inserted = await query(
      `INSERT INTO print_jobs (
        table_number, print_type, is_reprint, status, printer_name,
        idempotency_key, escpos_payload, preview_text, payload_json, created_at
      ) VALUES ('CAL', 'CALIBRATION', FALSE, 'PENDING', $1, $2, $3, $4, $5, NOW())
      RETURNING *`,
      [
        targetPrinter,
        `cal-print-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
        JSON.stringify(payloadJson),
      ]
    );
    const job = inserted.rows[0];

    const dispatchResult = await dispatchPrintJob({
      ...job,
      metadata: { ticketNumber: "CALIBRATION", isCalibration: true },
    });
    const finalJob = await applyJobStatusToDb(job.id, dispatchResult);

    res.status(finalJob.status === "PRINTED" ? 200 : 202).json({
      printJob: finalJob,
      previewText: rendered.previewText,
      profile: overrideProfile,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to queue calibration print", details: err.message });
  }
});

// POST /api/print-jobs/:id/resolve-uncertain - Explicitly resolve an UNCERTAIN job after physical check
router.post("/print-jobs/:id/resolve-uncertain", requirePermission("printers", "orders"), async (req: Request, res: Response) => {
  try {
    const jobId = parseInt(String(req.params.id), 10);
    const resolution = String(req.body?.resolution || "").toUpperCase();
    if (resolution !== "MARK_PRINTED" && resolution !== "REPRINT") {
      res.status(400).json({ error: "resolution must be MARK_PRINTED or REPRINT" });
      return;
    }

    const jobRes = await query("SELECT * FROM print_jobs WHERE id = $1", [jobId]);
    if (jobRes.rows.length === 0) {
      res.status(404).json({ error: "Print job not found" });
      return;
    }
    const job = jobRes.rows[0];
    if (job.status !== "UNCERTAIN" && job.status !== "FAILED") {
      res.status(409).json({ error: `Job #${jobId} is ${job.status}, not UNCERTAIN.` });
      return;
    }

    if (resolution === "MARK_PRINTED") {
      const finalized = await applyJobStatusToDb(jobId, {
        status: "PRINTED",
        printerName: job.printer_name || null,
        errorMessage: null,
        printedAt: new Date().toISOString(),
        uncertainReason: null,
      });
      res.json({ printJob: finalized });
      return;
    }

    // REPRINT: finalize original history row as FAILED (replaced by explicit reprint) and create a new job
    await applyJobStatusToDb(jobId, {
      status: "FAILED",
      errorMessage: "Marked unprinted after UNCERTAIN check; superseded by manual reprint.",
      uncertainReason: job.uncertain_reason || "Resolved via manual reprint",
    });

    const newJobRes = await query(
      `INSERT INTO print_jobs (
        session_id, table_id, table_number, print_type, order_id, kot_id, invoice_id,
        is_reprint, status, printer_name, idempotency_key, escpos_payload, preview_text, payload_json, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, 'PENDING', $8, $9, $10, $11, $12, NOW())
      RETURNING *`,
      [
        job.session_id,
        job.table_id,
        job.table_number,
        job.print_type,
        job.order_id,
        job.kot_id,
        job.invoice_id,
        job.printer_name,
        `resolve-reprint-${job.id}-${crypto.randomUUID()}`,
        job.escpos_payload,
        job.preview_text,
        job.payload_json ? JSON.stringify(job.payload_json) : null,
      ]
    );
    const createdReprint = newJobRes.rows[0];
    await applyJobStatusToDb(createdReprint.id, { status: "PENDING" });

    res.status(202).json({ printJob: createdReprint, supersededJobId: jobId });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to resolve uncertain print job", details: err.message });
  }
});

export default router;
