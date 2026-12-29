import { Router, Request, Response } from "express";
import crypto from "crypto";
import { query, pool } from "../db/index.js";
import {
  generateOrderAccessToken,
  getGuestTokenFromRequest,
  getOrderTokenFromRequest,
  verifyOrderAccessToken,
  hashGuestToken,
  setOrderTokenCookie,
} from "../lib/tokens.js";
import { hasAnyPermission, requirePermission, resolveAdminFromRequest } from "../lib/auth.js";
import {
  broadcastOrderCreated,
  broadcastOrderUpdated,
  broadcastOrderStatusChanged,
  broadcastOrderItemServedChanged,
  broadcastOrderDeleted,
  broadcastSessionCreated,
  broadcastSessionCartUpdated,
} from "../socket.js";
import { validateOfferCode, validateOfferById } from "./offers.js";
import { deductOrderRawMaterials, reverseOrderRawMaterials } from "./rawMaterials.js";
import { requireCustomerLocationOrAdmin } from "../lib/location.js";
import { createRateLimiter } from "../lib/security.js";
import { enqueueOrderKotJob } from "../lib/kotQueue.js";
import { isAnyPrinterOnlineNow } from "../lib/printerClient.js";
import { sendNewOrderPushNotification } from "../lib/pushNotifications.js";

const router = Router();

// ponytail: generous ceiling accommodates up to ~20 shared-WiFi tables while stopping spam floods
const orderCreateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 120,
  message: "Too many order submissions from this network. Please wait a moment.",
});

// Helper to check if request is from an active staff/admin allowed on Orders
async function isOrderStaff(req: Request): Promise<boolean> {
  const admin = await resolveAdminFromRequest(req);
  return hasAnyPermission(admin, ["orders"]);
}

async function allocateDailyOrderNumber(client: any): Promise<number> {
  const seqRes = await client.query(
    `INSERT INTO daily_order_counters (order_date, last_number)
     VALUES ((NOW() AT TIME ZONE 'Asia/Kolkata')::date, 1)
     ON CONFLICT (order_date)
     DO UPDATE SET last_number = daily_order_counters.last_number + 1
     RETURNING last_number`,
  );
  return Number(seqRes.rows[0].last_number);
}

async function findWalkinOnlyItemsInOrder(client: any, items: any[]): Promise<string[]> {
  const ids = items
    .map((it: any) => Number(it.menuItemId || it.menu_item_id || 0))
    .filter((id: number) => Number.isInteger(id) && id > 0);
  const names = items
    .map((it: any) => String(it.name || it.item_name || "").trim().toLowerCase())
    .filter((n: string) => n.length > 0);

  if (ids.length === 0 && names.length === 0) return [];

  const res = await client.query(
    `SELECT DISTINCT m.name
     FROM menu_items m
     JOIN categories c ON m.category_id = c.id
     WHERE (m.walkin_only = TRUE OR c.walkin_only = TRUE)
       AND (
         ($1::int[] IS NOT NULL AND m.id = ANY($1::int[]))
         OR ($2::text[] IS NOT NULL AND LOWER(TRIM(m.name)) = ANY($2::text[]))
       )`,
    [ids.length > 0 ? ids : null, names.length > 0 ? names : null],
  );
  return res.rows.map((r: any) => String(r.name));
}

/**
 * Resolves all menu items and quantities required for an order,
 * ensuring each item/component is consumed exactly once without double-counting.
 */
export async function resolveOrderInventoryRequirements(
  client: any,
  items: any[],
  offerId?: number | null
): Promise<Map<number, { menuItemId: number; name: string; quantity: number }>> {
  const reqMap = new Map<number, { menuItemId: number; name: string; quantity: number }>();
  let hasUnresolvedLineItems = false;

  // 1. Process regular line items in order
  for (const item of items) {
    let mId = item.menuItemId || item.menu_item_id;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemName = (item.name || item.item_name || "").trim();

    if (!mId && itemName) {
      const nameRes = await client.query(
        "SELECT id, name FROM menu_items WHERE LOWER(name) = LOWER($1) LIMIT 1",
        [itemName]
      );
      if (nameRes.rows.length > 0) {
        mId = nameRes.rows[0].id;
      } else {
        hasUnresolvedLineItems = true;
      }
    } else if (!mId) {
      hasUnresolvedLineItems = true;
    }

    if (mId) {
      const existing = reqMap.get(mId);
      if (existing) {
        existing.quantity += qty;
      } else {
        reqMap.set(mId, { menuItemId: mId, name: itemName || "Item", quantity: qty });
      }
    }
  }

  // 2. Combo items check:
  // In the customer flow, Add Combo places each component menu item directly into cart.items.
  // Each of those items is already resolved and added to reqMap in step 1.
  // We MUST NOT deduct them twice!
  // ONLY if the order line items included an abstract/unresolved bundle line item that did
  // not correspond to an existing menu item (e.g. { name: "Breakfast Combo Bundle" }),
  // expand the combo items for that unresolved bundle.
  if (offerId && hasUnresolvedLineItems) {
    const offerRes = await client.query(
      "SELECT id, offer_type, combo_items FROM offers WHERE id = $1",
      [Number(offerId)]
    );
    if (offerRes.rows.length > 0 && offerRes.rows[0].offer_type === "combo") {
      const rawComboItems = offerRes.rows[0].combo_items;
      const comboItems: Array<{ menuItemId?: number; name: string; quantity: number }> =
        Array.isArray(rawComboItems)
          ? rawComboItems
          : typeof rawComboItems === "string"
            ? JSON.parse(rawComboItems || "[]")
            : [];

      for (const ci of comboItems) {
        let ciId = ci.menuItemId;
        const ciQty = Math.max(1, Number(ci.quantity) || 1);
        if (!ciId && ci.name) {
          const nameRes = await client.query(
            "SELECT id, name FROM menu_items WHERE LOWER(name) = LOWER($1) LIMIT 1",
            [ci.name.trim()]
          );
          if (nameRes.rows.length > 0) {
            ciId = nameRes.rows[0].id;
          }
        }

        if (ciId) {
          // If already in reqMap from a resolved cart item, do NOT double-add!
          if (!reqMap.has(ciId)) {
            reqMap.set(ciId, { menuItemId: ciId, name: ci.name, quantity: ciQty });
          }
        }
      }
    }
  }

  return reqMap;
}

/**
 * Deducts stock transactionally for tracked menu items in an order.
 * Rejects with 400 INSUFFICIENT_STOCK if any tracked item has insufficient stock.
 */
export async function deductOrderInventory(
  client: any,
  orderId: number,
  items: any[],
  offerId?: number | null,
  isAppend: boolean = false
): Promise<void> {
  const reqMap = await resolveOrderInventoryRequirements(client, items, offerId);
  if (reqMap.size === 0) {
    // Even if no tracked finished goods, still deduct raw materials for items with configured recipes
    await deductOrderRawMaterials(client, orderId, items, isAppend);
    return;
  }

  const itemIds = Array.from(reqMap.keys());
  const itemRes = await client.query(
    `SELECT id, name, track_inventory, inventory_quantity, inventory_unit, low_stock_threshold
     FROM menu_items
     WHERE id = ANY($1)
     FOR UPDATE`,
    [itemIds]
  );

  // 1. Verify all tracked items have sufficient stock
  for (const item of itemRes.rows) {
    if (item.track_inventory) {
      const needed = reqMap.get(item.id)?.quantity || 0;
      const current = parseFloat(item.inventory_quantity || "0");
      if (current < needed) {
        const err: any = new Error(
          `Insufficient stock for "${item.name}". Only ${current} ${item.inventory_unit} available, but ${needed} requested.`
        );
        err.status = 400;
        err.code = "INSUFFICIENT_STOCK";
        err.itemId = item.id;
        throw err;
      }
    }
  }

  // 2. Deduct and record movements
  for (const item of itemRes.rows) {
    if (item.track_inventory) {
      const needed = reqMap.get(item.id)?.quantity || 0;
      const current = parseFloat(item.inventory_quantity || "0");
      const newBalance = Math.round((current - needed) * 100) / 100;

      await client.query(
        "UPDATE menu_items SET inventory_quantity = $1 WHERE id = $2",
        [newBalance, item.id]
      );

      await client.query(
        `INSERT INTO inventory_movements (
          menu_item_id, movement_type, quantity, balance_after, unit, reason, order_id, performed_by, created_at
        ) VALUES ($1, 'order_deduction', $2, $3, $4, $5, $6, 'order', NOW())`,
        [item.id, needed, newBalance, item.inventory_unit, `Order #${orderId}`, orderId]
      );
    }
  }

  // Mark inventory_deducted = true on the order
  await client.query(
    "UPDATE orders SET inventory_deducted = true WHERE id = $1",
    [orderId]
  );

  // 3. Deduct raw materials and supplies according to configured recipes (if any)
  await deductOrderRawMaterials(client, orderId, items, isAppend);
}

/**
 * Reverses order stock deductions when an order is cancelled.
 */
