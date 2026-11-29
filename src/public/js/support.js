/*
 * Support page: the "issue" list follows the chosen page, and the report is
 * sent together with a technical log (what the browser recorded, device and
 * connection details) so admins can see what happened without asking.
 */
(function () {
  "use strict";

  var form = document.getElementById("support-form");
  if (!form) return;

  /* ---------- dependent drop-downs ---------- */
  var catalog = [];
  try {
    catalog = JSON.parse(document.getElementById("support-catalog").textContent || "[]");
  } catch (e) {
    catalog = [];
  }
  var pageSel = form.elements.page;
  var issueSel = form.elements.issue;

  var fillIssues = function (pageKey, selected) {
    var page = null;
    for (var i = 0; i < catalog.length; i++) if (catalog[i].key === pageKey) page = catalog[i];
    issueSel.innerHTML = "";
    var first = document.createElement("option");
    first.value = "";
    first.textContent = page ? "اختر المشكلة" : "اختر الصفحة أولاً";
    issueSel.appendChild(first);
    issueSel.disabled = !page;
    if (!page) return;
    page.issues.forEach(function (issue) {
      var opt = document.createElement("option");
      opt.value = issue.key;
      opt.textContent = issue.label;
      if (issue.key === selected) opt.selected = true;
      issueSel.appendChild(opt);
    });
  };
  pageSel.addEventListener("change", function () {
    fillIssues(pageSel.value, "");
  });
  fillIssues(pageSel.value, issueSel.getAttribute("data-selected") || "");

  /* ---------- character counter ---------- */
  var msg = form.elements.message;
  var counter = document.getElementById("msg-count");
  if (msg && counter) {
    var count = function () {
      counter.textContent = msg.value.length + " / " + (msg.getAttribute("maxlength") || 1500);
    };
    msg.addEventListener("input", count);
    count();
  }

  /* ---------- technical details, collected when the form is sent ---------- */
  var collect = function () {
    var nav = window.navigator || {};
    var conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
    var mm = function (q) {
      return !!(window.matchMedia && window.matchMedia(q).matches);
    };
    var context = {
      url: window.location.pathname,
      ref: document.referrer ? (window.OHS && window.OHS.pathOf ? window.OHS.pathOf(document.referrer) : "") : "",
      lang: nav.language || "",
      tz: (window.Intl && Intl.DateTimeFormat().resolvedOptions().timeZone) || "",
      screen: (window.screen ? window.screen.width + "x" + window.screen.height : ""),
      viewport: window.innerWidth + "x" + window.innerHeight,
      dpr: window.devicePixelRatio || 1,
      online: nav.onLine !== false,
      conn: conn.effectiveType || "",
      downlink: typeof conn.downlink === "number" ? conn.downlink : undefined,
      rtt: typeof conn.rtt === "number" ? conn.rtt : undefined,
      saveData: !!conn.saveData,
      standalone: mm("(display-mode: standalone)") || nav.standalone === true,
      dark: mm("(prefers-color-scheme: dark)"),
      visible: document.visibilityState || "",
      pageAgeSec: Math.round((window.performance && performance.now ? performance.now() : 0) / 1000),
    };
    var uk = form.getAttribute("data-uk");
    if (uk && window.OHS && window.OHS.store) {
      var last = window.OHS.store.get("ohs:v1:" + uk + ":last");
      if (last && last.url) context.lastWatch = { url: last.url, title: last.title || "", t: last.t || 0, d: last.d || 0 };
    }
    var log = window.OHS && window.OHS.getLog ? window.OHS.getLog() : [];
    // Keep the payload small: drop the oldest entries first.
    var payload = JSON.stringify({ context: context, log: log });
    while (payload.length > 40000 && log.length > 5) {
      log.shift();
      payload = JSON.stringify({ context: context, log: log });
    }
    return payload;
  };

  form.addEventListener("submit", function () {
    var field = form.elements.diag;
    if (field) {
      try {
        field.value = collect();
      } catch (e) {
        field.value = "";
      }
    }
  });
})();
