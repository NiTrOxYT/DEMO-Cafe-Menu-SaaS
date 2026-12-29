import { Router, Request, Response } from "express";
import crypto from "crypto";
import { query, pool } from "../db/index.js";
import {
  generateGuestToken,
  getGuestTokenFromRequest,
  hashGuestToken,
  setGuestTokenCookies,
  verifyGuestToken,
} from "../lib/tokens.js";
import { hasAnyPermission, requirePermission, resolveAdminFromRequest } from "../lib/auth.js";
import { createRateLimiter } from "../lib/security.js";
import {
  requireCustomerLocationOrAdmin,
  setCustomerAccessCookie,
  signCustomerAccessToken,
} from "../lib/location.js";
import {
  broadcastSessionCreated,
  broadcastSessionUpdated,
  broadcastSessionPartnerScan,
  broadcastSessionCartUpdated,
  broadcastSessionFinished,
  broadcastSessionClosed,
  getSessionAutoCloseAt,
} from "../socket.js";

const router = Router();

const PARTNER_SCAN_TTL_MS = 15 * 60 * 1000;
const pendingPartnerScans = new Map<number, number>();

function markPartnerScanPending(sessionId: number): void {
  pendingPartnerScans.set(sessionId, Date.now() + PARTNER_SCAN_TTL_MS);
}

function clearPartnerScanPending(sessionId: number): void {
  pendingPartnerScans.delete(sessionId);
}

function hasPartnerScanPending(sessionId: number): boolean {
  const expiresAt = pendingPartnerScans.get(sessionId);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    pendingPartnerScans.delete(sessionId);
    return false;
  }
  return true;
}

interface SharedCartItem {
  id: number;
  name: string;
  price: number;
  quantity: number;
  imageUrl?: string;
  sizeLabel?: string;
}

function normalizeCartItems(raw: any): SharedCartItem[] {
  if (!Array.isArray(raw)) return [];
  const clean: SharedCartItem[] = [];
  for (const row of raw) {
    const id = Number(row?.id);
    const price = Number(row?.price);
    const quantity = Math.min(99, Math.max(0, Math.floor(Number(row?.quantity))));
    const name = typeof row?.name === "string" ? row.name.trim() : "";
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(price) || price < 0 || quantity <= 0 || !name) {
      continue;
    }
    clean.push({
      id,
      name,
      price,
      quantity,
      ...(typeof row?.imageUrl === "string" && row.imageUrl ? { imageUrl: row.imageUrl } : {}),
      ...(typeof row?.sizeLabel === "string" && row.sizeLabel ? { sizeLabel: row.sizeLabel } : {}),
    });
  }
  return clean;
}

function applyCartMutation(current: SharedCartItem[], body: any): SharedCartItem[] | null {
  const action = body?.action;
  if (action === "clear") return [];

  if (action === "add") {
    const rawItem = body?.item;
    const id = Number(rawItem?.id);
    const price = Number(rawItem?.price);
    const name = typeof rawItem?.name === "string" ? rawItem.name.trim() : "";
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(price) || price < 0 || !name) {
      return null;
    }
    const sizeLabel = typeof rawItem?.sizeLabel === "string" && rawItem.sizeLabel ? rawItem.sizeLabel : undefined;
    const imageUrl = typeof rawItem?.imageUrl === "string" && rawItem.imageUrl ? rawItem.imageUrl : undefined;
    const existing = current.find((i) => i.id === id && (i.sizeLabel || "") === (sizeLabel || ""));
    if (existing) {
      return current.map((i) =>
        i.id === id && (i.sizeLabel || "") === (sizeLabel || "")
          ? { ...i, quantity: Math.min(99, i.quantity + 1) }
          : i
      );
    }
    return [...current, { id, name, price, quantity: 1, ...(imageUrl ? { imageUrl } : {}), ...(sizeLabel ? { sizeLabel } : {}) }];
  }

  if (action === "remove") {
    const id = Number(body?.id);
    if (!Number.isInteger(id) || id <= 0) return null;
    const hasSizeLabel = body?.sizeLabel !== undefined;
    const sizeLabel = typeof body?.sizeLabel === "string" ? body.sizeLabel : "";
    const targetIdx = hasSizeLabel
      ? current.findIndex((i) => i.id === id && (i.sizeLabel || "") === sizeLabel)
      : current.map((i) => i.id).lastIndexOf(id);
    if (targetIdx === -1) return current;
    const target = current[targetIdx];
    if (target.quantity <= 1) return current.filter((_, idx) => idx !== targetIdx);
    return current.map((i, idx) => (idx === targetIdx ? { ...i, quantity: i.quantity - 1 } : i));
  }

  return null;
}

const joinAttemptLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 25,
  message: "Too many table code attempts. Please wait a few minutes or ask staff for help.",
});

function verifyJoinCodeMatch(submitted: string, expected: string | null | undefined): boolean {
  if (!submitted || !expected || submitted.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(submitted, "utf8"), Buffer.from(expected, "utf8"));
}

// Helper to check if request is from an active staff/admin allowed on Orders
async function isOrderStaff(req: Request): Promise<boolean> {
  const admin = await resolveAdminFromRequest(req);
  return hasAnyPermission(admin, ["orders"]);
}

