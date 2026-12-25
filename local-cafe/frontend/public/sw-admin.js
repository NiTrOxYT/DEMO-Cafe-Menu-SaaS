// Service Worker scoped exclusively to /admin routes for lock-screen / background order alerts.
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "New guest order waiting" };
  }

  const title = data.title || "New Table Order!";
  const body = data.body || "A guest placed a new order. Tap to review and accept.";
  const tag = data.tag || `cafe-order-${data.orderId || Date.now()}`;
  const url = data.url || "/admin/orders";

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag,
        renotify: true,
        requireInteraction: true,
        vibrate: [250, 100, 250, 100, 350],
        data: { url, orderId: data.orderId },
      });

      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of clients) {
        client.postMessage({
          type: "CAFE_NEW_ORDER_PUSH",
          orderId: data.orderId,
        });
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = event.notification?.data?.url || "/admin/orders";

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of clients) {
        try {
          const clientUrl = new URL(client.url);
          if (clientUrl.pathname.startsWith("/admin")) {
            await client.focus();
            if ("navigate" in client && clientUrl.pathname !== targetPath) {
              await client.navigate(targetPath).catch(() => {});
            }
            return;
          }
        } catch {
          // ignore malformed client URL
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetPath);
      }
    })(),
  );
});
