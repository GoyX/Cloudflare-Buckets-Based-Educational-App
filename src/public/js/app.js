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
  // Thumbnails live on the server's disk, so after a redeploy some can be
  // missing (404). The placeholder icon sits behind every <img data-cover>.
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
