/* Shared UI behaviour. Loaded with `defer` on every page; no inline scripts exist anywhere
 * so the CSP can be script-src 'self'. */
(() => {
  "use strict";

  // ---- service worker (offline page + static-asset caching) -------------------------
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    });
  }

  // ---- page-change loader ------------------------------------------------------------
  const loader = document.getElementById("page-loader");
  if (loader) {
    const hide = () => loader.classList.add("loader-hidden");
    window.addEventListener("load", hide);
    window.addEventListener("pageshow", (e) => e.persisted && hide());
    document.addEventListener("click", (e) => {
      const link = e.target.closest && e.target.closest("a");
      if (link && link.href && link.target !== "_blank" && !e.defaultPrevented && link.origin === location.origin && !link.hash) {
        loader.classList.remove("loader-hidden");
      }
    });
  }

  // ---- <form data-confirm="..."> (replaces inline onsubmit="return confirm(...)") ----
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form instanceof HTMLFormElement && form.dataset.confirm && !window.confirm(form.dataset.confirm)) e.preventDefault();
  });

  // ---- [data-copy-target="#selector"] (replaces inline onclick="copyToClipboard()") -----
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest && e.target.closest("[data-copy-target]");
    if (!trigger) return;
    const source = document.querySelector(trigger.dataset.copyTarget);
    if (!source || !navigator.clipboard) return;
    navigator.clipboard.writeText(source.textContent.trim()).then(() => {
      const bar = document.getElementById("copied-snackbar");
      if (!bar) return;
      bar.classList.replace("opacity-0", "opacity-100");
      clearTimeout(bar._hideTimer);
      bar._hideTimer = setTimeout(() => bar.classList.replace("opacity-100", "opacity-0"), 1500);
    });
  });

  // ---- chapter accordion (replaces jQuery slideToggle) --------------------------------
  const setOpen = (title, open) => {
    const list = title.nextElementSibling;
    if (list) list.classList.toggle("open", open);
    const chevron = title.querySelector(".fi-sr-angle-small-down");
    if (chevron) chevron.classList.toggle("rotate-180", open);
    title.setAttribute("aria-expanded", String(open));
  };
  document.querySelectorAll(".chapter-title").forEach((title) => {
    title.setAttribute("role", "button");
    title.setAttribute("tabindex", "0");
    const toggle = () => setOpen(title, !title.nextElementSibling.classList.contains("open"));
    title.addEventListener("click", toggle);
    title.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle()));
  });
  document.querySelectorAll(".active-video").forEach((v) => {
    const title = v.closest(".chapters-list") && v.closest(".chapters-list").querySelector(".chapter-title");
    if (title) setOpen(title, true);
  });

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