export async function reverseOrderInventory(
  client: any,
  orderId: number,
  performedBy: string = "cancellation"
): Promise<void> {
  const orderRes = await client.query(
    "SELECT id, inventory_deducted, offer_id FROM orders WHERE id = $1 FOR UPDATE",
    [orderId]
  );
  if (orderRes.rows.length === 0 || !orderRes.rows[0].inventory_deducted) {
    return;
  }

  const itemsRes = await client.query(
    "SELECT menu_item_id, item_name, quantity FROM order_items WHERE order_id = $1",
    [orderId]
  );

  const reqMap = await resolveOrderInventoryRequirements(
    client,
    itemsRes.rows,
    orderRes.rows[0].offer_id
  );

  if (reqMap.size > 0) {
    const itemIds = Array.from(reqMap.keys());
    const itemRes = await client.query(
      `SELECT id, name, track_inventory, inventory_quantity, inventory_unit
       FROM menu_items
       WHERE id = ANY($1)
       FOR UPDATE`,
      [itemIds]
    );

    for (const item of itemRes.rows) {
      if (item.track_inventory) {
        const qtyToReturn = reqMap.get(item.id)?.quantity || 0;
        const current = parseFloat(item.inventory_quantity || "0");
        const newBalance = Math.round((current + qtyToReturn) * 100) / 100;

        await client.query(
          "UPDATE menu_items SET inventory_quantity = $1 WHERE id = $2",
          [newBalance, item.id]
        );

        await client.query(
          `INSERT INTO inventory_movements (
            menu_item_id, movement_type, quantity, balance_after, unit, reason, order_id, performed_by, created_at
          ) VALUES ($1, 'order_reversal', $2, $3, $4, $5, $6, $7, NOW())`,
          [
            item.id,
            qtyToReturn,
            newBalance,
            item.inventory_unit,
            `Reversal for cancelled Order #${orderId}`,
            orderId,
            performedBy,
          ]
        );
      }
    }
  }

  await client.query(
    "UPDATE orders SET inventory_deducted = false WHERE id = $1",
    [orderId]
  );

  // Reverse any deducted raw materials
  await reverseOrderRawMaterials(client, orderId, performedBy);
}

// GET /api/orders (Admin only - returns orders with child order_items; supports optional ?days=N or ?limit=N)
router.get("/orders", requirePermission("orders", "overview"), async (req: Request, res: Response) => {
  try {
    const rawLimit = req.query.limit !== undefined ? parseInt(String(req.query.limit), 10) : null;
    const rawDays = req.query.days !== undefined ? parseInt(String(req.query.days), 10) : null;
    const activeOnly = req.query.activeOnly === "true";

    const filterClauses: string[] = [];
    const params: any[] = [];
    if (activeOnly) {
      filterClauses.push("(s.status = 'active' OR o.is_active = true)");
    } else if (rawDays && Number.isFinite(rawDays) && rawDays > 0) {
      params.push(rawDays);
      filterClauses.push(`(o.created_at >= NOW() - ($${params.length}::int * INTERVAL '1 day') OR s.status = 'active' OR o.is_active = true)`);
    }

    const whereClause = filterClauses.length > 0 ? `WHERE ${filterClauses.join(" AND ")}` : "";
    let limitClause = "";
    if (rawLimit && Number.isFinite(rawLimit) && rawLimit > 0) {
      params.push(Math.min(rawLimit, 5000));
      limitClause = `LIMIT $${params.length}`;
    }

    const ordersRes = await query(`
      WITH target_orders AS (
        SELECT o.*
        FROM orders o
        LEFT JOIN table_sessions s ON o.session_id = s.id
        ${whereClause}
        ORDER BY o.created_at DESC, o.id DESC
        ${limitClause}
      ),
      order_kot_map AS (
        SELECT DISTINCT oi.order_id, koi.kot_id
        FROM order_items oi
        JOIN target_orders t ON t.id = oi.order_id
        JOIN kot_order_items koi ON koi.order_item_id = oi.id
      ),
      latest_kot_jobs AS (
        SELECT DISTINCT ON (pj.ord_id)
          pj.ord_id AS order_id,
          pj.id AS kot_job_id,
          pj.status AS kot_print_status,
          pj.error_message AS kot_print_error
        FROM (
          SELECT p.id, p.status, p.error_message, p.order_id AS ord_id
          FROM print_jobs p
          JOIN target_orders t ON t.id = p.order_id
          WHERE p.print_type = 'KOT'
          UNION ALL
          SELECT p.id, p.status, p.error_message, okm.order_id AS ord_id
          FROM print_jobs p
          JOIN order_kot_map okm ON okm.kot_id = p.kot_id
          WHERE p.print_type = 'KOT'
        ) pj
        ORDER BY pj.ord_id, pj.id DESC
      ),
      latest_bill_jobs AS (
        SELECT DISTINCT ON (pj.session_id)
          pj.session_id,
          pj.id AS bill_job_id,
          pj.status AS bill_print_status,
          pj.error_message AS bill_print_error
        FROM print_jobs pj
        JOIN invoice_records ir2 ON ir2.id = pj.invoice_id
        WHERE pj.print_type = 'INVOICE'
          AND pj.session_id IS NOT NULL
          AND ir2.is_superseded = FALSE
        ORDER BY pj.session_id, pj.id DESC
      ),
      order_items_agg AS (
        SELECT
          oi.order_id,
          json_agg(
            json_build_object(
              'id', oi.id,
              'order_id', oi.order_id,
              'menu_item_id', oi.menu_item_id,
              'item_name', oi.item_name,
              'quantity', oi.quantity,
              'price', oi.price,
              'variations', oi.variations,
              'special_instructions', oi.special_instructions,
              'is_served', COALESCE(oi.is_served, false),
              'kot_id', koi.kot_id,
              'kot_status', kr.status,
              'kot_number', kr.kot_number,
              'created_at', oi.created_at
            )
            ORDER BY oi.id ASC
          ) AS order_items
        FROM order_items oi
        JOIN target_orders t ON t.id = oi.order_id
        LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
        LEFT JOIN kot_records kr ON koi.kot_id = kr.id
        GROUP BY oi.order_id
      )
      SELECT
        o.id,
        o.daily_order_number,
        o.cafe_id,
        o.table_id,
        o.table_number,
        o.customer_name,
        o.customer_phone,
        o.pickup_time,
        o.subtotal,
        o.discount,
        o.promo_code,
        o.offer_id,
        o.tax,
        o.total,
        o.status,
        o.is_active,
        o.is_paid,
        o.updated,
        o.is_updated,
        o.latest_added_items,
        o.whatsapp_sent,
        o.notes,
        o.session_id,
        o.guest_member_id,
        m.guest_name,
        s.status AS session_status,
        s.created_at AS session_created_at,
        s.finished_at AS session_finished_at,
        s.created_by AS session_created_by,
        COALESCE(s.is_paid, false) AS session_is_paid,
        s.payment_method AS session_payment_method,
        COALESCE(s.upi_amount, 0) AS session_upi_amount,
        COALESCE(s.cash_amount, 0) AS session_cash_amount,
        COALESCE(s.manual_discount, 0) AS session_manual_discount,
        (ir.id IS NOT NULL AND ir.created_at >= o.created_at) AS bill_generated,
        lkj.kot_job_id,
        lkj.kot_print_status,
        lkj.kot_print_error,
        lbj.bill_job_id,
        lbj.bill_print_status,
        lbj.bill_print_error,
        o.created_at,
        COALESCE(oia.order_items, '[]'::json) AS order_items
      FROM target_orders o
      LEFT JOIN table_session_members m ON o.guest_member_id = m.id
      LEFT JOIN table_sessions s ON o.session_id = s.id
      LEFT JOIN invoice_records ir ON ir.session_id = o.session_id AND ir.is_superseded = FALSE
      LEFT JOIN latest_kot_jobs lkj ON lkj.order_id = o.id
      LEFT JOIN latest_bill_jobs lbj ON lbj.session_id = o.session_id
      LEFT JOIN order_items_agg oia ON oia.order_id = o.id
      ORDER BY o.created_at DESC, o.id DESC
    `, params);

    res.json(ordersRes.rows);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch orders", details: err.message });
  }
});