/**
 * GET /api/tables/:tableNumber/session
 * Inspects whether an active session exists for this table.
 * If guest presents x-guest-token, checks their existing membership.
 */
router.get("/tables/:tableNumber/session", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  try {
    const tableNumber = String(req.params.tableNumber).trim();
    const guestToken = getGuestTokenFromRequest(req, tableNumber);

    const sessionRes = await query(
      `SELECT id, cafe_id, table_number, party_size, status, join_code, cart_items, created_at
       FROM table_sessions
       WHERE table_number = $1 AND status = 'active'
       ORDER BY created_at DESC
       LIMIT 1`,
      [tableNumber]
    );

    if (sessionRes.rows.length === 0) {
      res.json({ active: false });
      return;
    }

    const session = sessionRes.rows[0];

    // Count existing distinct members
    const membersCountRes = await query(
      "SELECT count(*) AS count FROM table_session_members WHERE session_id = $1",
      [session.id]
    );
    const membersCount = parseInt(membersCountRes.rows[0]?.count || "0", 10);
    const isFull = membersCount >= 20;

    // Check if current guest is already a member
    let isMember = false;
    let memberData: any = null;

    if (guestToken) {
      const hash = hashGuestToken(guestToken);
      const memberRes = await query(
        `SELECT id, session_id, guest_name, is_first_guest, created_at
         FROM table_session_members
         WHERE session_id = $1 AND guest_token_hash = $2`,
        [session.id, hash]
      );
      if (memberRes.rows.length > 0) {
        isMember = true;
        memberData = memberRes.rows[0];
      }
    }

    // Notify first guest's device that a partner just scanned this table's QR
    if (!isMember && !isFull && String(req.query.silent || "") !== "1") {
      markPartnerScanPending(session.id);
      broadcastSessionPartnerScan(session.id, session.table_number);
    }

    res.json({
      active: true,
      session: {
        id: session.id,
        tableNumber: session.table_number,
        partySize: session.party_size,
        status: session.status,
        ...(isMember && session.join_code ? { joinCode: session.join_code } : {}),
        createdAt: session.created_at,
      },
      membersCount,
      isFull,
      isMember,
      partnerScanPending: isMember ? hasPartnerScanPending(session.id) : false,
      requiresJoinCode: !isMember && !isFull && Boolean(session.join_code),
      ...(isMember ? { cartItems: normalizeCartItems(session.cart_items) } : {}),
      member: memberData
        ? {
            id: memberData.id,
            isFirstGuest: memberData.is_first_guest,
            guestName: memberData.guest_name,
          }
        : null,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to check table session", details: err.message });
  }
});

/**
 * POST /api/tables/:tableNumber/session
 * Creates the active session for a table.
 * First guest chooses party size (1, 2, 3, 4).
 * Backend sets maximum party size and adds first guest immediately.
 */
router.post("/tables/:tableNumber/session", requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const tableNumber = String(req.params.tableNumber).trim();
    const { partySize, guestName } = req.body || {};

    const size = partySize !== undefined && partySize !== null ? parseInt(String(partySize), 10) : 1;
    if (!Number.isInteger(size) || size < 1 || size > 20) {
      res.status(400).json({
        error: "Invalid party size. Allowed range is 1 to 20.",
      });
      return;
    }

    // Check if an active session already exists (enforced by DB partial unique index as well)
    const existingRes = await client.query(
      "SELECT id, party_size, created_at FROM table_sessions WHERE table_number = $1 AND status = 'active'",
      [tableNumber]
    );

    if (existingRes.rows.length > 0) {
      res.status(409).json({
        error: "An active session already exists for this table",
        session: existingRes.rows[0],
      });
      return;
    }

    await client.query("BEGIN");

    // 1. Create session with a random 4-digit join code so outsiders cannot hijack open slots
    const joinCode = String(crypto.randomInt(1000, 10000));
    const insertSessionRes = await client.query(
      `INSERT INTO table_sessions (table_number, party_size, status, join_code, created_by, created_at)
       VALUES ($1, $2, 'active', $3, 'qr', NOW())
       RETURNING *`,
      [tableNumber, size, joinCode]
    );
    const session = insertSessionRes.rows[0];

    // 2. Generate first guest credentials
    const { token: plainToken, hash: tokenHash } = generateGuestToken();

    const insertMemberRes = await client.query(
      `INSERT INTO table_session_members (
        session_id, guest_token_hash, guest_name, is_first_guest, created_at
      ) VALUES ($1, $2, $3, true, NOW())
      RETURNING *`,
      [session.id, tokenHash, guestName || "Guest 1"]
    );
    const member = insertMemberRes.rows[0];

    await client.query("COMMIT");

    // Broadcast session creation to admin live board
    broadcastSessionCreated({
      id: session.id,
      tableNumber: session.table_number,
      partySize: session.party_size,
      membersCount: 1,
      status: session.status,
      createdBy: "qr",
      createdAt: session.created_at,
    });

    const customerToken = signCustomerAccessToken(session.table_number);
    setGuestTokenCookies(res, session.table_number, plainToken);
    setCustomerAccessCookie(res, customerToken);
    res.status(201).json({
      session: {
        id: session.id,
        tableNumber: session.table_number,
        partySize: session.party_size,
        status: session.status,
        joinCode: session.join_code,
        createdAt: session.created_at,
      },
      guestToken: plainToken,
      customerToken,
      member: {
        id: member.id,
        isFirstGuest: true,
        guestName: member.guest_name,
      },
      membersCount: 1,
      cartItems: [],
    });
  } catch (err: any) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: "Failed to create table session", details: err.message });
  } finally {
    client.release();
  }
});

