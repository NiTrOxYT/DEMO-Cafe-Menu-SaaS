import { Server as SocketIOServer, Socket } from "socket.io";
import type { Server as HTTPServer } from "http";
import cookie from "cookie";
import { verifyAdminToken } from "./lib/auth.js";
import { query, pool } from "./db/index.js";
import { verifyOrderAccessToken, hashGuestToken } from "./lib/tokens.js";
import { isAllowedOrigin } from "./lib/security.js";

let io: SocketIOServer | null = null;
const serverStartedAt = Date.now();
const sessionClients = new Map<number, Set<string>>();
const sessionIdleSince = new Map<number, number>();
let cleanupTimer: NodeJS.Timeout | null = null;
let isCleaningEmptySessions = false;

export const EMPTY_SESSION_IDLE_MS = 5 * 60 * 1000;
const EMPTY_SESSION_SWEEP_MS = 15 * 1000;

function emitSessionPresenceChanged(sessionId: number, autoCloseAt: string | null, openClients: number) {
  if (!io) return;
  io.to("admin").emit("session:presence_changed", { sessionId, autoCloseAt, openClients });
}

export function markSessionClientPresent(sessionId: number, socketId: string) {
  if (!sessionId) return;
  let sockets = sessionClients.get(sessionId);
  if (!sockets) {
    sockets = new Set<string>();
    sessionClients.set(sessionId, sockets);
  }
  const hadIdleTimer = sessionIdleSince.delete(sessionId);
  const prevSize = sockets.size;
  sockets.add(socketId);
  if (hadIdleTimer || prevSize === 0) {
    emitSessionPresenceChanged(sessionId, null, sockets.size);
  }
}

export function markSessionClientAbsent(sessionId: number, socketId: string, now = Date.now()) {
  const sockets = sessionClients.get(sessionId);
  if (!sockets) return;
  sockets.delete(socketId);
  if (sockets.size === 0) {
    sessionClients.delete(sessionId);
    sessionIdleSince.set(sessionId, now);
    emitSessionPresenceChanged(sessionId, new Date(now + EMPTY_SESSION_IDLE_MS).toISOString(), 0);
  }
}

export function getSessionOpenClientCount(sessionId: number): number {
  return sessionClients.get(sessionId)?.size || 0;
}

export function getSessionAutoCloseAt(
  sessionId: number,
  createdAt: string | Date,
  hasAnyOrders: boolean,
  now = Date.now(),
  bootTime = serverStartedAt,
): string | null {
  if (hasAnyOrders || getSessionOpenClientCount(sessionId) > 0) {
    return null;
  }
  const trackedIdleSince = sessionIdleSince.get(sessionId);
  if (trackedIdleSince !== undefined) {
    return new Date(trackedIdleSince + EMPTY_SESSION_IDLE_MS).toISOString();
  }
  const createdAtMs = new Date(createdAt).getTime();
  const baseline = Number.isFinite(createdAtMs) ? Math.max(createdAtMs, bootTime) : bootTime;
  // Wait briefly after creation/boot so normal clients connecting Socket.IO do not flash a countdown
  if (now - baseline < 5000) {
    return null;
  }
  sessionIdleSince.set(sessionId, baseline);
  return new Date(baseline + EMPTY_SESSION_IDLE_MS).toISOString();
}

export function resetSessionPresenceTracking() {
  sessionClients.clear();
  sessionIdleSince.clear();
}

