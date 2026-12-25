import crypto from "crypto";
import { pool, query } from "../db/index.js";
import { renderKotTicket } from "./printTemplates.js";
import { applyJobStatusToDb, dispatchPrintJob } from "./printerClient.js";

export function buildOrderKotNotes(order: {
  id: number;
  daily_order_number?: number | null;
  pickup_time?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  notes?: string | null;
}) {
  const displayOrderNum = Number(order.daily_order_number || order.id);
  const pickupSummary = order.pickup_time
    ? `Pickup: ${String(order.pickup_time).trim()}${order.customer_name ? ` | ${String(order.customer_name).trim()}` : ""}${order.customer_phone ? ` (${String(order.customer_phone).trim()})` : ""}`
    : "";
  const combinedNote = [pickupSummary, order.notes ? String(order.notes).trim() : ""].filter(Boolean).join(" — ");
  return combinedNote ? [{ orderId: displayOrderNum, note: combinedNote }] : [];
}

export async function enqueueOrderKotJob(
  orderId: number,
  options: { auto?: boolean; waitForPrint?: boolean } = {},
): Promise<
  | { skipped: true; reason: string }
  | { skipped: false; kot: any; printJob: any }
> {
  const client = await pool.connect();
  let createdKot: any = null;
  let createdJob: any = null;
  let structuredPayload: Record<string, any> | null = null;

  try {
    await client.query("BEGIN");

    const orderRes = await client.query(
      "SELECT id, daily_order_number, session_id, table_id, table_number, customer_name, customer_phone, pickup_time, status, notes, created_at FROM orders WHERE id = $1 FOR UPDATE",
      [orderId],
    );
    if (orderRes.rows.length === 0) {
      await client.query("ROLLBACK");
      if (options.auto) return { skipped: true, reason: "ORDER_NOT_FOUND" };
      throw Object.assign(new Error("Order not found"), { status: 404 });
    }

    const order = orderRes.rows[0];
    if (order.status === "cancelled") {
      await client.query("ROLLBACK");
      if (options.auto) return { skipped: true, reason: "ORDER_CANCELLED" };
      throw Object.assign(new Error("Cannot print KOT for a cancelled order"), { status: 400 });
    }

    const allItemsRes = await client.query(
      `SELECT
        oi.id AS order_item_id,
        oi.order_id,
        oi.item_name,
        oi.quantity,
        oi.variations,
        oi.special_instructions,
        koi.kot_id
       FROM order_items oi
       LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
       WHERE oi.order_id = $1
       ORDER BY oi.id ASC`,
      [orderId],
    );

    const hasUnprintedItems = allItemsRes.rows.some((r) => !r.kot_id);
    if (allItemsRes.rows.length === 0 || !hasUnprintedItems) {
      await client.query("ROLLBACK");
      if (options.auto) return { skipped: true, reason: "NO_UNPRINTED_ITEMS" };
      throw Object.assign(
        new Error("All items in this order already have a KOT printed. Use Reprint KOT instead."),
        { status: 409, code: "NO_UNPRINTED_ITEMS" },
      );
    }

    const settingsRes = await query(
      `SELECT restaurant_name, selected_printer_name,
              printer_paper_width_mm, printer_printable_width_mm, printer_columns,
              printer_left_margin_dots, printer_printable_width_dots, printer_horizontal_offset_mm,
              printer_font, printer_cut_enabled
       FROM restaurant_settings LIMIT 1`,
    );
    const settings = settingsRes.rows[0] || {};
    const cafeName = settings.restaurant_name || "Kusum Kunja Cafe";

    const seqRes = await client.query("SELECT nextval('kot_number_seq') AS seq");
    const kotNumber = `KOT-${String(seqRes.rows[0].seq).padStart(5, "0")}`;
    const tableNum = String(order.table_number || order.table_id || "1");
    const displayOrderNum = Number(order.daily_order_number || order.id);
    const orderNotes = buildOrderKotNotes(order);

    const itemsSnapshot = allItemsRes.rows.map((r) => ({
      orderItemId: r.order_item_id,
      orderId: r.order_id,
      itemName: r.item_name,
      quantity: Number(r.quantity),
      variations: r.variations || null,
      specialInstructions: r.special_instructions || null,
    }));

    const rendered = renderKotTicket({
      cafeName,
      kotNumber,
      tableNumber: tableNum,
      orderNumbers: [displayOrderNum],
      createdAt: order.created_at || new Date(),
      items: itemsSnapshot,
      orderNotes,
      isReprint: false,
      profile: settings,
    });

    structuredPayload = {
      type: "KITCHEN_TICKET",
      cafeName,
      kotNumber,
      orderNumber: displayOrderNum,
      orderNumbers: [displayOrderNum],
      tableNumber: tableNum,
      orderType: order.pickup_time ? "PICKUP" : "DINE-IN",
      createdAt: (order.created_at ? new Date(order.created_at) : new Date()).toISOString(),
      items: itemsSnapshot,
      orderNotes,
      isReprint: false,
    };

    const kotInsert = await client.query(
      `INSERT INTO kot_records (
        kot_number, session_id, table_number, order_ids, items_snapshot, status, is_reprint, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'PENDING', FALSE, NOW())
      RETURNING *`,
      [
        kotNumber,
        order.session_id || null,
        tableNum,
        JSON.stringify([order.id]),
        JSON.stringify({ items: itemsSnapshot, orderNotes }),
      ],
    );
    createdKot = kotInsert.rows[0];

    await client.query("DELETE FROM kot_order_items WHERE order_id = $1", [order.id]);
    await client.query(
      `INSERT INTO kot_order_items (order_item_id, kot_id, order_id, created_at)
       SELECT u_item_id, $2, u_order_id, NOW()
       FROM unnest($1::int[], $3::int[]) AS t(u_item_id, u_order_id)`,
      [
        allItemsRes.rows.map((r) => Number(r.order_item_id)),
        createdKot.id,
        allItemsRes.rows.map((r) => Number(r.order_id)),
      ],
    );

    const jobInsert = await client.query(
      `INSERT INTO print_jobs (
        session_id, table_id, table_number, print_type, order_id, kot_id, is_reprint,
        status, printer_name, idempotency_key, escpos_payload, preview_text, payload_json, created_at
      ) VALUES ($1, $2, $3, 'KOT', $4, $5, FALSE, 'PENDING', $6, $7, $8, $9, $10, NOW())
      RETURNING *`,
      [
        order.session_id || null,
        order.table_id || null,
        tableNum,
        order.id,
        createdKot.id,
        settings.selected_printer_name || null,
        `kot-orig-${createdKot.id}-${crypto.randomUUID()}`,
        rendered.escposBase64,
        rendered.previewText,
        JSON.stringify(structuredPayload),
      ],
    );
    createdJob = jobInsert.rows[0];

    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    if (err?.code === "23505" && options.auto) {
      return { skipped: true, reason: "DUPLICATE_KOT_PREVENTED" };
    }
    throw err;
  } finally {
    client.release();
  }

  const dispatchPayload = {
    ...createdJob,
    metadata: { ticketNumber: createdKot.kot_number, orderId, tableNumber: createdKot.table_number },
  };

  if (options.waitForPrint !== true) {
    setImmediate(() => {
      dispatchPrintJob(dispatchPayload, { waitForSettlement: true })
        .then((dispatchResult) => applyJobStatusToDb(createdJob.id, dispatchResult))
        .catch((err) => {
          console.error("[kotQueue] Async print dispatch failed for job", createdJob.id, err?.message || err);
        });
    });

    return {
      skipped: false,
      kot: createdKot,
      printJob: createdJob,
    };
  }

  const dispatchResult = await dispatchPrintJob(dispatchPayload, { waitForSettlement: true });
  const finalJob = await applyJobStatusToDb(createdJob.id, dispatchResult);

  return {
    skipped: false,
    kot: { ...createdKot, status: finalJob.status },
    printJob: finalJob,
  };
}