/**
 * POST /api/tables/:tableNumber/session/join
 * Joins an existing active session for this table.
 * If current members < party_size, issues new guest credentials and adds to session.
 * If party size reached, rejects with "This table session is full".
 * If already a member (via valid x-guest-token), returns existing credentials without double-counting.
 */
router.post("/tables/:tableNumber/session/join", joinAttemptLimiter, requireCustomerLocationOrAdmin, async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const tableNumber = String(req.params.tableNumber).trim();
    const { guestName, joinCode } = req.body || {};
    const guestToken = getGuestTokenFromRequest(req, tableNumber);

    const sessionRes = await client.query(
      `SELECT id, table_number, party_size, status, join_code, cart_items, created_at
       FROM table_sessions
       WHERE table_number = $1 AND status = 'active'
       ORDER BY created_at DESC
       LIMIT 1`,
      [tableNumber]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "No active session exists for this table" });
      return;
    }

    const session = sessionRes.rows[0];

    // Check if guest already has a valid membership token for this active session
    if (guestToken) {
      const hash = hashGuestToken(guestToken);
      const existingMemberRes = await client.query(
        `SELECT id, session_id, guest_name, is_first_guest, created_at
         FROM table_session_members
         WHERE session_id = $1 AND guest_token_hash = $2`,
        [session.id, hash]
      );
      if (existingMemberRes.rows.length > 0) {
        const member = existingMemberRes.rows[0];
        const countRes = await client.query(
          "SELECT count(*) as count FROM table_session_members WHERE session_id = $1",
          [session.id]
        );
        const customerToken = signCustomerAccessToken(session.table_number);
        setGuestTokenCookies(res, session.table_number, guestToken);
        setCustomerAccessCookie(res, customerToken);
        res.json({
          session: {
            id: session.id,
            tableNumber: session.table_number,
            partySize: session.party_size,
            status: session.status,
            joinCode: session.join_code,
            createdAt: session.created_at,
          },
          guestToken,
          customerToken,
          member: {
            id: member.id,
            isFirstGuest: member.is_first_guest,
            guestName: member.guest_name,
          },
          membersCount: parseInt(countRes.rows[0]?.count || "1", 10),
          cartItems: normalizeCartItems(session.cart_items),
          alreadyMember: true,
        });
        return;
      }
    }

    if (session.join_code) {
      const submittedCode = String(joinCode || "").trim();
      if (!submittedCode) {
        res.status(403).json({
          error: "Enter the 4-digit Table Code shown on your companion's phone to join this table.",
          code: "JOIN_CODE_REQUIRED",
        });
        return;
      }
      if (!verifyJoinCodeMatch(submittedCode, session.join_code)) {
        res.status(403).json({
          error: "Incorrect Table Code. Ask the person at this table (or staff) for the 4-digit code.",
          code: "INVALID_JOIN_CODE",
        });
        return;
      }
    }

    await client.query("BEGIN");

    // Lock session row to prevent race conditions on simultaneous joins
    const lockRes = await client.query(
      "SELECT id, party_size, cart_items FROM table_sessions WHERE id = $1 AND status = 'active' FOR UPDATE",
      [session.id]
    );

    if (lockRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Table session is no longer active" });
      return;
    }

    const currentMembersRes = await client.query(
      "SELECT count(*) AS count FROM table_session_members WHERE session_id = $1",
      [session.id]
    );
    const currentMembers = parseInt(currentMembersRes.rows[0]?.count || "0", 10);

    // Safety cap against abuse; party_size expands dynamically as partners pair via QR or 4-digit code
    if (currentMembers >= 20) {
      await client.query("ROLLBACK");
      res.status(403).json({
        error: "This table session is full",
        code: "SESSION_FULL",
        partySize: session.party_size,
        membersCount: currentMembers,
      });
      return;
    }

    // Add new member
    const { token: plainToken, hash: tokenHash } = generateGuestToken();
    const newMembersCount = currentMembers + 1;

    const insertMemberRes = await client.query(
      `INSERT INTO table_session_members (
        session_id, guest_token_hash, guest_name, is_first_guest, created_at
      ) VALUES ($1, $2, $3, false, NOW())
      RETURNING *`,
      [session.id, tokenHash, guestName || `Guest ${newMembersCount}`]
    );
    const newMember = insertMemberRes.rows[0];

    const updatedSessRes = await client.query(
      `UPDATE table_sessions
       SET party_size = GREATEST(party_size, $1)
       WHERE id = $2
       RETURNING party_size`,
      [newMembersCount, session.id]
    );
    const updatedPartySize = Number(updatedSessRes.rows[0]?.party_size || newMembersCount);

    await client.query("COMMIT");
    clearPartnerScanPending(session.id);

    // Broadcast session member update to other guests and admin
    broadcastSessionUpdated({
      id: session.id,
      tableNumber: session.table_number,
      partySize: updatedPartySize,
      membersCount: newMembersCount,
      partnerScanPending: false,
      status: session.status,
    });

    const customerToken = signCustomerAccessToken(session.table_number);
    setGuestTokenCookies(res, session.table_number, plainToken);
    setCustomerAccessCookie(res, customerToken);
    res.status(200).json({
      session: {
        id: session.id,
        tableNumber: session.table_number,
        partySize: updatedPartySize,
        status: session.status,
        joinCode: session.join_code,
        createdAt: session.created_at,
      },
      guestToken: plainToken,
      customerToken,
      member: {
        id: newMember.id,
        isFirstGuest: false,
        guestName: newMember.guest_name,
      },
      membersCount: newMembersCount,
      cartItems: normalizeCartItems(lockRes.rows[0]?.cart_items),
    });
  } catch (err: any) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: "Failed to join table session", details: err.message });
  } finally {
    client.release();
  }
});