// GET /api/orders/:id (Customer with capability token, session member, or Admin)
router.get("/orders/:id", async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const orderToken = getOrderTokenFromRequest(req, id);
    const guestToken = getGuestTokenFromRequest(req);

    const ordersRes = await query(`
      SELECT 
        o.id,
        o.daily_order_number,
        o.cafe_id,
        o.table_id,
        o.table_number,
        o.customer_name,
        o.customer_phone,
        o.pickup_time,
        o.subtotal,
        o.discount,
        o.promo_code,
        o.offer_id,
        o.tax,
        o.total,
        o.status,
        o.is_active,
        o.is_paid,
        o.updated,
        o.is_updated,
        o.latest_added_items,
        o.whatsapp_sent,
        o.notes,
        o.session_id,
        o.guest_member_id,
        o.order_access_token_hash,
        o.created_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', oi.id,
              'order_id', oi.order_id,
              'menu_item_id', oi.menu_item_id,
              'item_name', oi.item_name,
              'quantity', oi.quantity,
              'price', oi.price,
              'is_served', COALESCE(oi.is_served, false),
              'created_at', oi.created_at
            )
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'
        ) AS order_items
      FROM orders o
      LEFT JOIN order_items oi ON o.id = oi.order_id
      WHERE o.id = $1
      GROUP BY o.id
    `, [id]);

    if (ordersRes.rows.length === 0) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const order = ordersRes.rows[0];

    // Authorization: Admin/Order staff session OR valid order capability token OR table session member
    const isAdmin = await isOrderStaff(req);
    const hasValidToken = verifyOrderAccessToken(orderToken, order.order_access_token_hash);

    let isSessionMember = false;
    if (guestToken && order.session_id) {
      const hash = hashGuestToken(guestToken);
      const memberCheck = await query(
        `SELECT id FROM table_session_members
         WHERE session_id = $1 AND guest_token_hash = $2`,
        [order.session_id, hash]
      );
      if (memberCheck.rows.length > 0) {
        isSessionMember = true;
      }
    }

    if (!isAdmin && !hasValidToken && !isSessionMember) {
      res.status(403).json({ error: "Access denied. Valid order capability or session membership required." });
      return;
    }

    // Do not leak token hash in response
    delete order.order_access_token_hash;
    res.json(order);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch order", details: err.message });
  }
});

// In-memory cache for idempotency keys (stores created order payload and canonical hash for identical key retries)
const idempotencyKeyCache = new Map<string, { order: any; payloadHash: string; timestamp: number }>();

// Periodic cleanup of entries older than 24 hours
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of idempotencyKeyCache.entries()) {
    if (now - val.timestamp > 86400000) {
      idempotencyKeyCache.delete(key);
    }
  }
}, 60000).unref?.();

// Canonical payload hash derivation for idempotency validation
export function computeCanonicalPayloadHash(payload: {
  sessionId?: number | null;
  guestMemberId?: number | null;
  tableNumber?: string | number | null;
  items: Array<{
    menuItemId?: number | null;
    menu_item_id?: number | null;
    name?: string | null;
    item_name?: string | null;
    quantity: number | string;
    price: number | string;
  }>;
  notes?: string | null;
  pickupTime?: string | null;
  subtotal?: number | string | null;
  discount?: number | string | null;
  promoCode?: string | null;
  tax?: number | string | null;
  total?: number | string | null;
}): string {
  const normalizedItems = [...(payload.items || [])]
    .map((item) => {
      const id =
        item.menuItemId !== undefined && item.menuItemId !== null
          ? Number(item.menuItemId)
          : item.menu_item_id !== undefined && item.menu_item_id !== null
          ? Number(item.menu_item_id)
          : null;
      const name = (item.name ?? item.item_name ?? "").trim().toLowerCase();
      const qty = Number(item.quantity) || 1;
      const price = Number(Number(item.price || 0).toFixed(2));
      return { id, name, qty, price };
    })
    .sort((a, b) => {
      if (a.id !== null && b.id !== null) {
        if (a.id !== b.id) return a.id - b.id;
      } else if (a.id !== null) {
        return -1;
      } else if (b.id !== null) {
        return 1;
      }
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      if (a.price !== b.price) return a.price - b.price;
      return a.qty - b.qty;
    });

  const canonicalObj = {
    sessionId: payload.sessionId ? Number(payload.sessionId) : null,
    guestMemberId: payload.guestMemberId ? Number(payload.guestMemberId) : null,
    tableNumber: String(payload.tableNumber || "1"),
    items: normalizedItems,
    notes: (payload.notes || "").trim(),
    ...(payload.pickupTime ? { pickupTime: String(payload.pickupTime).trim() } : {}),
    subtotal: Number(Number(payload.subtotal || 0).toFixed(2)),
    discount: Number(Number(payload.discount || 0).toFixed(2)),
    promoCode: (payload.promoCode || "").trim().toUpperCase(),
    tax: Number(Number(payload.tax || 0).toFixed(2)),
    total: Number(Number(payload.total || 0).toFixed(2)),
  };

  return crypto.createHash("sha256").update(JSON.stringify(canonicalObj)).digest("hex");
}

async function insertOrderItemsBatch(
  client: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> },
  orderId: number,
  items: Array<{
    menuItemId?: number | null;
    menu_item_id?: number | null;
    name?: string | null;
    item_name?: string | null;
    quantity?: number | string;
    price?: number | string;
    variations?: any;
    addons?: any;
    specialInstructions?: string | null;
    special_instructions?: string | null;
  }>,
): Promise<any[]> {
  if (items.length === 0) return [];
  const orderIds: number[] = [];
  const menuItemIds: (number | null)[] = [];
  const itemNames: string[] = [];
  const quantities: number[] = [];
  const prices: number[] = [];
  const variationsArr: (string | null)[] = [];
  const instructionsArr: (string | null)[] = [];

  for (const item of items) {
    orderIds.push(orderId);
    menuItemIds.push(item.menuItemId || item.menu_item_id || null);
    itemNames.push(String(item.name || item.item_name || "Item"));
    quantities.push(Number(item.quantity) || 1);
    prices.push(Number(item.price) || 0);
    const variationsVal = item.variations ?? item.addons ?? null;
    variationsArr.push(variationsVal ? JSON.stringify(variationsVal) : null);
    instructionsArr.push(item.specialInstructions || item.special_instructions || null);
  }

  const res = await client.query(
    `INSERT INTO order_items (
      order_id, menu_item_id, item_name, quantity, price, variations, special_instructions, created_at
    )
    SELECT u_order_id, u_menu_item_id, u_item_name, u_quantity, u_price, u_variations, u_instructions, NOW()
    FROM unnest(
      $1::int[],
      $2::int[],
      $3::text[],
      $4::int[],
      $5::numeric[],
      $6::jsonb[],
      $7::text[]
    ) AS t(u_order_id, u_menu_item_id, u_item_name, u_quantity, u_price, u_variations, u_instructions)
    RETURNING *`,
    [orderIds, menuItemIds, itemNames, quantities, prices, variationsArr, instructionsArr],
  );
  return res.rows;
}

async function resolveVerifiedOrderItems(
  client: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> },
  rawItems: any[],
  options: { preserveExistingNames?: boolean } = {},
) {
  const normalizedInputItems = rawItems
    .map((item: any) => ({
      id: Number(item.id || 0) || null,
      menuItemId: Number(item.menuItemId || item.menu_item_id || 0) || null,
      name: String(item.name || item.item_name || "").trim(),
      quantity: Math.max(1, Math.min(99, parseInt(String(item.quantity || 1), 10) || 1)),
      price: Math.max(0, Number(item.price || 0)),
      variations: item.variations ?? item.addons ?? null,
      specialInstructions: item.specialInstructions || item.special_instructions || null,
    }))
    .filter((it) => it.menuItemId || it.name);

  if (normalizedInputItems.length === 0) return [];

  const menuIds = normalizedInputItems
    .map((i) => i.menuItemId)
    .filter((id): id is number => Boolean(id));
  const menuRowsById = new Map<number, any>();
  if (menuIds.length > 0) {
    const mRes = await client.query(
      `SELECT id, name, price, available, COALESCE(sizes, '[]'::jsonb) AS sizes
       FROM menu_items WHERE id = ANY($1)`,
      [menuIds],
    );
    for (const r of mRes.rows) menuRowsById.set(r.id, r);
  }

  return normalizedInputItems.map((it) => {
    const dbItem = it.menuItemId ? menuRowsById.get(it.menuItemId) : null;
    if (!dbItem) return it;

    let resolvedPrice = Number(dbItem.price || 0);
    let matchedSizeLabel: string | null = null;
    const sizes = Array.isArray(dbItem.sizes) ? dbItem.sizes : [];
    if (sizes.length > 0 && it.variations) {
      const sizeLabel =
        typeof it.variations === "string"
          ? it.variations
          : Array.isArray(it.variations)
          ? String(it.variations[0] || "")
          : String(it.variations.size || "");
      const matchedSize = sizes.find(
        (s: any) => String(s?.label || "").toLowerCase() === sizeLabel.toLowerCase(),
      );
      if (matchedSize) {
        resolvedPrice = Number(matchedSize.price || 0);
        matchedSizeLabel = String(matchedSize.label || "");
      }
    }
    const resolvedName =
      options.preserveExistingNames && it.name
        ? it.name
        : matchedSizeLabel
        ? `${dbItem.name} (${matchedSizeLabel})`
        : dbItem.name;

    return {
      ...it,
      name: resolvedName,
      price: resolvedPrice > 0 || it.price <= 0 ? resolvedPrice : it.price,
    };
  });
}