export async function cleanupIdleEmptySessions(deps?: {
  now?: number;
  bootTime?: number;
  queryFn?: typeof query;
  connectFn?: () => Promise<any>;
  broadcastFn?: (sessionId: number, tableNumber: string) => void;
}): Promise<number[]> {
  const now = deps?.now ?? Date.now();
  const bootTime = deps?.bootTime ?? serverStartedAt;
  const runQuery = deps?.queryFn ?? query;
  const connect = deps?.connectFn ?? (() => pool.connect());
  const notifyClosed = deps?.broadcastFn ?? broadcastSessionClosed;

  const emptySessionsRes = await runQuery(
    `SELECT ts.id, ts.table_number, ts.created_at
     FROM table_sessions ts
     WHERE ts.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM orders o WHERE o.session_id = ts.id
       )`,
  );

  const activeEmptyIds = new Set<number>(emptySessionsRes.rows.map((row: any) => Number(row.id)));
  for (const trackedId of Array.from(sessionIdleSince.keys())) {
    if (!activeEmptyIds.has(trackedId)) {
      sessionIdleSince.delete(trackedId);
    }
  }

  const closedSessionIds: number[] = [];

  for (const row of emptySessionsRes.rows) {
    const sid = Number(row.id);
    if (getSessionOpenClientCount(sid) > 0) {
      sessionIdleSince.delete(sid);
      continue;
    }

    if (!sessionIdleSince.has(sid)) {
      const createdAtMs = new Date(row.created_at).getTime();
      const baseline = Number.isFinite(createdAtMs) ? Math.max(createdAtMs, bootTime) : bootTime;
      sessionIdleSince.set(sid, baseline);
    }

    const idleSince = sessionIdleSince.get(sid)!;
    if (now - idleSince < EMPTY_SESSION_IDLE_MS) {
      continue;
    }

    const client = await connect();
    let closedTableNumber: string | null = null;
    try {
      await client.query("BEGIN");
      const lockRes = await client.query(
        `SELECT id, table_number
         FROM table_sessions
         WHERE id = $1 AND status = 'active'
         FOR UPDATE`,
        [sid],
      );
      if (lockRes.rows.length === 0) {
        await client.query("ROLLBACK");
        sessionIdleSince.delete(sid);
        continue;
      }

      // Never close a session if an order arrived concurrently before locking
      const ordersCheck = await client.query(
        `SELECT 1 FROM orders WHERE session_id = $1 LIMIT 1`,
        [sid],
      );
      if (ordersCheck.rows.length > 0) {
        await client.query("ROLLBACK");
        sessionIdleSince.delete(sid);
        continue;
      }

      await client.query(
        `UPDATE table_sessions
         SET status = 'closed', finished_at = NOW()
         WHERE id = $1`,
        [sid],
      );
      await client.query("COMMIT");
      closedTableNumber = String(lockRes.rows[0].table_number);
      sessionIdleSince.delete(sid);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (closedTableNumber !== null) {
      notifyClosed(sid, closedTableNumber);
      closedSessionIds.push(sid);
    }
  }

  return closedSessionIds;
}

export function startEmptySessionCleanupLoop() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(async () => {
    if (isCleaningEmptySessions) return;
    isCleaningEmptySessions = true;
    try {
      const closed = await cleanupIdleEmptySessions();
      if (closed.length > 0) {
        console.log(`[Sessions] Auto-closed ${closed.length} abandoned empty session(s): ${closed.join(", ")}`);
      }
    } catch (err: any) {
      console.error("[Sessions] Failed idle empty session cleanup sweep:", err?.message || err);
    } finally {
      isCleaningEmptySessions = false;
    }
  }, EMPTY_SESSION_SWEEP_MS);
  cleanupTimer.unref();
}