/**
 * POST /api/sessions/:id/cart
 * Atomically mutates the shared cart for an active table session and broadcasts updates to all paired devices.
 */
router.post("/sessions/:id/cart", async (req: Request, res: Response) => {
  const client = await pool.connect();
  try {
    const sessionId = parseInt(String(req.params.id), 10);
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      res.status(400).json({ error: "Invalid session ID" });
      return;
    }

    const sessionRes = await client.query(
      "SELECT id, table_number, status FROM table_sessions WHERE id = $1",
      [sessionId]
    );
    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const session = sessionRes.rows[0];
    if (session.status !== "active") {
      res.status(403).json({ error: "This table session has ended." });
      return;
    }

    const guestToken = getGuestTokenFromRequest(req, String(session.table_number));
    if (!guestToken) {
      res.status(401).json({ error: "Guest token required to update table cart" });
      return;
    }

    const hash = hashGuestToken(guestToken);
    const memberRes = await client.query(
      "SELECT id FROM table_session_members WHERE session_id = $1 AND guest_token_hash = $2",
      [sessionId, hash]
    );
    if (memberRes.rows.length === 0) {
      res.status(403).json({ error: "Access denied. Not a member of this table session." });
      return;
    }

    await client.query("BEGIN");
    const lockedRes = await client.query(
      "SELECT cart_items FROM table_sessions WHERE id = $1 AND status = 'active' FOR UPDATE",
      [sessionId]
    );
    if (lockedRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(403).json({ error: "Table session is no longer active." });
      return;
    }

    const currentItems = normalizeCartItems(lockedRes.rows[0].cart_items);
    const nextItems = applyCartMutation(currentItems, req.body);
    if (!nextItems) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Invalid cart action" });
      return;
    }

    await client.query(
      "UPDATE table_sessions SET cart_items = $1::jsonb WHERE id = $2",
      [JSON.stringify(nextItems), sessionId]
    );
    await client.query("COMMIT");

    broadcastSessionCartUpdated(sessionId, nextItems);
    res.json({ items: nextItems });
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    res.status(500).json({ error: "Failed to update shared cart", details: err.message });
  } finally {
    client.release();
  }
});

/**
 * GET /api/sessions/:id/orders
 * Returns all orders placed in this session.
 * Requires valid guest token belonging to this session OR admin credentials.
 * Includes `is_mine: boolean` so guests know which orders are their own.
 */
router.get("/sessions/:id/orders", async (req: Request, res: Response) => {
  try {
    const sessionId = parseInt(String(req.params.id), 10);
    const isAdmin = await isOrderStaff(req);

    // Verify session exists
    const sessionRes = await query("SELECT id, table_number, status FROM table_sessions WHERE id = $1", [sessionId]);
    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const session = sessionRes.rows[0];
    const guestToken = getGuestTokenFromRequest(req, String(session.table_number));

    let currentMemberId: number | null = null;

    if (!isAdmin) {
      if (session.status !== "active") {
        res.status(403).json({ error: "This table session has ended and access is revoked." });
        return;
      }

      if (!guestToken) {
        res.status(401).json({ error: "Guest token required to view session orders" });
        return;
      }

      const hash = hashGuestToken(guestToken);
      const memberRes = await query(
        "SELECT id, session_id FROM table_session_members WHERE session_id = $1 AND guest_token_hash = $2",
        [sessionId, hash]
      );

      if (memberRes.rows.length === 0) {
        res.status(403).json({ error: "Access denied. You are not a member of this table session." });
        return;
      }

      currentMemberId = memberRes.rows[0].id;
    }

    const ordersRes = await query(
      `SELECT 
        o.id,
        o.daily_order_number,
        o.cafe_id,
        o.table_id,
        o.table_number,
        o.customer_name,
        o.customer_phone,
        o.subtotal,
        o.tax,
        o.total,
        o.status,
        o.is_active,
        o.is_paid,
        o.updated,
        o.is_updated,
        o.latest_added_items,
        o.session_id,
        o.guest_member_id,
        m.guest_name,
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
              'created_at', oi.created_at
            )
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'
        ) AS order_items
      FROM orders o
      LEFT JOIN order_items oi ON o.id = oi.order_id
      LEFT JOIN table_session_members m ON o.guest_member_id = m.id
      WHERE o.session_id = $1
      GROUP BY o.id, m.guest_name
      ORDER BY o.created_at ASC`,
      [sessionId]
    );

    const orders = ordersRes.rows.map((o) => ({
      ...o,
      is_mine: currentMemberId ? o.guest_member_id === currentMemberId : true,
    }));

    res.json(orders);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch session orders", details: err.message });
  }
});