// POST /api/orders/manual - Staff/Admin creates a counter/walk-in/table order from selected menu items and creates KOT / prepares session for bill
router.post("/orders/manual", requirePermission("orders"), async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const {
      tableNumber: rawTableNumber,
      sessionId: bodySessionId,
      items,
      notes,
      customerName,
      customerPhone,
      enqueueKot = true,
      initialStatus,
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "Select at least one menu item." });
      return;
    }

    const verifiedItems = await resolveVerifiedOrderItems(client, items);
    if (verifiedItems.length === 0) {
      res.status(400).json({ error: "Select at least one valid menu item." });
      return;
    }

    const calculatedSubtotal = verifiedItems.reduce(
      (sum, item) => sum + Number(item.price) * Number(item.quantity),
      0,
    );
    // Admin-created orders must never auto-apply offers
    const appliedDiscount = 0;
    const appliedOfferId: number | null = null;
    const appliedPromoCode: string | null = null;
    const calculatedTotal = Math.max(0, Math.round(calculatedSubtotal * 100) / 100);

    const statusToSet = initialStatus === "served" ? "served" : "accepted";
    const cleanedTableInput = String(rawTableNumber ?? "").trim() || "Walk-in";
    const isWalkIn = /^(walk[- ]?in|takeaway|counter|parcel)$/i.test(cleanedTableInput);

    let createdNewSession: any = null;
    let resolvedSessionId: number;
    let resolvedTableNumber = cleanedTableInput;
    let resolvedTableId: number | null = null;
    let insertedOrder: any = null;

    await client.query("BEGIN");

    if (bodySessionId) {
      const sessRes = await client.query(
        `SELECT id, table_number, status FROM table_sessions WHERE id = $1 FOR UPDATE`,
        [Number(bodySessionId)],
      );
      if (sessRes.rows.length === 0 || sessRes.rows[0].status !== "active") {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "Selected table session is no longer active." });
        return;
      }
      resolvedSessionId = sessRes.rows[0].id;
      resolvedTableNumber = sessRes.rows[0].table_number;
    } else if (!isWalkIn) {
      const activeSessRes = await client.query(
        `SELECT id, table_number FROM table_sessions WHERE table_number = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
        [resolvedTableNumber],
      );
      if (activeSessRes.rows.length > 0) {
        resolvedSessionId = activeSessRes.rows[0].id;
      } else {
        const joinCode = String(crypto.randomInt(1000, 10000));
        const newSess = await client.query(
          `INSERT INTO table_sessions (table_number, party_size, status, join_code, created_by, created_at)
           VALUES ($1, 1, 'active', $2, 'admin', NOW())
           RETURNING *`,
          [resolvedTableNumber, joinCode],
        );
        createdNewSession = newSess.rows[0];
        resolvedSessionId = createdNewSession.id;
      }
    } else {
      const existingWalkIns = await client.query(
        `SELECT table_number FROM table_sessions WHERE status = 'active' AND table_number ILIKE $1`,
        [`${cleanedTableInput}%`],
      );
      const usedLabels = new Set(existingWalkIns.rows.map((r) => String(r.table_number).toLowerCase()));
      if (usedLabels.has(cleanedTableInput.toLowerCase())) {
        let counter = 2;
        while (usedLabels.has(`${cleanedTableInput} #${counter}`.toLowerCase())) {
          counter += 1;
        }
        resolvedTableNumber = `${cleanedTableInput} #${counter}`;
      }
      const joinCode = String(crypto.randomInt(1000, 10000));
      const newSess = await client.query(
        `INSERT INTO table_sessions (table_number, party_size, status, join_code, created_by, created_at)
         VALUES ($1, 1, 'active', $2, 'admin', NOW())
         RETURNING *`,
        [resolvedTableNumber, joinCode],
      );
      createdNewSession = newSess.rows[0];
      resolvedSessionId = createdNewSession.id;
    }

    const numericTableNum = /^\d+$/.test(resolvedTableNumber) ? parseInt(resolvedTableNumber, 10) : null;
    if (numericTableNum !== null) {
      const tableLookup = await client.query(
        `SELECT id FROM restaurant_tables WHERE table_number = $1 LIMIT 1`,
        [numericTableNum],
      );
      resolvedTableId = tableLookup.rows[0]?.id ?? null;
    }

    const { hash: tokenHash } = generateOrderAccessToken();
    const dailyOrderNum = await allocateDailyOrderNumber(client);
    const orderRes = await client.query(
      `INSERT INTO orders (
        cafe_id, table_id, table_number, customer_name, customer_phone,
        subtotal, discount, promo_code, offer_id, tax, total, status, is_active, is_paid, is_updated,
        notes, session_id, order_access_token_hash, daily_order_number, created_at
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, true, false, false, $11, $12, $13, $14, NOW())
      RETURNING *`,
      [
        resolvedTableId,
        resolvedTableNumber,
        customerName ? String(customerName).trim() : null,
        customerPhone ? String(customerPhone).trim() : null,
        calculatedSubtotal,
        appliedDiscount,
        appliedPromoCode,
        appliedOfferId,
        calculatedTotal,
        statusToSet,
        notes ? String(notes).trim() : null,
        resolvedSessionId,
        tokenHash,
        dailyOrderNum,
      ],
    );
    insertedOrder = orderRes.rows[0];

    const insertedItems = await insertOrderItemsBatch(client, insertedOrder.id, verifiedItems);

    await deductOrderInventory(client, insertedOrder.id, verifiedItems, appliedOfferId);

    await client.query("COMMIT");

    insertedOrder.order_items = insertedItems;
    delete insertedOrder.order_access_token_hash;

    if (createdNewSession) {
      broadcastSessionCreated({
        id: createdNewSession.id,
        tableNumber: createdNewSession.table_number,
        partySize: createdNewSession.party_size,
        membersCount: 0,
        status: createdNewSession.status,
        createdBy: "admin",
        createdAt: createdNewSession.created_at,
      });
    }
    broadcastOrderCreated(insertedOrder);

    let autoKot: {
      kotNumber?: string;
      jobId?: number;
      status?: string;
      errorMessage?: string | null;
      printerOnline?: boolean;
    } | null = null;

    if (enqueueKot) {
      try {
        const kotRes = await enqueueOrderKotJob(insertedOrder.id, { auto: false, waitForPrint: false });
        if (!kotRes.skipped) {
          autoKot = {
            kotNumber: kotRes.kot.kot_number,
            jobId: kotRes.printJob.id,
            status: kotRes.printJob.status,
            errorMessage: kotRes.printJob.error_message || null,
            printerOnline: await isAnyPrinterOnlineNow(),
          };
        }
      } catch (kotErr: any) {
        console.error("[manual-order] KOT print failed:", kotErr?.message || kotErr);
      }
    }

    res.status(201).json({
      order: insertedOrder,
      sessionId: resolvedSessionId,
      tableNumber: resolvedTableNumber,
      autoKot,
    });
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code === "INSUFFICIENT_STOCK" || err.code === "INSUFFICIENT_RAW_MATERIAL_STOCK" || err.status === 400) {
      res.status(400).json({ error: err.message, code: err.code || "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(500).json({ error: "Failed to create manual order", details: err.message });
  } finally {
    client.release();
  }
});