export function initSocket(server: HTTPServer): SocketIOServer {
  io = new SocketIOServer(server, {
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
        .split(",")[0]
        .trim();
      callback(null, !origin || isAllowedOrigin(origin, host));
    },
    cors: {
      origin: (origin, callback) => {
        callback(null, Boolean(origin));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
    path: "/socket.io/",
  });

  io.on("connection", (socket: Socket) => {
    const joinedSessionIds = new Set<number>();

    // 1. Join Admin Room (requires verified admin session cookie)
    socket.on("join:admin", () => {
      const rawCookie = socket.handshake.headers.cookie;
      if (rawCookie) {
        const parsed = cookie.parse(rawCookie);
        const adminToken = parsed.admin_session;
        if (adminToken && verifyAdminToken(adminToken)) {
          socket.join("admin");
          socket.emit("joined:admin", { success: true });
          return;
        }
      }
      socket.emit("error", { message: "Unauthorized admin session for realtime updates" });
    });

    // 2. Join Order Room (requires matching 256-bit order capability token/cookie or valid admin session)
    socket.on("join:order", async (data: { orderId: number; token?: string }) => {
      try {
        const { orderId, token } = data || {};
        if (!orderId) {
          socket.emit("error", { message: "orderId is required to join order room" });
          return;
        }

        const rawCookie = socket.handshake.headers.cookie;
        const parsed = rawCookie ? cookie.parse(rawCookie) : {};
        const adminToken = parsed.admin_session;
        if (adminToken && verifyAdminToken(adminToken)) {
          socket.join(`order:${orderId}`);
          socket.emit("joined:order", { orderId, success: true });
          return;
        }

        const effectiveOrderToken = token || parsed[`order_token_${orderId}`];
        if (!effectiveOrderToken) {
          socket.emit("error", { message: "Capability token is required to join order room" });
          return;
        }

        const res = await query("SELECT id, order_access_token_hash FROM orders WHERE id = $1", [orderId]);
        if (res.rows.length === 0) {
          socket.emit("error", { message: "Order not found" });
          return;
        }

        const order = res.rows[0];
        if (verifyOrderAccessToken(effectiveOrderToken, order.order_access_token_hash)) {
          socket.join(`order:${orderId}`);
          socket.emit("joined:order", { orderId, success: true });
        } else {
          socket.emit("error", { message: "Invalid order capability access token" });
        }
      } catch (err) {
        socket.emit("error", { message: "Failed to join order room" });
      }
    });

    // 3. Join Table Session Room (requires valid guest capability token/cookie or admin session)
    socket.on("join:session", async (data: { sessionId: number; guestToken?: string }) => {
      try {
        const { sessionId, guestToken } = data || {};
        if (!sessionId) {
          socket.emit("error", { message: "sessionId is required to join session room" });
          return;
        }

        const rawCookie = socket.handshake.headers.cookie;
        const parsed = rawCookie ? cookie.parse(rawCookie) : {};
        const adminToken = parsed.admin_session;
        if (adminToken && verifyAdminToken(adminToken)) {
          const numericSessionId = Number(sessionId);
          socket.join(`session:${numericSessionId}`);
          joinedSessionIds.add(numericSessionId);
          markSessionClientPresent(numericSessionId, socket.id);
          socket.emit("joined:session", { sessionId: numericSessionId, success: true });
          return;
        }

        const candidateTokens = [
          guestToken,
          parsed.guest_token,
          ...Object.entries(parsed)
            .filter(([key]) => key.startsWith("guest_token_"))
            .map(([, val]) => val),
        ].filter((t): t is string => Boolean(t));

        if (candidateTokens.length === 0) {
          socket.emit("error", { message: "guestToken is required to join session room" });
          return;
        }

        const candidateHashes = Array.from(new Set(candidateTokens.map((t) => hashGuestToken(t))));
        const res = await query(`
          SELECT m.id, m.session_id, s.status, s.table_number
          FROM table_session_members m
          JOIN table_sessions s ON m.session_id = s.id
          WHERE m.session_id = $1 AND m.guest_token_hash = ANY($2::text[]) AND s.status = 'active'
        `, [sessionId, candidateHashes]);

        if (res.rows.length === 0) {
          socket.emit("error", { message: "Invalid or expired table session membership" });
          return;
        }

        const numericSessionId = Number(sessionId);
        socket.join(`session:${numericSessionId}`);
        joinedSessionIds.add(numericSessionId);
        markSessionClientPresent(numericSessionId, socket.id);
        socket.emit("joined:session", { sessionId: numericSessionId, success: true });
      } catch (err) {
        socket.emit("error", { message: "Failed to join session room" });
      }
    });

    socket.on("leave:session", (data: { sessionId: number }) => {
      const numericSessionId = Number(data?.sessionId);
      if (!numericSessionId) return;
      socket.leave(`session:${numericSessionId}`);
      joinedSessionIds.delete(numericSessionId);
      markSessionClientAbsent(numericSessionId, socket.id);
    });

    socket.on("disconnect", () => {
      for (const sid of joinedSessionIds) {
        markSessionClientAbsent(sid, socket.id);
      }
      joinedSessionIds.clear();
    });
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) {
    throw new Error("Socket.IO not initialized!");
  }
  return io;
}

export function broadcastSessionCreated(session: any) {
  if (!io) return;
  io.to("admin").emit("session:created", session);
}

export function broadcastSessionUpdated(session: any) {
  if (!io) return;
  io.to("admin").emit("session:updated", session);
  io.to(`session:${session.id}`).emit("session:updated", session);
}

export function broadcastSessionPartnerScan(sessionId: number, tableNumber: string) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("session:partner_scan", {
    sessionId,
    tableNumber,
    requestedAt: Date.now(),
  });
}

export function broadcastSessionCartUpdated(sessionId: number, items: any[]) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("session:cart_updated", {
    sessionId,
    items,
    updatedAt: Date.now(),
  });
}