/**
 * GET /api/sessions/active
 * Admin only: returns all currently active table sessions with member counts and totals.
 */
router.get("/sessions/active", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    // Scope all aggregations strictly to active sessions so historical rows are never scanned
    const result = await query(`
      WITH active_sessions AS (
        SELECT id, table_number, party_size, status, join_code, created_by, is_paid, created_at
        FROM table_sessions
        WHERE status = 'active'
      ),
      members_agg AS (
        SELECT m.session_id, COUNT(*) AS members_count
        FROM table_session_members m
        JOIN active_sessions a ON a.id = m.session_id
        GROUP BY m.session_id
      ),
      orders_agg AS (
        SELECT
          o.session_id,
          COUNT(*) FILTER (WHERE o.status != 'cancelled') AS orders_count,
          COUNT(*) AS any_orders_count,
          BOOL_OR(o.guest_member_id IS NOT NULL) AS has_guest_member_order,
          COALESCE(SUM(o.total) FILTER (WHERE o.status != 'cancelled'), 0) AS total_amount,
          COUNT(*) FILTER (WHERE o.status NOT IN ('served', 'cancelled', 'completed')) AS unserved_orders_count
        FROM orders o
        JOIN active_sessions a ON a.id = o.session_id
        GROUP BY o.session_id
      ),
      unprinted_agg AS (
        SELECT ord.session_id, COUNT(oi.id) AS unprinted_items_count
        FROM orders ord
        JOIN active_sessions a ON a.id = ord.session_id
        JOIN order_items oi ON oi.order_id = ord.id
        LEFT JOIN kot_order_items koi ON oi.id = koi.order_item_id
        WHERE ord.status != 'cancelled' AND koi.order_item_id IS NULL
        GROUP BY ord.session_id
      ),
      kots_agg AS (
        SELECT kr.session_id, COUNT(*) AS kots_count
        FROM kot_records kr
        JOIN active_sessions a ON a.id = kr.session_id
        WHERE kr.is_reprint = FALSE
        GROUP BY kr.session_id
      )
      SELECT 
        s.id,
        s.table_number,
        s.party_size,
        s.status,
        s.join_code,
        s.created_by,
        COALESCE(s.is_paid, false) AS is_paid,
        s.created_at,
        COALESCE(m.members_count, 0) AS members_count,
        COALESCE(o.orders_count, 0) AS orders_count,
        COALESCE(o.any_orders_count, 0) AS any_orders_count,
        COALESCE(o.has_guest_member_order, false) AS has_guest_member_order,
        COALESCE(o.total_amount, 0) AS total_amount,
        COALESCE(o.unserved_orders_count, 0) AS unserved_orders_count,
        COALESCE(k.unprinted_items_count, 0) AS unprinted_items_count,
        COALESCE(kr.kots_count, 0) AS kots_count,
        inv.invoice_number AS latest_invoice_number
      FROM active_sessions s
      LEFT JOIN members_agg m ON s.id = m.session_id
      LEFT JOIN orders_agg o ON s.id = o.session_id
      LEFT JOIN unprinted_agg k ON s.id = k.session_id
      LEFT JOIN kots_agg kr ON s.id = kr.session_id
      LEFT JOIN invoice_records inv ON s.id = inv.session_id AND inv.is_superseded = FALSE
      ORDER BY s.table_number ASC, s.created_at DESC
    `);

    res.json(
      result.rows.map((r) => {
        const membersCount = parseInt(r.members_count || "0", 10);
        const createdBy =
          r.created_by ||
          (membersCount > 0 || Boolean(r.has_guest_member_order) ? "qr" : "admin");
        return {
          id: r.id,
          tableNumber: r.table_number,
          partySize: r.party_size,
          status: r.status,
          joinCode: r.join_code || null,
          createdBy,
          isPaid: Boolean(r.is_paid),
          createdAt: r.created_at,
          membersCount,
          ordersCount: parseInt(r.orders_count || "0", 10),
          totalAmount: parseFloat(r.total_amount || "0"),
          unservedOrdersCount: parseInt(r.unserved_orders_count || "0", 10),
          unprintedItemsCount: parseInt(r.unprinted_items_count || "0", 10),
          kotsCount: parseInt(r.kots_count || "0", 10),
          latestInvoiceNumber: r.latest_invoice_number || null,
          autoCloseAt: getSessionAutoCloseAt(
            Number(r.id),
            r.created_at,
            parseInt(r.any_orders_count || "0", 10) > 0,
          ),
        };
      })
    );
  } catch (err: any) {
    res.status(500).json({ error: "Failed to list active sessions", details: err.message });
  }
});

