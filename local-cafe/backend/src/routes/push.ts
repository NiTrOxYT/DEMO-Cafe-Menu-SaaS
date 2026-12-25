import { Router, Request, Response } from "express";
import { requireAdmin } from "../lib/auth.js";
import {
  deletePushSubscription,
  getVapidPublicKey,
  savePushSubscription,
} from "../lib/pushNotifications.js";

const router = Router();

router.get("/push/vapid-public-key", requireAdmin, async (_req: Request, res: Response) => {
  const publicKey = await getVapidPublicKey();
  if (!publicKey) {
    res.status(503).json({ error: "Web push service unavailable" });
    return;
  }
  res.json({ publicKey });
});

router.post("/push/subscribe", requireAdmin, async (req: Request, res: Response) => {
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
  const p256dh = typeof req.body?.keys?.p256dh === "string" ? req.body.keys.p256dh.trim() : "";
  const auth = typeof req.body?.keys?.auth === "string" ? req.body.keys.auth.trim() : "";

  if (!endpoint || !p256dh || !auth) {
    res.status(400).json({ error: "Invalid push subscription payload." });
    return;
  }

  await savePushSubscription({
    adminUserId: (req as any).admin?.id ?? null,
    endpoint,
    p256dh,
    auth,
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 300) : null,
  });

  res.status(201).json({ subscribed: true });
});

router.post("/push/unsubscribe", requireAdmin, async (req: Request, res: Response) => {
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
  if (endpoint) {
    await deletePushSubscription(endpoint);
  }
  res.json({ unsubscribed: true });
});

export default router;
