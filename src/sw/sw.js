/* Service worker. Served from /sw.js (root scope); __BUILD_ID__ is replaced by the server
 * so every deploy that changes static assets gets fresh caches.
 *
 * Deliberately conservative (the previous worker was cache-first for EVERYTHING,
 * including authenticated pages and the AES video key, and was never registered):
 *   - HTML navigations: network-first, falling back to the precached /offline page.
 *     Authenticated HTML is never written to Cache Storage.
 *   - Static assets (same-origin GET): stale-while-revalidate.
 *   - Never intercepted: non-GET, cross-origin, Range requests, /stream/*, /admin/*,
 *     /api/*, auth flows, and anything with `Cache-Control: no-store`.
 */
const BUILD_ID = "__BUILD_ID__";
const STATIC_CACHE = `ohs-static-${BUILD_ID}`;
const PAGE_CACHE = `ohs-pages-${BUILD_ID}`;
const MAX_STATIC_ENTRIES = 120;

const NEVER_INTERCEPT = /^\/(stream|admin|api|login|logout|signup|verify|forgot-password|reset-password|profile|payment|watch|dashboard|manage|csp-report)(\/|$)/;
const STATIC_PATH = /^\/(styles|css|js|icons|images|avatars|uploads)\//;

self.addEventListener("install", (event) => {
  event.waitUntil(
    // Only the public, user-independent offline page is precached. Static assets are
    // cached at runtime under their versioned (?v=hash) URLs.
    caches.open(PAGE_CACHE).then((cache) => cache.addAll(["/offline"])).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("ohs-") && ![STATIC_CACHE, PAGE_CACHE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const trim = async (cacheName, max) => {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
};

const staleWhileRevalidate = async (request) => {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    const cacheable = response.ok && response.type === "basic" && !/no-store/i.test(response.headers.get("Cache-Control") || "");
    if (cacheable) cache.put(request, response.clone()).then(() => trim(STATIC_CACHE, MAX_STATIC_ENTRIES));
    return response;
  });
  return cached || network;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || NEVER_INTERCEPT.test(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/offline")) || Response.error()));
    return;
  }
  if (STATIC_PATH.test(url.pathname)) event.respondWith(staleWhileRevalidate(request));
});