/**
 * POST /api/sessions/:id/pay
 * Admin confirms payment for a table session.
 * Available only when all session orders are served or cancelled.
 * Marks the session paid, closes it, marks all non-cancelled orders paid/inactive,
 * revokes guest access, and leaves full order history preserved.
 */
router.post("/sessions/:id/pay", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const sessionId = parseInt(String(req.params.id), 10);
    const rawMethod = req.body?.paymentMethod ? String(req.body.paymentMethod).trim() : null;
    if (rawMethod && !["Cash", "UPI", "Partial"].includes(rawMethod)) {
      res.status(400).json({ error: "Invalid payment method. Choose Cash, UPI, or Partial." });
      return;
    }
    const rawDiscount = req.body?.discount !== undefined ? Number(req.body.discount) : 0;
    if (isNaN(rawDiscount) || rawDiscount < 0) {
      res.status(400).json({ error: "Discount must be a non-negative number." });
      return;
    }

    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE id = $1 AND status = 'active'",
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Active table session not found or already closed" });
      return;
    }

    const session = sessionRes.rows[0];

    // Check if any order is still in kitchen / unserved
    const unservedRes = await query(
      "SELECT id, status FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [sessionId]
    );

    if (unservedRes.rows.length > 0) {
      res.status(400).json({
        error: `Cannot mark session as Paid. All orders must be Served or Cancelled before closing the session. Currently ${unservedRes.rows.length} order(s) are in progress.`,
        unservedCount: unservedRes.rows.length,
      });
      return;
    }

    const totalsRes = await query(
      "SELECT COALESCE(SUM(total), 0) AS total_amount FROM orders WHERE session_id = $1 AND status != 'cancelled'",
      [sessionId]
    );
    const maxDiscountable = Number(totalsRes.rows[0]?.total_amount || 0);
    const appliedManualDiscount = Math.min(maxDiscountable, Math.round(rawDiscount * 100) / 100);
    const payableTotal = Math.round(Math.max(0, maxDiscountable - appliedManualDiscount) * 100) / 100;

    let upiAmount = 0;
    let cashAmount = 0;
    if (rawMethod === "Cash") {
      cashAmount = payableTotal;
    } else if (rawMethod === "UPI") {
      upiAmount = payableTotal;
    } else if (rawMethod === "Partial") {
      const reqUpi = Number(req.body?.upiAmount ?? NaN);
      const reqCash = Number(req.body?.cashAmount ?? NaN);
      if (!Number.isFinite(reqUpi) || !Number.isFinite(reqCash) || reqUpi < 0 || reqCash < 0) {
        res.status(400).json({ error: "Valid non-negative UPI and Cash amounts are required for partial payment." });
        return;
      }
      upiAmount = Math.round(reqUpi * 100) / 100;
      cashAmount = Math.round(reqCash * 100) / 100;
      if (Math.abs((upiAmount + cashAmount) - payableTotal) > 0.05) {
        res.status(400).json({
          error: `UPI (₹${upiAmount}) + Cash (₹${cashAmount}) must equal payable total (₹${payableTotal}).`,
        });
        return;
      }
    }

    // Mark session as paid and finished (including syncing active invoice payment status)
    await query(
      `UPDATE table_sessions
       SET status = 'finished',
           is_paid = true,
           payment_method = COALESCE($2, payment_method),
           upi_amount = CASE WHEN $2 IS NOT NULL THEN $4 ELSE upi_amount END,
           cash_amount = CASE WHEN $2 IS NOT NULL THEN $5 ELSE cash_amount END,
           manual_discount = $3,
           finished_at = NOW()
       WHERE id = $1`,
      [sessionId, rawMethod, appliedManualDiscount, upiAmount, cashAmount]
    );

    // Supersede any unpaid prior invoice so generating the paid bill produces a fresh PAID copy with payment method & discount
    await query(
      `UPDATE invoice_records
       SET is_superseded = TRUE, updated_at = NOW()
       WHERE session_id = $1 AND is_superseded = FALSE AND payment_status = 'unpaid'`,
      [sessionId]
    );

    // Mark non-cancelled orders as paid & inactive (orders and item history strictly preserved in DB)
    await query(
      `UPDATE orders
       SET is_paid = true, is_active = false
       WHERE session_id = $1 AND status != 'cancelled'`,
      [sessionId]
    );

    // Broadcast session closed and revoke Socket.IO room members
    broadcastSessionFinished(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${session.table_number} session marked as Paid (${rawMethod || "Paid"}) and closed successfully`,
      sessionId: session.id,
      tableNumber: session.table_number,
      paymentMethod: rawMethod,
      upiAmount,
      cashAmount,
      manualDiscount: appliedManualDiscount,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to mark table session as paid", details: err.message });
  }
});

/**
 * POST /api/sessions/:id/finish
 * Compatible alias for marking session paid / closing table session.
 */
router.post("/sessions/:id/finish", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const sessionId = parseInt(String(req.params.id), 10);

    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE id = $1 AND status = 'active'",
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Active table session not found or already closed" });
      return;
    }

    const session = sessionRes.rows[0];

    // Enforce requirement: orders must be served or cancelled
    const unservedRes = await query(
      "SELECT id, status FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [sessionId]
    );

    if (unservedRes.rows.length > 0) {
      res.status(400).json({
        error: `Cannot mark session as Paid. All orders must be Served or Cancelled before closing the session. Currently ${unservedRes.rows.length} order(s) are in progress.`,
        unservedCount: unservedRes.rows.length,
      });
      return;
    }

    await query(
      `UPDATE table_sessions
       SET status = 'finished', is_paid = true, finished_at = NOW()
       WHERE id = $1`,
      [sessionId]
    );

    await query(
      `UPDATE invoice_records
       SET payment_status = 'paid', updated_at = NOW()
       WHERE session_id = $1 AND is_superseded = FALSE`,
      [sessionId]
    );

    await query(
      `UPDATE orders
       SET is_paid = true, is_active = false
       WHERE session_id = $1 AND status != 'cancelled'`,
      [sessionId]
    );

    broadcastSessionFinished(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${session.table_number} session closed successfully`,
      session: {
        id: session.id,
        tableNumber: session.table_number,
        partySize: session.party_size,
        status: "finished",
        isPaid: true,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to finish table session", details: err.message });
  }
});

