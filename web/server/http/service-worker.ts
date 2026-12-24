/**
 * The service worker: push messages, and one page to show when there is no connection. It stores nothing else.
 * Private pages, videos, keys and files never enter a cache, because no request but the opening of a page is even looked at.
 *
 * If it ever misbehaves, set SW_PUSH_ONLY=1: browsers then replace it with one that only does push (they
 * check at a visit, at most once an hour). Never remove the file or unregister it, or students would lose their notifications.
 */
import { type Splash, splashInside, splashPattern, splashScript } from "@/splash/look";
import { SPLASH_CSS, TOKENS } from "@/ui/generated";
import { text } from "@/text";

const block = (lang: "ar" | "en") => { const t = text(lang).states; return `<section lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><h1>${t.offlineTitle}</h1><p>${t.offlineBody}</p><a href="">${t.retry}</a></section>`; };
/** With the splash screen in front, as online. The address decides whether it plays. */
export interface Own { look: Splash; logo: string; below: string | null }
const offline = ({ look, logo, below }: Own) => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>OHS Academy</title><style>${TOKENS}
*{box-sizing:border-box;margin:0}body{min-height:100dvh;display:grid;place-content:center;gap:1rem;padding:1rem;background:var(--bg);color:var(--ink);font:400 1rem/1.75 var(--f-body)}
section{display:grid;justify-items:center;gap:.75rem;width:min(27.5rem,100%);padding:1.5rem;border-radius:var(--r-lg);background:var(--surface);box-shadow:var(--shadow-1);text-align:center}
h1{font:600 1.25rem/1.4 var(--f-display)}p{color:var(--ink-2)}a{display:inline-grid;place-items:center;min-height:2.75rem;padding:0 1.25rem;border-radius:var(--r-md);background:var(--brand);color:var(--brand-ink);font-weight:600;text-decoration:none}
${SPLASH_CSS}</style></head><body><div id="splash" class="splash" aria-hidden="true">${splashInside(look, logo, below)}</div><script>${splashScript(`new RegExp(${JSON.stringify(splashPattern(look))}).test(location.pathname)`, look)}</script>${block("ar")}${block("en")}</body></html>`;

const PUSH = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) await caches.delete(key);
  if (self.registration.navigationPreload) await self.registration.navigationPreload[PRELOAD ? "enable" : "disable"]().catch(() => {});
  await self.clients.claim();
})()));
const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const text = (value, other) => (typeof value === "string" ? value : other);
  const title = text(data.title, "OHS Academy"), body = text(data.body, ""), icon = /^\\/site-icon\\/[\\w-]+\\.png$/.test(data.icon) ? data.icon : "/icons/192.png", tag = text(data.tag), lang = data.lang === "en" ? "en" : "ar";
  event.waitUntil((async () => {
    // Every push must show something, or the browser withdraws the permission.
    try {
      await self.registration.showNotification(title, { body, icon, badge: "/icons/badge-96.png", lang, dir: lang === "en" ? "ltr" : "rtl", tag, renotify: !!tag, data: { url: data.url } });
    } catch {
      await self.registration.showNotification(title, { body, data: { url: data.url } });
    }
    if (Number.isInteger(data.unread) && self.navigator.setAppBadge) await self.navigator.setAppBadge(data.unread).catch(() => {});
    for (const client of await windows()) client.postMessage({ type: "notifications-changed" });
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = new URL("/notifications", self.location.origin).href;
  try { const wanted = new URL(event.notification.data.url, self.location.origin); if (wanted.origin === self.location.origin) url = wanted.href; } catch {}
  event.waitUntil((async () => {
    // Only a window that already shows the list is reused: another one may be playing a lecture.
    const idle = (await windows()).find((c) => new URL(c.url).pathname === "/notifications");
    if (idle && idle.navigate) { try { await idle.focus(); await idle.navigate(url); return; } catch {} }
    await self.clients.openWindow(url);
  })());
});`;
const openPage = (own: Own) => `
const OFFLINE = ${JSON.stringify(offline(own))};
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
  event.respondWith((async () => {
    try { return (await event.preloadResponse) || (await fetch(event.request)); }
    catch { return new Response(OFFLINE, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }); }
  })());
});`;
export const pushOnly = () => process.env.SW_PUSH_ONLY === "1";
export const serviceWorker = (own: Own | null) => `const PRELOAD = ${!!own};${PUSH}${own ? openPage(own) : ""}\n`;