export function broadcastSessionFinished(sessionId: number, tableNumber: string) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("session:finished", { sessionId, tableNumber });
  io.to("admin").emit("session:finished", { sessionId, tableNumber });
  // Disconnect / remove all sockets from the session room
  io.in(`session:${sessionId}`).socketsLeave(`session:${sessionId}`);
}

export function broadcastSessionClosed(sessionId: number, tableNumber: string) {
  if (!io) return;
  io.to(`session:${sessionId}`).emit("session:closed", { sessionId, tableNumber });
  io.to(`session:${sessionId}`).emit("session:finished", { sessionId, tableNumber });
  io.to("admin").emit("session:closed", { sessionId, tableNumber });
  io.to("admin").emit("session:finished", { sessionId, tableNumber });
  // Disconnect / remove all sockets from the session room
  io.in(`session:${sessionId}`).socketsLeave(`session:${sessionId}`);
}

export function broadcastOrderCreated(order: any) {
  if (!io) return;
  // Broadcast to admin room for kitchen display and sound notifications
  io.to("admin").emit("order:created", order);
  if (order.session_id) {
    io.to(`session:${order.session_id}`).emit("session:order_created", order);
    io.to(`session:${order.session_id}`).emit("order:created", order);
  }
}

export function broadcastOrderUpdated(order: any) {
  if (!io) return;
  io.to("admin").emit("order:updated", order);
  io.to(`order:${order.id}`).emit("order:updated", order);
  if (order.session_id) {
    io.to(`session:${order.session_id}`).emit("session:order_updated", order);
    io.to(`session:${order.session_id}`).emit("order:updated", order);
  }
}

export function broadcastOrderStatusChanged(id: number, status: string, isActive: boolean, isPaid: boolean, sessionId?: number) {
  if (!io) return;
  const payload = { id, status, is_active: isActive, is_paid: isPaid, session_id: sessionId };
  io.to("admin").emit("order:status_changed", payload);
  io.to(`order:${id}`).emit("order:status_changed", payload);
  if (sessionId) {
    io.to(`session:${sessionId}`).emit("order:status_changed", payload);
  }
}

export function broadcastOrderItemServedChanged(
  orderId: number,
  itemId: number,
  isServed: boolean,
  sessionId?: number | null,
) {
  if (!io) return;
  io.to("admin").emit("order:item_served_changed", {
    orderId,
    itemId,
    is_served: isServed,
    session_id: sessionId ?? null,
  });
}

export function broadcastOrderDeleted(id: number, sessionId?: number) {
  if (!io) return;
  io.to("admin").emit("order:deleted", { id });
  io.to(`order:${id}`).emit("order:deleted", { id });
  if (sessionId) {
    io.to(`session:${sessionId}`).emit("order:deleted", { id });
  }
}

export function broadcastPrintJobUpdated(job: any) {
  if (!io) return;
  io.to("admin").emit("print:job_updated", job);
}