/**
 * POST /api/tables/:tableNumber/pay-session
 * Convenience alias for admin to mark table session as paid by tableNumber.
 */
router.post("/tables/:tableNumber/pay-session", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const tableNumber = String(req.params.tableNumber).trim();
    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE table_number = $1 AND status = 'active'",
      [tableNumber]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "No active session found for this table" });
      return;
    }

    const session = sessionRes.rows[0];

    const unservedRes = await query(
      "SELECT id, status FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [session.id]
    );

    if (unservedRes.rows.length > 0) {
      res.status(400).json({
        error: `Cannot mark session as Paid: all orders must be served or cancelled before payment. (${unservedRes.rows.length} in progress)`,
        unservedCount: unservedRes.rows.length,
      });
      return;
    }

    await query(
      `UPDATE table_sessions
       SET status = 'finished', is_paid = true, finished_at = NOW()
       WHERE id = $1`,
      [session.id]
    );

    await query(
      `UPDATE invoice_records
       SET payment_status = 'paid', updated_at = NOW()
       WHERE session_id = $1 AND is_superseded = FALSE`,
      [session.id]
    );

    await query(
      `UPDATE orders
       SET is_paid = true, is_active = false
       WHERE session_id = $1 AND status != 'cancelled'`,
      [session.id]
    );

    broadcastSessionFinished(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${tableNumber} session marked as Paid`,
      sessionId: session.id,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to pay table session", details: err.message });
  }
});

/**
 * POST /api/tables/:tableNumber/finish-session
 * Convenience alias for admin to finish table session by tableNumber.
 */
router.post("/tables/:tableNumber/finish-session", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const tableNumber = String(req.params.tableNumber).trim();
    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE table_number = $1 AND status = 'active'",
      [tableNumber]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "No active session found for this table" });
      return;
    }

    const session = sessionRes.rows[0];

    const unservedRes = await query(
      "SELECT id, status FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [session.id]
    );

    if (unservedRes.rows.length > 0) {
      res.status(400).json({
        error: `Cannot mark session as Paid: all orders must be served or cancelled before payment. (${unservedRes.rows.length} in progress)`,
        unservedCount: unservedRes.rows.length,
      });
      return;
    }

    await query(
      `UPDATE table_sessions
       SET status = 'finished', is_paid = true, finished_at = NOW()
       WHERE id = $1`,
      [session.id]
    );

    await query(
      `UPDATE invoice_records
       SET payment_status = 'paid', updated_at = NOW()
       WHERE session_id = $1 AND is_superseded = FALSE`,
      [session.id]
    );

    await query(
      `UPDATE orders
       SET is_paid = true, is_active = false
       WHERE session_id = $1 AND status != 'cancelled'`,
      [session.id]
    );

    broadcastSessionFinished(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${tableNumber} session finished`,
      session,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to finish table session", details: err.message });
  }
});

/**
 * POST /api/sessions/:id/close
 * Admin closes active table session without marking the bill as paid.
 * Ends guest access, disconnects guest Socket.IO room members, prevents new joins or orders.
 * Keeps all orders, order items, and order history strictly preserved.
 * Does NOT mark orders or the session as paid (is_paid remains false).
 * Does NOT cancel any orders (orders remain in their current status for staff kitchen prep & review).
 */