// POST /api/orders (Create new independent order + line items; links to session if guestToken provided)
router.post("/orders", orderCreateLimiter, requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  const client = await pool.connect();
  let incomingPayloadHash: string | null = null;
  try {
    const {
      tableNumber,
      tableId,
      items,
      notes,
      customerName,
      customerPhone,
      orderType,
      pickupTime,
      subtotal,
      discount,
      promoCode,
      offerId,
      tax = 0,
      total,
      cafeId = 1,
      sessionId: bodySessionId,
      idempotencyKey: bodyIdempKey,
    } = req.body || {};

    const isPickupOrder = String(orderType || "").trim().toLowerCase() === "pickup";
    const trimmedCustomerName = typeof customerName === "string" ? customerName.trim().slice(0, 80) : "";
    const trimmedCustomerPhone = typeof customerPhone === "string" ? customerPhone.trim().slice(0, 32) : "";
    const trimmedPickupTime = typeof pickupTime === "string" ? pickupTime.trim().slice(0, 64) : "";

    if (isPickupOrder) {
      const phoneDigits = trimmedCustomerPhone.replace(/\D/g, "");
      if (trimmedCustomerName.length < 2) {
        res.status(400).json({ error: "Please enter your name for pickup." });
        return;
      }
      if (phoneDigits.length < 10) {
        res.status(400).json({ error: "Please enter a valid 10-digit phone number for pickup." });
        return;
      }
      if (trimmedPickupTime.length < 2) {
        res.status(400).json({ error: "Please select or enter a pickup time." });
        return;
      }
    }

    const guestToken = isPickupOrder
      ? null
      : getGuestTokenFromRequest(
          req,
          tableNumber ? String(tableNumber).trim() : tableId ? String(tableId).trim() : undefined,
        );
    const idempotencyKey = ((req.headers["x-idempotency-key"] as string) || bodyIdempKey || "").trim();

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "Order must contain at least one item." });
      return;
    }

    const isAdmin = await isOrderStaff(req);
    if (!isAdmin) {
      const blockedItems = await findWalkinOnlyItemsInOrder(client, items);
      if (blockedItems.length > 0) {
        res.status(403).json({
          error: `Counter-only items cannot be ordered from QR menu: ${blockedItems.join(", ")}`,
          code: "WALKIN_ONLY_ITEM",
        });
        return;
      }
    }
    let resolvedSessionId: number | null = null;
    let resolvedGuestMemberId: number | null = null;
    let resolvedTableNumber = isPickupOrder
      ? "Pickup"
      : tableNumber
      ? String(tableNumber).trim()
      : tableId
      ? String(tableId).trim()
      : null;

    if (!isPickupOrder) {
      // If explicit sessionId is provided by Admin, allow linking directly
      if (bodySessionId && isAdmin) {
        const sessRes = await client.query(
          `SELECT id, table_number, status FROM table_sessions WHERE id = $1`,
          [Number(bodySessionId)]
        );
        if (sessRes.rows.length === 0) {
          res.status(404).json({ error: "Specified table session does not exist" });
          return;
        }
        if (sessRes.rows[0].status !== "active") {
          res.status(403).json({ error: "This table session has finished and can no longer accept orders." });
          return;
        }
        resolvedSessionId = sessRes.rows[0].id;
        resolvedTableNumber = sessRes.rows[0].table_number;
      }

      // If guest token is provided, verify active session membership and table binding
      if (guestToken) {
        const hash = hashGuestToken(guestToken);
        const memberRes = await client.query(
          `SELECT m.id, m.session_id, s.table_number, s.status
           FROM table_session_members m
           JOIN table_sessions s ON m.session_id = s.id
           WHERE m.guest_token_hash = $1`,
          [hash]
        );

        if (memberRes.rows.length === 0) {
          res.status(401).json({ error: "Invalid guest session token" });
          return;
        }

        const member = memberRes.rows[0];
        if (member.status !== "active") {
          res.status(403).json({ error: "This table session has finished and can no longer accept orders." });
          return;
        }
        if (
          resolvedTableNumber &&
          /^\d+$/.test(String(member.table_number).trim()) &&
          String(member.table_number) !== String(resolvedTableNumber)
        ) {
          res.status(403).json({
            error: "Your session belongs to a different table. Please switch to your own table before ordering.",
            code: "TABLE_MISMATCH",
          });
          return;
        }

        resolvedSessionId = member.session_id;
        resolvedGuestMemberId = member.id;
        resolvedTableNumber = member.table_number;
      } else if (!isAdmin && resolvedTableNumber) {
        // Never allow outsiders without a verified guest token to piggyback onto an active table session
        const activeSessionRes = await client.query(
          `SELECT id FROM table_sessions WHERE table_number = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
          [resolvedTableNumber]
        );
        if (activeSessionRes.rows.length > 0) {
          res.status(403).json({
            error: `Table ${resolvedTableNumber} already has an active dining session. Enter the 4-digit Table Code from your companion's phone to join before ordering.`,
            code: "SESSION_JOIN_REQUIRED",
          });
          return;
        }
      } else if (isAdmin && !resolvedSessionId && resolvedTableNumber) {
        const activeSessionRes = await client.query(
          `SELECT id FROM table_sessions WHERE table_number = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
          [resolvedTableNumber]
        );
        if (activeSessionRes.rows.length > 0) {
          resolvedSessionId = activeSessionRes.rows[0].id;
        }
      }
    }

    // Enforce that table service requires a valid table number or active table session
    if (!resolvedTableNumber && !resolvedSessionId) {
      res.status(400).json({
        error: "Table service requires a valid table session. Please scan your table QR code to order.",
        code: "TABLE_REQUIRED",
      });
      return;
    }

    const calculatedSubtotal = Number(subtotal) || items.reduce((acc: number, item: any) => acc + (Number(item.price) * (item.quantity || 1)), 0);

    let appliedDiscount = 0;
    let appliedPromoCode: string | null = null;
    let appliedOfferId: number | null = null;

    // Offers are never auto-applied: validate only what the guest explicitly selected (promoCode or offerId)
    if (promoCode) {
      const offerValidation = await validateOfferCode(promoCode, calculatedSubtotal, items);
      if (!offerValidation.valid) {
        res.status(400).json({ error: offerValidation.error || "Invalid promo code" });
        return;
      }
      appliedDiscount = Number(offerValidation.discountAmount) || 0;
      appliedPromoCode = String(promoCode).trim().toUpperCase();
      appliedOfferId = offerValidation.offer?.id || null;
    } else if (offerId) {
      const offerValidation = await validateOfferById(Number(offerId), calculatedSubtotal, items);
      if (!offerValidation.valid) {
        res.status(400).json({ error: offerValidation.error || "Selected offer is not valid" });
        return;
      }
      appliedDiscount = Number(offerValidation.discountAmount) || 0;
      appliedPromoCode = offerValidation.offer?.code || null;
      appliedOfferId = offerValidation.offer?.id || null;
    }

    const calculatedTotal = Math.max(0, Math.round((calculatedSubtotal - appliedDiscount + Number(tax)) * 100) / 100);

    // Derive canonical hash of the full checkout payload (session/member, items, quantities, prices, notes, totals)
    incomingPayloadHash = computeCanonicalPayloadHash({
      sessionId: resolvedSessionId,
      guestMemberId: resolvedGuestMemberId,
      tableNumber: resolvedTableNumber,
      items,
      notes: notes || null,
      pickupTime: isPickupOrder ? trimmedPickupTime : null,
      subtotal: calculatedSubtotal,
      discount: appliedDiscount,
      promoCode: appliedPromoCode,
      tax: Number(tax) || 0,
      total: calculatedTotal,
    });

    // 1. Idempotency Key check: if the exact same submission key is retried, return existing order
    if (idempotencyKey) {
      const cached = idempotencyKeyCache.get(idempotencyKey);
      let existingOrder = cached?.order;
      let existingPayloadHash: string | undefined = cached?.payloadHash;

      if (!existingOrder) {
        // Check DB for order previously created with this idempotency key
        const existingRes = await client.query(
          `SELECT 
            o.id,
            o.daily_order_number,
            o.cafe_id,
            o.table_id,
            o.table_number,
            o.customer_name,
            o.customer_phone,
            o.pickup_time,
            o.subtotal,
            o.discount,
            o.promo_code,
            o.offer_id,
            o.tax,
            o.total,
            o.status,
            o.is_active,
            o.is_paid,
            o.updated,
            o.is_updated,
            o.notes,
            o.session_id,
            o.guest_member_id,
            o.idempotency_key,
            o.idempotency_payload_hash,
            o.created_at,
            m.guest_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'id', oi.id,
                  'order_id', oi.order_id,
                  'menu_item_id', oi.menu_item_id,
                  'item_name', oi.item_name,
                  'quantity', oi.quantity,
                  'price', oi.price,
                  'special_instructions', oi.special_instructions,
                  'created_at', oi.created_at
                )
              ) FILTER (WHERE oi.id IS NOT NULL),
              '[]'
            ) AS order_items
          FROM orders o
          LEFT JOIN table_session_members m ON o.guest_member_id = m.id
          LEFT JOIN order_items oi ON o.id = oi.order_id
          WHERE o.idempotency_key = $1
          GROUP BY o.id, m.guest_name`,
          [idempotencyKey]
        );

        if (existingRes.rows.length > 0) {
          existingOrder = existingRes.rows[0];
          existingPayloadHash =
            (existingOrder.idempotency_payload_hash as string) ||
            computeCanonicalPayloadHash({
              sessionId: existingOrder.session_id,
              guestMemberId: existingOrder.guest_member_id,
              tableNumber: existingOrder.table_number,
              items: existingOrder.order_items,
              notes: existingOrder.notes,
              subtotal: Number(existingOrder.subtotal),
              discount: Number(existingOrder.discount || 0),
              promoCode: existingOrder.promo_code || null,
              tax: Number(existingOrder.tax),
              total: Number(existingOrder.total),
            });
          idempotencyKeyCache.set(idempotencyKey, {
            order: existingOrder,
            payloadHash: existingPayloadHash,
            timestamp: Date.now(),
          });
        }
      }

      if (existingOrder) {
        if (!existingPayloadHash) {
          existingPayloadHash = computeCanonicalPayloadHash({
            sessionId: existingOrder.session_id,
            guestMemberId: existingOrder.guest_member_id,
            tableNumber: existingOrder.table_number,
            items: existingOrder.order_items,
            notes: existingOrder.notes,
            subtotal: Number(existingOrder.subtotal),
            discount: Number(existingOrder.discount || 0),
            promoCode: existingOrder.promo_code || null,
            tax: Number(existingOrder.tax),
            total: Number(existingOrder.total),
          });
        }

        // Return 409 Conflict if same key is reused with ANY different payload
        if (incomingPayloadHash !== existingPayloadHash) {
          res.status(409).json({
            error: "Idempotency key was already used with a different order payload.",
          });
          return;
        }

        // Return original order on matching retry
        res.status(200).json(existingOrder);
        return;
      }
    }

    const { token: plainToken, hash: tokenHash } = generateOrderAccessToken();
    let createdPickupSession: any = null;

    await client.query("BEGIN");

    if (isPickupOrder) {
      const existingPickups = await client.query(
        `SELECT table_number FROM table_sessions WHERE status = 'active' AND table_number ILIKE 'Pickup%'`
      );
      const usedPickupLabels = new Set(existingPickups.rows.map((r: any) => String(r.table_number).toLowerCase()));
      let pickupLabel = "Pickup";
      if (usedPickupLabels.has("pickup")) {
        let counter = 2;
        while (usedPickupLabels.has(`pickup #${counter}`)) {
          counter += 1;
        }
        pickupLabel = `Pickup #${counter}`;
      }
      resolvedTableNumber = pickupLabel;
      const joinCode = String(crypto.randomInt(1000, 10000));
      const newPickupSess = await client.query(
        `INSERT INTO table_sessions (table_number, party_size, status, join_code, created_by, created_at)
         VALUES ($1, 1, 'active', $2, 'pickup', NOW())
         RETURNING *`,
        [pickupLabel, joinCode]
      );
      createdPickupSession = newPickupSess.rows[0];
      resolvedSessionId = createdPickupSession.id;
    } else if (resolvedSessionId) {
      const lockedSessRes = await client.query(
        `SELECT status FROM table_sessions WHERE id = $1 FOR UPDATE`,
        [resolvedSessionId],
      );
      if (lockedSessRes.rows.length === 0 || lockedSessRes.rows[0].status !== "active") {
        await client.query("ROLLBACK");
        res.status(403).json({ error: "This table session has finished and can no longer accept orders." });
        return;
      }
    }

    const dailyOrderNum = await allocateDailyOrderNumber(client);

    // 1. Create parent order with idempotency_key and idempotency_payload_hash
    const orderRes = await client.query(
      `INSERT INTO orders (
        cafe_id, table_id, table_number, customer_name, customer_phone, pickup_time,
        subtotal, discount, promo_code, offer_id, tax, total, status, is_active, is_paid, is_updated,
        notes, session_id, guest_member_id, order_access_token_hash,
        idempotency_key, idempotency_payload_hash, daily_order_number, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', true, false, false, $13, $14, $15, $16, $17, $18, $19, NOW())
      RETURNING *`,
      [
        Number(cafeId) || 1,
        !isPickupOrder && tableId ? Number(tableId) : (!isPickupOrder && resolvedTableNumber && /^\d+$/.test(resolvedTableNumber) ? Number(resolvedTableNumber) : null),
        resolvedTableNumber,
        isPickupOrder ? trimmedCustomerName : (customerName || null),
        isPickupOrder ? trimmedCustomerPhone : (customerPhone || null),
        isPickupOrder ? trimmedPickupTime : null,
        calculatedSubtotal,
        appliedDiscount,
        appliedPromoCode,
        appliedOfferId,
        Number(tax) || 0,
        calculatedTotal,
        notes || null,
        resolvedSessionId,
        resolvedGuestMemberId,
        tokenHash,
        idempotencyKey || null,
        idempotencyKey ? incomingPayloadHash : null,
        dailyOrderNum,
      ]
    );

    const order = orderRes.rows[0];

    // 2. Insert line items
    const insertedItems = await insertOrderItemsBatch(client, order.id, items);

    // 3. Deduct stock for tracked menu items (validates sufficient stock, applies transactionally)
    await deductOrderInventory(client, order.id, items, appliedOfferId);

    // 4. Clear shared session cart when a dine-in guest places an order
    if (resolvedSessionId) {
      await client.query(
        "UPDATE table_sessions SET cart_items = '[]'::jsonb WHERE id = $1",
        [resolvedSessionId]
      );
    }

    await client.query("COMMIT");

    order.order_items = insertedItems;

    // Broadcast over Socket.IO to admin kitchen board and table session room
    if (createdPickupSession) {
      broadcastSessionCreated({
        id: createdPickupSession.id,
        tableNumber: createdPickupSession.table_number,
        partySize: createdPickupSession.party_size,
        membersCount: 0,
        status: createdPickupSession.status,
        createdBy: "pickup",
        createdAt: createdPickupSession.created_at,
      });
    }
    if (resolvedSessionId) {
      broadcastSessionCartUpdated(resolvedSessionId, []);
    }
    broadcastOrderCreated(order);
    void sendNewOrderPushNotification(order, "new");

    // Return order with plain capability token for customer storage
    delete order.order_access_token_hash;
    const responsePayload = {
      ...order,
      orderAccessToken: plainToken,
    };

    // Cache order by idempotency key for exact retries
    if (idempotencyKey) {
      idempotencyKeyCache.set(idempotencyKey, {
        order: responsePayload,
        payloadHash: incomingPayloadHash,
        timestamp: Date.now(),
      });
    }

    setOrderTokenCookie(res, order.id, plainToken);
    res.status(201).json(responsePayload);
  } catch (err: any) {
    await client.query("ROLLBACK");

    // If concurrent retry hit unique constraint on idempotency_key, return the existing order
    const idempotencyKey = ((req.headers["x-idempotency-key"] as string) || req.body?.idempotencyKey || "").trim();
    if (err.code === "23505" && idempotencyKey) {
      const existingRes = await query(
        `SELECT 
          o.id,
          o.daily_order_number,
          o.cafe_id,
          o.table_id,
          o.table_number,
          o.customer_name,
          o.customer_phone,
          o.pickup_time,
          o.subtotal,
          o.discount,
          o.promo_code,
          o.offer_id,
          o.tax,
          o.total,
          o.status,
          o.is_active,
          o.is_paid,
          o.updated,
          o.is_updated,
          o.notes,
          o.session_id,
          o.guest_member_id,
          o.idempotency_key,
          o.idempotency_payload_hash,
          o.created_at,
          m.guest_name,
          COALESCE(
            json_agg(
              json_build_object(
                'id', oi.id,
                'order_id', oi.order_id,
                'menu_item_id', oi.menu_item_id,
                'item_name', oi.item_name,
                'quantity', oi.quantity,
                'price', oi.price,
                'special_instructions', oi.special_instructions,
                'created_at', oi.created_at
              )
            ) FILTER (WHERE oi.id IS NOT NULL),
            '[]'
          ) AS order_items
        FROM orders o
        LEFT JOIN table_session_members m ON o.guest_member_id = m.id
        LEFT JOIN order_items oi ON o.id = oi.order_id
        WHERE o.idempotency_key = $1
        GROUP BY o.id, m.guest_name`,
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const existingOrder = existingRes.rows[0];
        const existingPayloadHash = existingOrder.idempotency_payload_hash || computeCanonicalPayloadHash({
          sessionId: existingOrder.session_id,
          guestMemberId: existingOrder.guest_member_id,
          tableNumber: existingOrder.table_number,
          items: existingOrder.order_items,
          notes: existingOrder.notes,
          subtotal: Number(existingOrder.subtotal),
          discount: Number(existingOrder.discount || 0),
          promoCode: existingOrder.promo_code || null,
          tax: Number(existingOrder.tax),
          total: Number(existingOrder.total),
        });

        if (incomingPayloadHash && existingPayloadHash !== incomingPayloadHash) {
          res.status(409).json({
            error: "Idempotency key was already used with a different order payload.",
          });
          return;
        }

        res.status(200).json(existingOrder);
        return;
      }
    }

    if (err.code === "INSUFFICIENT_STOCK" || err.status === 400) {
      res.status(400).json({
        error: err.message,
        code: err.code || "INSUFFICIENT_STOCK",
        itemId: err.itemId,
      });
      return;
    }

    res.status(500).json({ error: "Failed to create order", details: err.message });
  } finally {
    client.release();
  }
});

