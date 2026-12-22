/*
 * Service worker: push notifications ONLY.
 * It deliberately has no "fetch" handler, so it never sees, caches or serves a request;
 * private pages and documents cannot end up in a cache.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // An earlier test build of the site did cache things: clear whatever it left.
      for (const key of await caches.keys()) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

const openWindows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const tag = typeof data.tag === "string" ? data.tag : undefined;
  event.waitUntil(
    (async () => {
      const title = typeof data.title === "string" ? data.title : "OHS Academy";
      const body = typeof data.body === "string" ? data.body : "";
      // A push must always show something, or Safari and Chrome withdraw the permission.
      let failure;
      try {
        await self.registration.showNotification(title, {
          body,
          icon: "/icons/192.png",
          badge: "/icons/badge-96.png",
          lang: "ar",
          dir: "rtl",
          tag,
          renotify: !!tag, // a newer message of the same group alerts again
          data: { url: data.url },
        });
      } catch (error) {
        // A device that refuses one of the extras still gets the message.
        try {
          await self.registration.showNotification(title, { body, data: { url: data.url } });
        } catch {
          failure = String((error && error.message) || error).slice(0, 200);
        }
      }
      // Open pages update their badge; the one testing learns that the message got here.
      for (const client of await openWindows()) client.postMessage({ type: "notifications-changed", tag, failure });
      if (Number.isInteger(data.unread) && self.navigator.setAppBadge) await self.navigator.setAppBadge(data.unread).catch(() => {});
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever open pages of this site.
  let url = new URL("/notifications", self.location.origin).href;
  try {
    const wanted = new URL(event.notification.data.url, self.location.origin);
    if (wanted.origin === self.location.origin) url = wanted.href;
  } catch {
    /* keep the notification center */
  }
  event.waitUntil(
    (async () => {
      // Reuse a window already on the list. Never navigate any other one: it may be
      // playing a lecture or uploading files.
      const idle = (await openWindows()).find((c) => new URL(c.url).pathname === "/notifications");
      if (idle && idle.navigate) {
        try {
          await idle.focus();
          await idle.navigate(url);
          return;
        } catch {
          /* not controlled by this worker: open a new one instead */
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
