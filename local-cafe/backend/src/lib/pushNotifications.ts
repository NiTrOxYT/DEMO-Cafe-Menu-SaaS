import { createRequire } from "module";
import type webpushTypes from "web-push";
import { query } from "../db/index.js";

const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof webpushTypes;

let configuredPromise: Promise<string | null> | null = null;
let cachedPublicKey: string | null = null;

function formatTableHeading(order: any): string {
  const raw = String(order?.table_number || order?.table_id || "1").trim();
  if (!raw) return "Table 1";
  return /^\d+$/.test(raw) ? `Table ${raw}` : raw;
}

/**
 * Loads or generates persistent VAPID keys once per server lifecycle so Web Push
 * works across container restarts without requiring manual environment setup.
 */
async function ensureVapidConfigured(): Promise<string | null> {
  if (cachedPublicKey) return cachedPublicKey;
  if (configuredPromise) return configuredPromise;

  configuredPromise = (async () => {
    try {
      const subject = process.env.VAPID_SUBJECT || "mailto:admin@theaveniq.site";
      let publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || "";
      let privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";

      if (!publicKey || !privateKey) {
        const existing = await query(
          `SELECT public_key, private_key FROM push_vapid_keys WHERE id = 1 LIMIT 1`,
        );
        if (existing.rows.length > 0) {
          publicKey = existing.rows[0].public_key;
          privateKey = existing.rows[0].private_key;
        } else {
          const generated = webpush.generateVAPIDKeys();
          await query(
            `INSERT INTO push_vapid_keys (id, public_key, private_key)
             VALUES (1, $1, $2)
             ON CONFLICT (id) DO NOTHING`,
            [generated.publicKey, generated.privateKey],
          );
          const reread = await query(
            `SELECT public_key, private_key FROM push_vapid_keys WHERE id = 1 LIMIT 1`,
          );
          publicKey = reread.rows[0]?.public_key || generated.publicKey;
          privateKey = reread.rows[0]?.private_key || generated.privateKey;
        }
      }

      webpush.setVapidDetails(subject, publicKey, privateKey);
      cachedPublicKey = publicKey;
      return publicKey;
    } catch (err: any) {
      configuredPromise = null;
      console.error("[WebPush] Failed to configure VAPID keys:", err?.message || err);
      return null;
    }
  })();

  return configuredPromise;
}

export async function getVapidPublicKey(): Promise<string | null> {
  return ensureVapidConfigured();
}

export async function savePushSubscription(params: {
  adminUserId?: number | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO push_subscriptions (admin_user_id, endpoint, p256dh, auth, user_agent, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (endpoint) DO UPDATE
       SET admin_user_id = EXCLUDED.admin_user_id,
           p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth,
           user_agent = EXCLUDED.user_agent,
           updated_at = NOW()`,
    [params.adminUserId ?? null, params.endpoint, params.p256dh, params.auth, params.userAgent ?? null],
  );
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
}

/**
 * Dispatches high-priority Web Push alerts to all subscribed admin devices when a guest
 * submits or adds items to a table/pickup order so locked/screen-off devices still notify.
 */
export async function sendNewOrderPushNotification(
  order: any,
  kind: "new" | "updated" = "new",
): Promise<void> {
  try {
    const publicKey = await ensureVapidConfigured();
    if (!publicKey) return;

    const subRes = await query(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions ORDER BY updated_at DESC LIMIT 200`,
    );
    if (subRes.rows.length === 0) return;

    const tableLabel = formatTableHeading(order);
    const displayNum = order?.daily_order_number || order?.id;
    const itemCount = Array.isArray(order?.order_items)
      ? order.order_items.reduce((sum: number, item: any) => sum + (Number(item?.quantity) || 1), 0)
      : 0;
    const total = Math.round(Number(order?.total) || 0);

    const payload = JSON.stringify({
      title: kind === "new" ? `New Order • ${tableLabel}` : `Order Updated • ${tableLabel}`,
      body: `Order #${displayNum}${itemCount > 0 ? ` · ${itemCount} item${itemCount === 1 ? "" : "s"}` : ""} · ₹${total} — Tap to accept`,
      orderId: order?.id,
      tag: `cafe-order-${order?.id || "live"}`,
      url: "/admin/orders",
    });

    await Promise.allSettled(
      subRes.rows.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            {
              TTL: 180,
              urgency: "high",
            },
          );
        } catch (err: any) {
          const status = Number(err?.statusCode);
          if (status === 404 || status === 410) {
            await query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]).catch(() => {});
          }
        }
      }),
    );
  } catch (err: any) {
    console.error("[WebPush] Broadcast failed:", err?.message || err);
  }
}