// POST /api/orders/:id/append (Append items to active order)
router.post("/orders/:id/append", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const orderId = parseInt(String(req.params.id), 10);
    const { items } = req.body || {};
    const orderToken = getOrderTokenFromRequest(req, orderId);
    const guestToken = getGuestTokenFromRequest(req);

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "At least one item is required to append." });
      return;
    }

    const checkRes = await query("SELECT * FROM orders WHERE id = $1", [orderId]);
    if (checkRes.rows.length === 0) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const existingOrder = checkRes.rows[0];

    // Authorization: Admin OR matching order capability token OR table session member
    const isAdminStaff = await isOrderStaff(req);
    let isAuthorized = isAdminStaff || verifyOrderAccessToken(orderToken, existingOrder.order_access_token_hash);

    if (!isAuthorized && guestToken && existingOrder.session_id) {
      const hash = hashGuestToken(guestToken);
      const memberRes = await query(
        `SELECT m.id, s.status FROM table_session_members m
         JOIN table_sessions s ON m.session_id = s.id
         WHERE m.session_id = $1 AND m.guest_token_hash = $2 AND s.status = 'active'`,
        [existingOrder.session_id, hash]
      );
      if (memberRes.rows.length > 0) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      res.status(403).json({ error: "Access denied. Valid order or session credentials required." });
      return;
    }

    if (!isAdminStaff) {
      const blockedItems = await findWalkinOnlyItemsInOrder(client, items);
      if (blockedItems.length > 0) {
        res.status(403).json({
          error: `Counter-only items cannot be ordered from QR menu: ${blockedItems.join(", ")}`,
          code: "WALKIN_ONLY_ITEM",
        });
        return;
      }
    }

    await client.query("BEGIN");

    // 1. Insert newly appended items
    let appendedCost = 0;
    const latestDescriptions: string[] = [];

    for (const item of items) {
      const qty = Number(item.quantity) || 1;
      const price = Number(item.price) || 0;
      appendedCost += (qty * price);
      latestDescriptions.push(`${qty}x ${item.name || item.item_name}`);
    }
    await insertOrderItemsBatch(client, orderId, items);

    // 2. Update order totals and status
    const updatedSubtotal = Number(existingOrder.subtotal) + appendedCost;
    const updatedTotal = Number(existingOrder.total) + appendedCost;
    const newStatus = ["preparing", "ready", "completed"].includes(existingOrder.status)
      ? "pending"
      : existingOrder.status;

    const updateRes = await client.query(
      `UPDATE orders SET
        subtotal = $1,
        total = $2,
        status = $3,
        is_updated = true,
        updated = true,
        latest_added_items = $4
       WHERE id = $5
       RETURNING *`,
      [updatedSubtotal, updatedTotal, newStatus, JSON.stringify(latestDescriptions), orderId]
    );

    // Fetch all order_items
    const allItemsRes = await client.query("SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC", [orderId]);

    // Deduct stock for appended items (passes isAppend = true)
    await deductOrderInventory(client, orderId, items, null, true);

    await client.query("COMMIT");

    const fullOrder = updateRes.rows[0];
    fullOrder.order_items = allItemsRes.rows;

    // Broadcast realtime update to admin and table session room
    broadcastOrderUpdated(fullOrder);
    if (!isAdminStaff) {
      void sendNewOrderPushNotification(fullOrder, "updated");
    }

    delete fullOrder.order_access_token_hash;
    res.json(fullOrder);
  } catch (err: any) {
    await client.query("ROLLBACK");
    if (err.code === "INSUFFICIENT_STOCK" || err.code === "INSUFFICIENT_RAW_MATERIAL_STOCK" || err.status === 400) {
      res.status(400).json({ error: err.message, code: err.code || "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(500).json({ error: "Failed to append to order", details: err.message });
  } finally {
    client.release();
  }
});

// POST /api/orders/:id/cancel (Guests cancel only their own order while pending; or Admin)
router.post("/orders/:id/cancel", async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const guestToken = getGuestTokenFromRequest(req);
    const isAdmin = await isOrderStaff(req);

    const orderRes = await query("SELECT * FROM orders WHERE id = $1", [id]);
    if (orderRes.rows.length === 0) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    const order = orderRes.rows[0];

    if (!isAdmin) {
      if (!guestToken) {
        res.status(401).json({ error: "Guest session token required to cancel order" });
        return;
      }

      const hash = hashGuestToken(guestToken);
      const memberRes = await query(
        `SELECT m.id, s.status FROM table_session_members m
         JOIN table_sessions s ON m.session_id = s.id
         WHERE m.guest_token_hash = $1`,
        [hash]
      );

      if (memberRes.rows.length === 0) {
        res.status(403).json({ error: "Invalid guest token" });
        return;
      }

      const member = memberRes.rows[0];

      // Enforce: guests may edit or cancel only their own order while pending
      if (order.guest_member_id !== member.id) {
        res.status(403).json({ error: "You can only cancel your own orders." });
        return;
      }

      if (order.status !== "pending") {
        res.status(400).json({
          error: `Order cannot be cancelled because it is already ${order.status}. Only pending orders can be cancelled.`,
        });
        return;
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await reverseOrderInventory(
        client,
        id,
        isAdmin ? ((req as any).admin?.email || "admin") : "customer_cancellation"
      );
      const updateRes = await client.query(
        "UPDATE orders SET status = 'cancelled', is_active = false WHERE id = $1 RETURNING *",
        [id]
      );
      await client.query("COMMIT");
      const updatedOrder = updateRes.rows[0];

      broadcastOrderStatusChanged(id, "cancelled", false, false, order.session_id);

      res.json({ success: true, message: "Order cancelled successfully", order: updatedOrder });
    } catch (err: any) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    res.status(500).json({ error: "Failed to cancel order", details: err.message });
  }
});

