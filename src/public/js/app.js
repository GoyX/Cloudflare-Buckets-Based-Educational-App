/*
 * Shared client behaviour. Every feature is defensive: if anything it needs
 * is missing (element, storage, API) it quietly does nothing, so a failure
 * here can never break a page.
 */
(function () {
  "use strict";

  /* ---------- storage helpers (private mode / blocked storage safe) ---------- */
  var store = {
    get: function (key) {
      try {
        var raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    },
    set: function (key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
  };
  window.OHS = window.OHS || {};
  window.OHS.store = store;

  /* ---------- diagnostic log (attached to support requests) ---------- */
  // Keeps the last events of this browser tab (console errors and warnings,
  // failed requests, player errors, pages opened) in sessionStorage, so the
  // support page can send them to the admins. Only URL paths are kept (never
  // query strings), and never form values, passwords or cookies.
  var LOG_KEY = "ohs:v1:log";
  var LOG_MAX = 60;
  var logBuf = [];
  try {
    logBuf = JSON.parse(window.sessionStorage.getItem(LOG_KEY) || "[]");
    if (!Array.isArray(logBuf)) logBuf = [];
  } catch (e) {
    logBuf = [];
  }
  var pathOf = function (u) {
    try {
      var a = new URL(u, window.location.href);
      return (a.origin === window.location.origin ? "" : a.origin) + a.pathname;
    } catch (e) {
      return String(u || "").split("?")[0].slice(0, 200);
    }
  };
  var textOf = function (v) {
    if (v instanceof Error) return v.name + ": " + v.message;
    if (typeof v === "string") return v;
    try {
      return JSON.stringify(v);
    } catch (e) {
      return String(v);
    }
  };
  var lastSig = "";
  var lastBase = "";
  var lastCount = 1;
  var logEvent = function (level, msg) {
    try {
      msg = String(msg)
        .replace(/\s+/g, " ")
        .replace(/(password|token|secret|authorization|cookie)\s*[=:]\s*\S+/gi, "$1=[hidden]")
        .slice(0, 280);
      var sig = level + "|" + window.location.pathname + "|" + msg;
      var prev = logBuf[logBuf.length - 1];
      if (sig === lastSig && prev) {
        lastCount += 1; // the same message again: count it instead of repeating it
        prev.m = lastBase + " (x" + lastCount + ")";
      } else {
        lastSig = sig;
        lastBase = msg;
        lastCount = 1;
        logBuf.push({ t: new Date().toISOString(), l: level, p: window.location.pathname, m: msg });
      }
      if (logBuf.length > LOG_MAX) logBuf.splice(0, logBuf.length - LOG_MAX);
      window.sessionStorage.setItem(LOG_KEY, JSON.stringify(logBuf));
    } catch (e) {
      /* logging must never break a page */
    }
  };
  window.OHS.log = logEvent;
  window.OHS.getLog = function () {
    return logBuf.slice();
  };
  window.OHS.pathOf = pathOf;

  ["error", "warn"].forEach(function (level) {
    var original = window.console && window.console[level];
    if (!original) return;
    window.console[level] = function () {
      try {
        logEvent(level, Array.prototype.map.call(arguments, textOf).join(" "));
      } catch (e) {
        /* ignore */
      }
      return original.apply(window.console, arguments);
    };
  });
  window.addEventListener(
    "error",
    function (e) {
      var t = e.target;
      if (t && t !== window && t.tagName) {
        logEvent("error", "failed to load <" + t.tagName.toLowerCase() + "> " + pathOf(t.currentSrc || t.src || t.href || ""));
      } else {
        logEvent("error", (e.message || "script error") + " @" + pathOf(e.filename || "") + ":" + (e.lineno || 0));
      }
    },
    true,
  );
  window.addEventListener("unhandledrejection", function (e) {
    logEvent("error", "unhandled promise rejection: " + textOf(e.reason));
  });
  window.addEventListener("offline", function () {
    logEvent("network", "browser went offline");
  });
  window.addEventListener("online", function () {
    logEvent("network", "browser is back online");
  });
  if (window.fetch) {
    var originalFetch = window.fetch;
    window.fetch = function (input) {
      var url = pathOf(typeof input === "string" ? input : (input && input.url) || "");
      return originalFetch.apply(this, arguments).then(
        function (res) {
          if (!res.ok) logEvent("network", "fetch " + url + " -> " + res.status);
          return res;
        },
        function (err) {
          logEvent("network", "fetch " + url + " failed: " + textOf(err));
          throw err;
        },
      );
    };
  }
  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var xhrProto = window.XMLHttpRequest.prototype;
    var xhrOpen = xhrProto.open;
    var xhrSend = xhrProto.send;
    xhrProto.open = function (method, url) {
      this.__ohs = { m: method, u: pathOf(url) };
      return xhrOpen.apply(this, arguments);
    };
    xhrProto.send = function () {
      var x = this;
      x.addEventListener("load", function () {
        if (x.__ohs && x.status >= 400) logEvent("network", x.__ohs.m + " " + x.__ohs.u + " -> " + x.status);
      });
      x.addEventListener("error", function () {
        if (x.__ohs) logEvent("network", x.__ohs.m + " " + x.__ohs.u + " -> network error");
      });
      x.addEventListener("timeout", function () {
        if (x.__ohs) logEvent("network", x.__ohs.m + " " + x.__ohs.u + " -> timeout");
      });
      return xhrSend.apply(this, arguments);
    };
  }
  logEvent("info", "opened " + window.location.pathname);

  /* ---------- page loader ---------- */
  var loader = document.getElementById("page-loader");
  if (loader) {
    var hideLoader = function () {
      loader.classList.add("loader-hidden");
    };
    window.addEventListener("load", hideLoader);
    window.addEventListener("pageshow", function (e) {
      if (e.persisted) hideLoader();
    });
    document.addEventListener("click", function (e) {
      // Ctrl/Cmd/middle-click open a new tab: this page stays put, so the
      // overlay must not appear (it used to get stuck and block the page).
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var link = e.target.closest && e.target.closest("a");
      if (!link || !link.href) return;
      if (link.target === "_blank" || link.hasAttribute("download")) return;
      if (link.origin !== window.location.origin) return;
      if (
        link.pathname === window.location.pathname &&
        link.search === window.location.search
      ) {
        return;
      }
      loader.classList.remove("loader-hidden");
      // Safety net: never leave the overlay up if navigation doesn't happen.
      setTimeout(hideLoader, 15000);
    });
  }

  /* ---------- connection status banner ---------- */
  var banner = null;
  var bannerTimer = null;
  var showBanner = function (text, kind, autoHideMs) {
    if (!document.body) return;
    if (!banner) {
      banner = document.createElement("div");
      banner.className = "net-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      document.body.appendChild(banner);
    }
    clearTimeout(bannerTimer);
    banner.textContent = text;
    banner.setAttribute("data-kind", kind);
    banner.setAttribute("data-visible", "true");
    if (autoHideMs) {
      bannerTimer = setTimeout(function () {
        banner.setAttribute("data-visible", "false");
      }, autoHideMs);
    }
  };
  window.addEventListener("offline", function () {
    showBanner("لا يوجد اتصال بالإنترنت. سيستمر العمل عند عودة الاتصال.", "offline");
  });
  window.addEventListener("online", function () {
    showBanner("عاد الاتصال بالإنترنت.", "online", 2500);
  });
  if (navigator.onLine === false) {
    document.addEventListener("DOMContentLoaded", function () {
      showBanner("لا يوجد اتصال بالإنترنت. سيستمر العمل عند عودة الاتصال.", "offline");
    });
  }

  /* ---------- prevent double submits on opted-in forms ---------- */
  // Double-clicking "login" on a slow network used to send two requests; the
  // second one replaced the first session and could leave the student logged
  // out. Forms opt in with the data-submit-once attribute.
  var releaseForm = function (form) {
    form.removeAttribute("data-submitting");
    var buttons = form.querySelectorAll('button[type="submit"]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].disabled = false;
      buttons[i].removeAttribute("aria-busy");
    }
  };
  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!form || !form.hasAttribute || !form.hasAttribute("data-submit-once")) return;
    if (form.getAttribute("data-submitting") === "1") {
      e.preventDefault();
      return;
    }
    form.setAttribute("data-submitting", "1");
    // Disable after the browser has collected the form data.
    setTimeout(function () {
      var buttons = form.querySelectorAll('button[type="submit"]');
      for (var i = 0; i < buttons.length; i++) {
        buttons[i].disabled = true;
        buttons[i].setAttribute("aria-busy", "true");
      }
    }, 0);
    // If the network never answers, let the student try again.
    setTimeout(function () {
      releaseForm(form);
    }, 20000);
  });
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    var forms = document.querySelectorAll("form[data-submitting]");
    for (var i = 0; i < forms.length; i++) releaseForm(forms[i]);
  });

  /* ---------- show / hide password ---------- */
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-toggle-password]");
    if (!btn) return;
    var input = document.querySelector(btn.getAttribute("data-toggle-password"));
    if (!input) return;
    var show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.setAttribute("aria-pressed", show ? "true" : "false");
    btn.setAttribute("aria-label", show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
    var use = btn.querySelector("use");
    if (use) use.setAttribute("href", show ? "#i-eye-off" : "#i-eye");
  });

  /* ---------- "continue watching" card on the home page ---------- */
  var cw = document.getElementById("continue-watching");
  if (cw) {
    var uk = cw.getAttribute("data-uk") || "";
    var last = store.get("ohs:v1:" + uk + ":last");
    if (last && last.url && last.title && /^\/watch\/[A-Za-z0-9]+(\/[A-Za-z0-9]+)?$/.test(last.url)) {
      var link = cw.querySelector("a");
      var title = cw.querySelector("[data-cw-title]");
      var course = cw.querySelector("[data-cw-course]");
      var ring = cw.querySelector("[data-cw-ring]");
      if (link && title) {
        link.setAttribute("href", last.url);
        title.textContent = last.title;
        if (course) course.textContent = last.courseTitle || "";
        if (ring && last.d > 0) {
          var pct = Math.max(0, Math.min(100, Math.round((last.t / last.d) * 100)));
          ring.style.setProperty("--p", String(pct));
        }
        cw.hidden = false;
      }
    }
  }
  /* ---------- course cover that fails to load: fall back to the placeholder ---------- */
  // The server answers a missing cover with the built-in one; this covers a failed
  // request. The placeholder icon sits behind every <img data-cover>.
  var hideBroken = function (img) {
    if (img && img.hasAttribute && img.hasAttribute("data-cover")) img.classList.add("is-broken");
  };
  document.addEventListener("error", function (e) { hideBroken(e.target); }, true);
  document.addEventListener("DOMContentLoaded", function () {
    var imgs = document.querySelectorAll("img[data-cover]");
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].complete && imgs[i].naturalWidth === 0) hideBroken(imgs[i]);
    }
  });

  /* ---------- confirm before destructive forms (data-confirm="message") ---------- */
  document.addEventListener("submit", function (e) {
    var form = e.target;
    var message = form && form.getAttribute && form.getAttribute("data-confirm");
    if (message && !window.confirm(message)) e.preventDefault();
  });

  /* ---------- signing out: tell every tab to drop its downloads ---------- */
  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (e.defaultPrevented || !form || form.getAttribute("action") !== "/logout") return;
    try {
      if (window.OHS.downloads) window.OHS.downloads.cancelAll();
      if (window.BroadcastChannel) new BroadcastChannel("ohs-session").postMessage("logout");
    } catch (err) {
      /* signing out must go ahead regardless */
    }
    store.set("ohs:v1:logout", Date.now()); // reaches tabs without BroadcastChannel
  });

  /* ---------- dismissible tip (install hint) ---------- */
  var tip = document.querySelector("[data-dismissible]");
  if (tip) {
    var tipKey = "ohs:v1:dismissed:" + tip.getAttribute("data-dismissible");
    var standalone =
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
    var touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (touch && !standalone && !store.get(tipKey)) tip.hidden = false;
    tip.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("[data-dismiss]")) {
        tip.hidden = true;
        store.set(tipKey, 1);
      }
    });
  }
})();
