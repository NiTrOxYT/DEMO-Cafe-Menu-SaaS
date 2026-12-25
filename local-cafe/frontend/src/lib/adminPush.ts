export type AdminPushPermissionState = "granted" | "denied" | "default" | "unsupported";

let syncInFlight: Promise<AdminPushPermissionState> | null = null;
let swMessageBound = false;

function isAdminAuthenticatedPath(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname;
  return path.startsWith("/admin") && !path.startsWith("/admin/login");
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getAdminNotificationPermission(): AdminPushPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

async function registerAndSubscribeAdminPush(): Promise<void> {
  if (!isAdminAuthenticatedPath()) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register("/sw-admin.js", {
      scope: "/admin",
    });

    const keyRes = await fetch("/api/push/vapid-public-key", { credentials: "include" });
    if (!keyRes.ok) return;
    const { publicKey } = (await keyRes.json()) as { publicKey?: string };
    if (!publicKey) return;

    await navigator.serviceWorker.ready;
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey as BufferSource,
      });
    }

    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;

    await fetch("/api/push/subscribe", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      }),
    });
  } catch (err) {
    console.warn("[AdminPush] Push subscription setup skipped:", (err as Error)?.message || err);
  }
}

/**
 * Requests browser Notification access ONLY when an authenticated admin opens an /admin page,
 * and subscribes the device to background Web Push so locked/screen-off devices still receive alerts.
 */
export async function requestAndSubscribeAdminPush(fromUserGesture = false): Promise<AdminPushPermissionState> {
  if (!isAdminAuthenticatedPath()) return getAdminNotificationPermission();
  const current = getAdminNotificationPermission();
  if (current === "unsupported" || current === "denied") return current;

  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      let permission: NotificationPermission = Notification.permission;
      if (permission === "default") {
        try {
          permission = await Notification.requestPermission();
        } catch {
          permission = Notification.permission;
        }
      }
      if (permission === "granted") {
        await registerAndSubscribeAdminPush();
      }
      return permission;
    } finally {
      syncInFlight = null;
      if (fromUserGesture) {
        // No-op: allows UI callers to read updated Notification.permission immediately
      }
    }
  })();

  return syncInFlight;
}

/**
 * Ensures incoming guest orders also display an OS-level notification when the tab is hidden
 * before the OS suspends the page (deduplicated with Web Push using the same notification tag).
 */
export async function showHiddenAdminOrderNotification(order: {
  id?: number;
  daily_order_number?: number | null;
  table_number?: string | null;
  table_id?: number | null;
  total?: number | string | null;
}): Promise<void> {
  if (!isAdminAuthenticatedPath() || typeof document === "undefined" || !document.hidden) return;
  if (getAdminNotificationPermission() !== "granted") return;

  const rawTable = String(order?.table_number || order?.table_id || "1").trim();
  const tableLabel = /^\d+$/.test(rawTable) ? `Table ${rawTable}` : rawTable || "Table 1";
  const displayNum = order?.daily_order_number || order?.id || "";
  const total = Math.round(Number(order?.total) || 0);
  const tag = `cafe-order-${order?.id || "live"}`;
  const title = `New Order • ${tableLabel}`;
  const options: NotificationOptions = {
    body: `Order #${displayNum} · ₹${total} — Tap to accept`,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag,
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/admin");
      if (reg) {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch {
    // Non-fatal fallback failure
  }
}

export function bindAdminPushMessageListener(onPushOrder: (orderId?: number) => void): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || swMessageBound) {
    return () => {};
  }
  swMessageBound = true;
  const handler = (event: MessageEvent) => {
    if (event.data?.type === "CAFE_NEW_ORDER_PUSH") {
      onPushOrder(event.data?.orderId);
    }
  };
  navigator.serviceWorker.addEventListener("message", handler);
  return () => {
    swMessageBound = false;
    navigator.serviceWorker.removeEventListener("message", handler);
  };
}