// PATCH /api/orders/:id (Admin edits items, quantities, or remarks on an unpaid, non-cancelled order)
router.patch("/orders/:id", requirePermission("orders"), async (req: Request, res: Response) => {
  const id = parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid order ID" });
    return;
  }

  const { items, notes } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "Order must keep at least one item." });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const orderRes = await client.query(
      `SELECT o.*, s.is_paid AS session_is_paid
       FROM orders o
       LEFT JOIN table_sessions s ON s.id = o.session_id
       WHERE o.id = $1
       FOR UPDATE OF o`,
      [id],
    );
    if (orderRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Order not found" });
      return;
    }

    const existingOrder = orderRes.rows[0];
    if (existingOrder.status === "cancelled") {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Cancelled orders cannot be edited." });
      return;
    }
    if (existingOrder.is_paid || existingOrder.session_is_paid) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Paid orders cannot be edited." });
      return;
    }

    const verifiedItems = await resolveVerifiedOrderItems(client, items, { preserveExistingNames: true });
    if (verifiedItems.length === 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Order must include at least one valid item." });
      return;
    }

    const existingItemsRes = await client.query(
      `SELECT oi.id, oi.quantity, oi.price, oi.item_name, oi.special_instructions, koi.kot_id
       FROM order_items oi
       LEFT JOIN kot_order_items koi ON koi.order_item_id = oi.id
       WHERE oi.order_id = $1`,
      [id],
    );
    const existingById = new Map<number, any>(
      existingItemsRes.rows.map((r: any) => [Number(r.id), r]),
    );

    const adminEmail = (req as any).admin?.email || "admin";
    await reverseOrderInventory(client, id, adminEmail);
    await reverseOrderRawMaterials(client, id, adminEmail);

    const retainedIds = new Set<number>();
    const newItemsToInsert: any[] = [];
    let anyItemEdited = false;

    for (const item of verifiedItems) {
      const existingRow = item.id ? existingById.get(item.id) : null;
      if (existingRow) {
        retainedIds.add(existingRow.id);
        const qtyChanged = Number(existingRow.quantity) !== Number(item.quantity);
        const priceChanged = Number(existingRow.price) !== Number(item.price);
        const instrChanged =
          item.specialInstructions !== undefined &&
          String(existingRow.special_instructions || "").trim() !==
            String(item.specialInstructions || "").trim();
        if (qtyChanged || priceChanged || instrChanged) {
          anyItemEdited = true;
        }
        if (qtyChanged || priceChanged || item.specialInstructions !== undefined) {
          await client.query(
            `UPDATE order_items
             SET quantity = $1, price = $2, special_instructions = $3
             WHERE id = $4 AND order_id = $5`,
            [
              item.quantity,
              item.price,
              item.specialInstructions ?? null,
              existingRow.id,
              id,
            ],
          );
        }
      } else {
        newItemsToInsert.push(item);
      }
    }

    const removedIds = existingItemsRes.rows
      .map((r: any) => Number(r.id))
      .filter((rowId: number) => !retainedIds.has(rowId));

    if (removedIds.length > 0) {
      anyItemEdited = true;
      await client.query(
        `DELETE FROM order_items WHERE order_id = $1 AND id = ANY($2::int[])`,
        [id, removedIds],
      );
    }

    if (newItemsToInsert.length > 0) {
      anyItemEdited = true;
      await insertOrderItemsBatch(client, id, newItemsToInsert);
    }

    const calculatedSubtotal = verifiedItems.reduce(
      (sum, item) => sum + Number(item.price) * Number(item.quantity),
      0,
    );
    // Do not auto-apply new offers on order edit; only re-validate an offer already attached to the order
    let appliedDiscount = 0;
    let appliedOfferId: number | null = null;
    let appliedPromoCode: string | null = null;

    if (existingOrder.promo_code) {
      const reval = await validateOfferCode(existingOrder.promo_code, calculatedSubtotal, verifiedItems);
      if (reval.valid && Number(reval.discountAmount) > 0) {
        appliedDiscount = Number(reval.discountAmount) || 0;
        appliedOfferId = reval.offer?.id || existingOrder.offer_id || null;
        appliedPromoCode = existingOrder.promo_code;
      }
    } else if (existingOrder.offer_id) {
      const reval = await validateOfferById(Number(existingOrder.offer_id), calculatedSubtotal, verifiedItems);
      if (reval.valid && Number(reval.discountAmount) > 0) {
        appliedDiscount = Number(reval.discountAmount) || 0;
        appliedOfferId = reval.offer?.id || Number(existingOrder.offer_id);
        appliedPromoCode = reval.offer?.code || null;
      }
    }

    const existingTax = Number(existingOrder.tax || 0);
    const calculatedTotal = Math.max(
      0,
      Math.round((calculatedSubtotal - appliedDiscount + existingTax) * 100) / 100,
    );

    const nextNotes =
      notes !== undefined
        ? String(notes || "").trim() || null
        : existingOrder.notes;
    const notesChanged =
      String(nextNotes || "").trim() !== String(existingOrder.notes || "").trim();
    const hadAnyKot = existingItemsRes.rows.some((r: any) => Boolean(r.kot_id));
    if (hadAnyKot && (anyItemEdited || notesChanged)) {
      await client.query(`DELETE FROM kot_order_items WHERE order_id = $1`, [id]);
    }
    const latestDescriptions = verifiedItems.map((it) => `${it.quantity}x ${it.name}`);

    const updateRes = await client.query(
      `UPDATE orders
       SET subtotal = $1,
           discount = $2,
           offer_id = $3,
           promo_code = $4,
           total = $5,
           notes = $6,
           updated = true,
           is_updated = $7,
           latest_added_items = $8
       WHERE id = $9
       RETURNING *`,
      [
        calculatedSubtotal,
        appliedDiscount,
        appliedOfferId,
        appliedPromoCode,
        calculatedTotal,
        nextNotes,
        hadAnyKot || existingOrder.status !== "pending",
        JSON.stringify(latestDescriptions),
        id,
      ],
    );

    await deductOrderInventory(client, id, verifiedItems, appliedOfferId);

    if (existingOrder.session_id) {
      await client.query(
        `UPDATE invoice_records
         SET is_superseded = TRUE, updated_at = NOW()
         WHERE session_id = $1 AND is_superseded = FALSE AND payment_status = 'unpaid'`,
        [existingOrder.session_id],
      );
    }

    const allItemsRes = await client.query(
      `SELECT
         oi.*,
         koi.kot_id,
         kr.status AS kot_status,
         kr.kot_number
       FROM order_items oi
       LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
       LEFT JOIN kot_records kr ON koi.kot_id = kr.id
       WHERE oi.order_id = $1
       ORDER BY oi.id ASC`,
      [id],
    );

    await client.query("COMMIT");

    const fullOrder = updateRes.rows[0];
    fullOrder.order_items = allItemsRes.rows;
    delete fullOrder.order_access_token_hash;

    broadcastOrderUpdated(fullOrder);
    res.json(fullOrder);
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    if (
      err.code === "INSUFFICIENT_STOCK" ||
      err.code === "INSUFFICIENT_RAW_MATERIAL_STOCK" ||
      err.status === 400
    ) {
      res.status(400).json({ error: err.message, code: err.code || "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(500).json({ error: "Failed to edit order", details: err.message });
  } finally {
    client.release();
  }
});

