import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanupIdleEmptySessions,
  EMPTY_SESSION_IDLE_MS,
  getSessionAutoCloseAt,
  getSessionOpenClientCount,
  markSessionClientAbsent,
  markSessionClientPresent,
  resetSessionPresenceTracking,
} from "../socket.js";

function createFakeClient(opts: { status?: string; orderCount?: number; tableNumber?: string }) {
  const queries: string[] = [];
  let updatedToClosed = false;
  return {
    queries,
    get updatedToClosed() {
      return updatedToClosed;
    },
    async query(sql: string) {
      queries.push(sql);
      if (sql.includes("FROM table_sessions") && sql.includes("FOR UPDATE")) {
        return {
          rows: opts.status === "active" ? [{ id: 1, table_number: opts.tableNumber || "1" }] : [],
        };
      }
      if (sql.includes("FROM orders")) {
        return { rows: (opts.orderCount || 0) > 0 ? [{ "?column?": 1 }] : [] };
      }
      if (sql.includes("UPDATE table_sessions")) {
        updatedToClosed = true;
      }
      return { rows: [] };
    },
    release() {},
  };
}

test("empty session stays open while at least one mobile client is present", async () => {
  resetSessionPresenceTracking();
  const base = 1_700_000_000_000;
  markSessionClientPresent(10, "sock-a");
  assert.equal(getSessionOpenClientCount(10), 1);

  let broadcasted = false;
  const closed = await cleanupIdleEmptySessions({
    now: base + 10 * 60 * 1000,
    bootTime: base,
    queryFn: (async () => ({
      rows: [{ id: 10, table_number: "1", created_at: new Date(base).toISOString() }],
    })) as any,
    connectFn: async () => createFakeClient({ status: "active", orderCount: 0 }),
    broadcastFn: () => {
      broadcasted = true;
    },
  });

  assert.deepEqual(closed, []);
  assert.equal(broadcasted, false);
});

test("empty session closes within 5m after the last mobile browser closes", async () => {
  resetSessionPresenceTracking();
  const t0 = 1_700_000_000_000;
  markSessionClientPresent(20, "sock-a");
  markSessionClientPresent(20, "sock-b");
  markSessionClientAbsent(20, "sock-a", t0 + 10_000);
  // One mobile is still open
  assert.equal(getSessionOpenClientCount(20), 1);

  const client = createFakeClient({ status: "active", orderCount: 0, tableNumber: "3" });
  const queryEmpty = (async () => ({
    rows: [{ id: 20, table_number: "3", created_at: new Date(t0).toISOString() }],
  })) as any;

  assert.deepEqual(
    await cleanupIdleEmptySessions({
      now: t0 + 10 * 60 * 1000,
      bootTime: t0,
      queryFn: queryEmpty,
      connectFn: async () => client,
      broadcastFn: () => {},
    }),
    [],
  );

  // Last mobile closes -> timer starts now
  const disconnectAt = t0 + 11 * 60 * 1000;
  markSessionClientAbsent(20, "sock-b", disconnectAt);
  assert.equal(getSessionOpenClientCount(20), 0);

  // Just before idle threshold -> still open
  assert.deepEqual(
    await cleanupIdleEmptySessions({
      now: disconnectAt + EMPTY_SESSION_IDLE_MS - 1_000,
      bootTime: t0,
      queryFn: queryEmpty,
      connectFn: async () => client,
      broadcastFn: () => {},
    }),
    [],
  );

  // At/after threshold -> closes cleanly and broadcasts
  const broadcasts: Array<{ sessionId: number; tableNumber: string }> = [];
  const closed = await cleanupIdleEmptySessions({
    now: disconnectAt + EMPTY_SESSION_IDLE_MS,
    bootTime: t0,
    queryFn: queryEmpty,
    connectFn: async () => client,
    broadcastFn: (sessionId, tableNumber) => broadcasts.push({ sessionId, tableNumber }),
  });

  assert.deepEqual(closed, [20]);
  assert.equal(client.updatedToClosed, true);
  assert.deepEqual(broadcasts, [{ sessionId: 20, tableNumber: "3" }]);
});

test("session is never closed if an order appears before transactional lock", async () => {
  resetSessionPresenceTracking();
  const t0 = 1_700_000_000_000;
  markSessionClientPresent(30, "sock-c");
  markSessionClientAbsent(30, "sock-c", t0);

  const client = createFakeClient({ status: "active", orderCount: 1, tableNumber: "5" });
  let broadcasted = false;

  const closed = await cleanupIdleEmptySessions({
    now: t0 + EMPTY_SESSION_IDLE_MS + 60_000,
    bootTime: t0,
    queryFn: (async () => ({
      rows: [{ id: 30, table_number: "5", created_at: new Date(t0).toISOString() }],
    })) as any,
    connectFn: async () => client,
    broadcastFn: () => {
      broadcasted = true;
    },
  });

  assert.deepEqual(closed, []);
  assert.equal(client.updatedToClosed, false);
  assert.equal(broadcasted, false);
});

test("getSessionAutoCloseAt returns 5m deadline when empty & closed, null when active or ordered", () => {
  resetSessionPresenceTracking();
  const t0 = 1_700_000_000_000;
  markSessionClientPresent(40, "sock-d");
  assert.equal(getSessionAutoCloseAt(40, new Date(t0), false, t0 + 10_000, t0), null);

  markSessionClientAbsent(40, "sock-d", t0 + 20_000);
  assert.equal(
    getSessionAutoCloseAt(40, new Date(t0), false, t0 + 25_000, t0),
    new Date(t0 + 20_000 + EMPTY_SESSION_IDLE_MS).toISOString(),
  );
  assert.equal(getSessionAutoCloseAt(40, new Date(t0), true, t0 + 25_000, t0), null);
});