router.post("/sessions/:id/close", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const sessionId = parseInt(String(req.params.id), 10);

    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE id = $1 AND status = 'active'",
      [sessionId]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "Active table session not found or already closed" });
      return;
    }

    const session = sessionRes.rows[0];

    // Query unresolved orders for logging/response context
    const unresolvedRes = await query(
      "SELECT id, status, total FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [sessionId]
    );

    // Mark session as closed while keeping is_paid as false
    await query(
      `UPDATE table_sessions
       SET status = 'closed', finished_at = NOW()
       WHERE id = $1`,
      [sessionId]
    );

    // Note: Orders are intentionally NOT modified:
    // - is_paid remains false
    // - status remains unchanged (e.g. pending, accepted, preparing, ready, served)
    // - is_active remains true for unresolved orders so admin/kitchen staff can continue prep & review

    // Disconnect guest socket room and notify clients
    broadcastSessionClosed(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${session.table_number} session closed without marking as paid. Guest access revoked.`,
      sessionId: session.id,
      tableNumber: session.table_number,
      isPaid: false,
      unresolvedOrdersCount: unresolvedRes.rows.length,
      unresolvedOrders: unresolvedRes.rows,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to close table session", details: err.message });
  }
});

/**
 * POST /api/tables/:tableNumber/close-session
 * Convenience alias for admin to close table session by tableNumber without marking bill as paid.
 */
router.post("/tables/:tableNumber/close-session", requirePermission("orders"), async (req: Request, res: Response) => {
  try {

    const tableNumber = String(req.params.tableNumber).trim();
    const sessionRes = await query(
      "SELECT * FROM table_sessions WHERE table_number = $1 AND status = 'active'",
      [tableNumber]
    );

    if (sessionRes.rows.length === 0) {
      res.status(404).json({ error: "No active session found for this table" });
      return;
    }

    const session = sessionRes.rows[0];

    const unresolvedRes = await query(
      "SELECT id, status, total FROM orders WHERE session_id = $1 AND status NOT IN ('served', 'cancelled', 'completed')",
      [session.id]
    );

    await query(
      `UPDATE table_sessions
       SET status = 'closed', finished_at = NOW()
       WHERE id = $1`,
      [session.id]
    );

    broadcastSessionClosed(session.id, session.table_number);

    res.json({
      success: true,
      message: `Table ${session.table_number} session closed without marking as paid`,
      sessionId: session.id,
      tableNumber: session.table_number,
      isPaid: false,
      unresolvedOrdersCount: unresolvedRes.rows.length,
      unresolvedOrders: unresolvedRes.rows,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to close table session", details: err.message });
  }
});

/**
 * PATCH /api/sessions/:id/name
 * Admin edits any active session display name / table assignment (stored in table_number).
 */
router.patch("/sessions/:id/name", requirePermission("orders"), async (req: Request, res: Response) => {
  const sessionId = parseInt(String(req.params.id), 10);
  const newName = String(req.body?.name ?? "").trim();

  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    res.status(400).json({ error: "Invalid session ID" });
    return;
  }
  if (!newName || newName.length > 50) {
    res.status(400).json({ error: "Session name must be between 1 and 50 characters." });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const sessionRes = await client.query(
      "SELECT id, table_number, party_size, status FROM table_sessions WHERE id = $1 FOR UPDATE",
      [sessionId],
    );
    if (sessionRes.rows.length === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Session not found" });
      return;
    }

    const session = sessionRes.rows[0];
    if (session.status !== "active") {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Only active sessions can be renamed." });
      return;
    }

    const dupRes = await client.query(
      `SELECT id FROM table_sessions
       WHERE status = 'active' AND LOWER(table_number) = LOWER($1) AND id != $2`,
      [newName, sessionId],
    );
    if (dupRes.rows.length > 0) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: `Another active session is already named "${newName}".` });
      return;
    }

    let resolvedTableId: number | null = null;
    if (/^\d+$/.test(newName)) {
      const tableLookup = await client.query(
        "SELECT id FROM restaurant_tables WHERE table_number = $1 LIMIT 1",
        [parseInt(newName, 10)],
      );
      resolvedTableId = tableLookup.rows[0]?.id ?? null;
    }

    await client.query("UPDATE table_sessions SET table_number = $1 WHERE id = $2", [newName, sessionId]);
    await client.query("UPDATE orders SET table_number = $1, table_id = $2 WHERE session_id = $3", [
      newName,
      resolvedTableId,
      sessionId,
    ]);
    await client.query(
      `UPDATE invoice_records
       SET table_number = $1, updated_at = NOW()
       WHERE session_id = $2 AND is_superseded = FALSE AND payment_status = 'unpaid'`,
      [newName, sessionId],
    );
    await client.query(
      `UPDATE print_jobs SET table_number = $1, table_id = $2
       WHERE session_id = $3 AND status IN ('PENDING', 'FAILED', 'UNCERTAIN')`,
      [newName, resolvedTableId, sessionId],
    );

    const membersRes = await client.query(
      "SELECT COUNT(*)::int AS count FROM table_session_members WHERE session_id = $1",
      [sessionId],
    );
    await client.query("COMMIT");

    broadcastSessionUpdated({
      id: session.id,
      tableNumber: newName,
      partySize: session.party_size,
      membersCount: Number(membersRes.rows[0]?.count || 0),
      status: session.status,
    });

    res.json({ success: true, sessionId: session.id, tableNumber: newName });
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    if (err?.code === "23505") {
      res.status(409).json({ error: `Another active session is already named "${newName}".` });
      return;
    }
    res.status(500).json({ error: "Failed to rename session", details: err.message });
  } finally {
    client.release();
  }
});

export default router;