// PATCH /api/orders/:id/status (Staff/Admin only controls order status)
router.patch("/orders/:id/status", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const id = parseInt(String(req.params.id), 10);
    const { status } = req.body || {};

    if (!status) {
      res.status(400).json({ error: "Status is required." });
      return;
    }

    const allowedStatuses = ["pending", "accepted", "preparing", "ready", "served", "completed", "cancelled"];
    if (!allowedStatuses.includes(status)) {
      res.status(400).json({ error: `Invalid status: ${status}. Allowed: ${allowedStatuses.join(", ")}` });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const lockedOrderRes = await client.query(
        "SELECT id, status, inventory_deducted, raw_materials_deducted FROM orders WHERE id = $1 FOR UPDATE",
        [id]
      );
      if (lockedOrderRes.rows.length === 0) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "Order not found" });
        return;
      }
      const lockedOrder = lockedOrderRes.rows[0];

      // If status is transitioning to cancelled, reverse any deducted inventory
      if (status === "cancelled") {
        const adminEmail = (req as any).admin?.email || "admin";
        await reverseOrderInventory(client, id, adminEmail);
      } else if (status === "accepted" || status === "preparing" || status === "completed") {
        // If order was previously cancelled, re-deduct on reinstatement
        if (!lockedOrder.inventory_deducted || !lockedOrder.raw_materials_deducted) {
          const itemsRes = await client.query(
            "SELECT menu_item_id, item_name, quantity, price FROM order_items WHERE order_id = $1",
            [id]
          );
          await deductOrderInventory(client, id, itemsRes.rows);
        }
      }

      // Orders remain active for the table session until session closed or order is cancelled/completed
      const isActive = (status === "cancelled" || status === "completed") ? false : true;

      const updateFields = [
        "status = $1",
        "is_active = $2",
      ];
      const values: any[] = [status, isActive];
      let idx = 3;

      if (req.body?.isPaid !== undefined) {
        updateFields.push(`is_paid = $${idx}`);
        values.push(Boolean(req.body.isPaid));
        idx++;
      } else if (status === "completed") {
        updateFields.push(`is_paid = true`);
      }

      if (status === "preparing") {
        updateFields.push(`is_updated = false`);
        updateFields.push(`latest_added_items = '[]'::jsonb`);
      }

      values.push(id);
      const result = await client.query(
        `UPDATE orders SET ${updateFields.join(", ")} WHERE id = $${idx} RETURNING *`,
        values
      );

      if (result.rows.length === 0) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "Order not found" });
        return;
      }

      await client.query("COMMIT");

      const order = result.rows[0];

      // Automatically enqueue Kitchen Order Ticket (KOT) when order reaches "accepted"
      let autoKot: {
        kotNumber?: string;
        jobId?: number;
        status?: string;
        errorMessage?: string | null;
        printerOnline?: boolean;
      } | null = null;
      if (status === "accepted") {
        try {
          const settingsRes = await query(
            "SELECT auto_print_kot FROM restaurant_settings LIMIT 1"
          );
          if (settingsRes.rows[0]?.auto_print_kot !== false) {
            const kotRes = await enqueueOrderKotJob(id, { auto: true, waitForPrint: false });
            if (!kotRes.skipped) {
              const printerOnline = await isAnyPrinterOnlineNow();
              autoKot = {
                kotNumber: kotRes.kot.kot_number,
                jobId: kotRes.printJob.id,
                status: kotRes.printJob.status,
                errorMessage: kotRes.printJob.error_message || null,
                printerOnline,
              };
            }
          }
        } catch (kotErr: any) {
          console.error("[auto-kot] Failed to queue KOT for order", id, kotErr?.message || kotErr);
        }
      }

      // Broadcast status change over Socket.IO to admin and session room
      broadcastOrderStatusChanged(id, status, order.is_active, order.is_paid, order.session_id);

      res.json(autoKot ? { ...order, autoKot } : order);
    } catch (err: any) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    if (err.code === "INSUFFICIENT_STOCK" || err.code === "INSUFFICIENT_RAW_MATERIAL_STOCK" || err.status === 400) {
      res.status(400).json({ error: err.message, code: err.code || "INSUFFICIENT_STOCK" });
      return;
    }
    res.status(500).json({ error: "Failed to update order status", details: err.message });
  }
});

// PATCH /api/orders/:orderId/items/:itemId/served (Admin only - syncs served/green mark across all admins)
router.patch("/orders/:orderId/items/:itemId/served", requirePermission("orders"), async (req: Request, res: Response) => {
  try {
    const orderId = Number.parseInt(String(req.params.orderId), 10);
    const itemId = Number.parseInt(String(req.params.itemId), 10);
    if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(itemId) || itemId <= 0) {
      res.status(400).json({ error: "Invalid orderId or itemId" });
      return;
    }

    const isServed = req.body?.isServed;
    if (typeof isServed !== "boolean") {
      res.status(400).json({ error: "isServed must be a boolean" });
      return;
    }

    const result = await query(
      `UPDATE order_items oi
       SET is_served = $1
       FROM orders o
       WHERE oi.id = $2
         AND oi.order_id = $3
         AND o.id = oi.order_id
       RETURNING oi.id, oi.order_id, oi.is_served, o.session_id`,
      [isServed, itemId, orderId],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Order item not found" });
      return;
    }

    const updated = result.rows[0];
    broadcastOrderItemServedChanged(
      Number(updated.order_id),
      Number(updated.id),
      Boolean(updated.is_served),
      updated.session_id ?? null,
    );

    res.json({
      orderId: Number(updated.order_id),
      itemId: Number(updated.id),
      is_served: Boolean(updated.is_served),
      session_id: updated.session_id ?? null,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to update order item served status", details: err.message });
  }
});

// DELETE /api/orders/:id (Admin only)
router.delete("/orders/:id", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const id = parseInt(String(req.params.id), 10);
    const checkRes = await query("SELECT session_id FROM orders WHERE id = $1", [id]);
    const sessionId = checkRes.rows[0]?.session_id;

    const result = await query("DELETE FROM orders WHERE id = $1 RETURNING id", [id]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: "Order not found" });
      return;
    }

    broadcastOrderDeleted(id, sessionId);
    res.json({ success: true, message: "Order deleted", id });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to delete order", details: err.message });
  }
});

export default router;
