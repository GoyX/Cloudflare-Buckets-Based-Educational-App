/* Core Web Vitals (real-user monitoring). LCP, CLS (session windows), INP (worst / p98
 * interaction), FCP and TTFB are sent once, when the page is hidden, via sendBeacon to
 * /api/vitals (validated + rate limited server-side). Pages whose URL carries a secret
 * are never reported. */
(() => {
  "use strict";
  // ---- Core Web Vitals (real-user monitoring) ------------------------------------------
  // LCP, CLS (session windows), INP (worst/p98 interaction), FCP, TTFB are reported once,
  // when the page is hidden, via sendBeacon to /api/vitals (validated + rate limited there).
  // Never report from pages whose URL carries a secret (the server also redacts, defence in depth).
  if (!("PerformanceObserver" in window) || /^\/(reset-password|verify)\//.test(location.pathname)) return;
  const metrics = {};
  const observe = (type, cb, opts = {}) => {
    try {
      new PerformanceObserver((list) => cb(list.getEntries())).observe({ type, buffered: true, ...opts });
    } catch { /* entry type unsupported in this browser */ }
  };

  observe("largest-contentful-paint", (entries) => { metrics.LCP = entries[entries.length - 1].startTime; });
  observe("paint", (entries) => entries.forEach((e) => e.name === "first-contentful-paint" && (metrics.FCP = e.startTime)));

  let windowValue = 0, windowStart = 0, windowLast = 0, worstWindow = 0;
  observe("layout-shift", (entries) => entries.forEach((e) => {
    if (e.hadRecentInput) return;
    if (windowValue && e.startTime - windowLast < 1000 && e.startTime - windowStart < 5000) {
      windowValue += e.value;
    } else {
      windowValue = e.value;
      windowStart = e.startTime;
    }
    windowLast = e.startTime;
    worstWindow = Math.max(worstWindow, windowValue);
    metrics.CLS = worstWindow;
  }));

  const interactions = new Map();
  observe("event", (entries) => entries.forEach((e) => {
    if (e.interactionId) interactions.set(e.interactionId, Math.max(interactions.get(e.interactionId) || 0, e.duration));
  }), { durationThreshold: 40 });

  const nav = performance.getEntriesByType("navigation")[0];
  if (nav && nav.responseStart > 0) metrics.TTFB = nav.responseStart;

  let sent = false;
  const flush = () => {
    if (sent || document.visibilityState !== "hidden") return;
    sent = true;
    if (interactions.size) {
      const sorted = [...interactions.values()].sort((a, b) => b - a);
      metrics.INP = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))];
    }
    for (const [name, value] of Object.entries(metrics)) {
      const body = JSON.stringify({ name, value, path: location.pathname });
      if (!(navigator.sendBeacon && navigator.sendBeacon("/api/vitals", new Blob([body], { type: "application/json" })))) {
        fetch("/api/vitals", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
      }
    }
  };
  document.addEventListener("visibilitychange", flush);
  window.addEventListener("pagehide", () => { sent = false; flush(); });
})();
