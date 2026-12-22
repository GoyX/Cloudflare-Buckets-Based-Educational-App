/*
 * Signed-in pages only: the unread badge on the bell (and on the installed app's icon),
 * and turning push notifications on or off for this device.
 */
(function () {
  "use strict";
  var meta = function (name) {
    var el = document.querySelector('meta[name="' + name + '"]');
    return el ? el.getAttribute("content") : "";
  };
  var serverKey = meta("push-key");
  if (!serverKey) return;
  var session = meta("push-session");
  var store = (window.OHS && window.OHS.store) || { get: function () { return null; }, set: function () {} };
  var SYNCED = "ohs:v1:push:session"; // the sign-in the server last heard about
  var WANTED = "ohs:v1:push:on";
  var DISMISSED = "ohs:v1:push:dismissed";

  /* ---------- badge ---------- */
  var bell = document.querySelector("[data-notif-bell]");
  var badge = document.querySelector("[data-notif-badge]");
  var paint = function (count) {
    if (badge) {
      badge.hidden = !count;
      badge.textContent = count > 99 ? "99+" : String(count || "");
    }
    if (bell) bell.setAttribute("aria-label", count ? "الإشعارات، " + count + " غير مقروءة" : "الإشعارات");
    if (navigator.setAppBadge) (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(function () {});
  };
  var refresh = function () {
    if (document.visibilityState === "hidden") return;
    fetch("/notifications/unread-count", { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { if (data) paint(data.count); })
      .catch(function () {});
  };
  refresh();
  setInterval(refresh, 60 * 1000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pageshow", function (e) { if (e.persisted) refresh(); });

  /* ---------- "5 minutes ago" ---------- */
  if (window.Intl && Intl.RelativeTimeFormat) {
    var rtf = new Intl.RelativeTimeFormat("ar-u-nu-latn", { numeric: "auto" });
    Array.prototype.forEach.call(document.querySelectorAll("time[data-ago]"), function (el) {
      var seconds = Math.min(0, (Date.parse(el.getAttribute("datetime")) - Date.now()) / 1000);
      var steps = [["day", 86400], ["hour", 3600], ["minute", 60]];
      for (var i = 0; i < steps.length; i++) {
        if (-seconds >= steps[i][1]) {
          if (steps[i][0] === "day" && -seconds > 30 * 86400) return; // older: keep the date
          el.textContent = rtf.format(Math.round(seconds / steps[i][1]), steps[i][0]);
          return;
        }
      }
      el.textContent = "الآن";
    });
  }

  /* ---------- push for this device ---------- */
  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var installed = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  var panel = document.querySelector("[data-push-panel]");
  var prompt = document.querySelector("[data-push-prompt]");

  // kind: "ok", "error" or nothing for "in progress".
  var note = function (text, kind) {
    var el = document.querySelector("[data-push-note]");
    if (!el) return;
    el.hidden = !text;
    el.className = "notice" + (kind ? " notice-" + kind : "");
    el.querySelector("use").setAttribute("href", kind === "ok" ? "#i-check-circle" : kind === "error" ? "#i-alert" : "#i-info");
    el.querySelector("[data-push-note-text]").textContent = text || "";
  };
  var post = function (url, body) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json", "x-csrf-token": meta("csrf-token") },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(typeof data.error === "string" ? data.error : "تعذّر الاتصال، أعد المحاولة");
        return data;
      });
    });
  };
  var toBytes = function (base64url) {
    var raw = window.atob((base64url + "===".slice((base64url.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  };
  var sameKey = function (subscription) {
    var used = subscription.options && subscription.options.applicationServerKey;
    if (!used) return true;
    var a = new Uint8Array(used);
    var b = toBytes(serverKey);
    return a.length === b.length && a.every(function (byte, i) { return byte === b[i]; });
  };

  var registration = null;
  var worker = null; // the same registration, once it can be used without waiting
  if (supported) {
    registration = navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; });
    registration.then(
      function (reg) { worker = reg; },
      function (err) { console.warn("service worker:", err && err.message); },
    );
    navigator.serviceWorker.addEventListener("message", function (e) {
      if (!e.data || e.data.type !== "notifications-changed") return;
      refresh();
      // An older worker, not yet replaced, sends no tag.
      if (e.data.tag === "test" || !e.data.tag) arrived(e.data.failure);
    });
  }
  var current = function () {
    return registration.then(function (reg) { return reg.pushManager.getSubscription(); });
  };
  var subscribeWith = function (reg) {
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(serverKey) });
  };
  var create = function () {
    return registration.then(subscribeWith);
  };
  var save = function (subscription) {
    return post("/notifications/subscribe", { subscription: subscription.toJSON() }).then(function () {
      store.set(SYNCED, session);
      return subscription;
    });
  };
  var renew = function (subscription) {
    if (!subscription) return create();
    return sameKey(subscription) ? Promise.resolve(subscription) : subscription.unsubscribe().then(create);
  };

  // Keep the server's copy pointing at this sign-in and its current key.
  var sync = function () {
    if (Notification.permission !== "granted") return Promise.resolve(null);
    return current().then(function (subscription) {
      if (!subscription && !store.get(WANTED)) return null;
      if (subscription && sameKey(subscription) && store.get(SYNCED) === session) return subscription;
      return renew(subscription).then(save);
    });
  };

  var state = function () {
    if (ios && !installed) return Promise.resolve("ios-install");
    if (!supported) return Promise.resolve("unsupported");
    if (Notification.permission === "denied") return Promise.resolve("denied");
    return sync().then(
      function (subscription) { return subscription ? "on" : "off"; },
      function () { return "off"; },
    );
  };

  var render = function () {
    return state().then(function (name) {
      if (panel) {
        panel.hidden = false;
        Array.prototype.forEach.call(panel.querySelectorAll("[data-state]"), function (el) {
          el.hidden = el.getAttribute("data-state") !== name;
        });
      }
      if (prompt) prompt.hidden = !(name === "off" && Notification.permission === "default" && !store.get(DISMISSED));
    });
  };

  var enable = function () {
    note("");
    // Called straight from the tap, with nothing awaited first: subscribe() shows the permission
    // question itself, and Safari only allows that in direct response to the user.
    var asked = worker ? subscribeWith(worker) : Notification.requestPermission().then(create);
    return asked
      .catch(function (err) {
        // A leftover subscription made with an older key: permission is already there, so replace it.
        if (err && err.name === "InvalidStateError") return current().then(renew);
        throw err;
      })
      .then(save)
      .then(function () {
        store.set(WANTED, true);
        return render();
      })
      .catch(function (err) {
        if (Notification.permission !== "granted") return render(); // refused or closed the question
        throw err;
      });
  };
  var disable = function () {
    store.set(WANTED, false);
    return current()
      .then(function (subscription) {
        if (!subscription) return null;
        var endpoint = subscription.endpoint;
        return subscription.unsubscribe().then(function () { return post("/notifications/unsubscribe", { endpoint: endpoint }); });
      })
      .then(render);
  };
  /* A test is followed to the end: sent by the server, received by this device, shown. */
  var attempt = null;
  var WAIT_MS = 20 * 1000;

  // Where the device itself can hide a notification it received.
  var deviceHint = function () {
    if (ios) return "افتح الإعدادات ثم الإشعارات ثم OHS وتأكد من السماح بها، وأوقف وضع التركيز أو «عدم الإزعاج».";
    if (/Android/.test(navigator.userAgent)) return "تأكد من السماح بإشعارات المتصفح أو التطبيق في إعدادات الهاتف، وأوقف «عدم الإزعاج» وموفّر البطارية.";
    return "تأكد من السماح بإشعارات المتصفح في إعدادات نظام التشغيل (Windows أو macOS)، وأوقف «عدم الإزعاج».";
  };
  var arrived = function (failure) {
    if (!attempt || attempt.done) return;
    attempt.done = true;
    clearTimeout(attempt.timer);
    if (failure) {
      console.warn("push test: received, but the device refused to show it: " + failure);
      note("وصل الإشعار إلى هذا الجهاز لكنه رفض عرضه: " + failure, "error");
    } else {
      if (window.OHS && window.OHS.log) window.OHS.log("info", "push test: received and shown");
      note("وصل الإشعار إلى هذا الجهاز. إن لم تره على الشاشة: " + deviceHint(), "ok");
    }
  };
  var testsOnScreen = function () {
    return registration
      .then(function (reg) { return reg.getNotifications({ tag: "test" }); })
      .catch(function () { return []; });
  };
  var test = function () {
    note("جارٍ الإرسال…");
    if (attempt) clearTimeout(attempt.timer);
    attempt = null;
    var mine;
    // Clear an earlier test first, so that finding one later means this one arrived.
    return testsOnScreen()
      .then(function (old) {
        old.forEach(function (n) { n.close(); });
        return current();
      })
      .then(function (subscription) {
        mine = attempt = { done: false }; // before sending: it can arrive before the server answers
        return post("/notifications/test", { endpoint: subscription && subscription.endpoint });
      })
      .then(function (data) {
        if (mine !== attempt || mine.done) return;
        if (!data.sent) {
          attempt = null;
          console.warn("push test: the server could not send");
          note("تعذّر إرسال الإشعار من الخادم. أوقف الإشعارات على هذا الجهاز ثم فعّلها من جديد.", "error");
          return;
        }
        note("أُرسل من الخادم، بانتظار وصوله إلى هذا الجهاز…");
        mine.timer = setTimeout(function () {
          testsOnScreen().then(function (shown) {
            if (mine !== attempt || mine.done) return;
            if (shown.length) return arrived();
            console.warn("push test: accepted by the push service, not received on this device after 20s");
            note("أُرسل من الخادم لكنه لم يصل إلى هذا الجهاز بعد. " + deviceHint(), "error");
          });
        }, WAIT_MS);
      });
  };

  document.addEventListener("click", function (e) {
    var button = e.target.closest && e.target.closest("[data-push-enable], [data-push-disable], [data-push-test], [data-push-dismiss]");
    if (!button) return;
    if (button.hasAttribute("data-push-dismiss")) {
      store.set(DISMISSED, 1);
      prompt.hidden = true;
      return;
    }
    var action = button.hasAttribute("data-push-enable") ? enable : button.hasAttribute("data-push-disable") ? disable : test;
    button.disabled = true;
    action()
      .catch(function (err) {
        console.warn("notifications:", err && err.message);
        var arabic = err && err.message && /[؀-ۿ]/.test(err.message);
        note(arabic ? err.message : "تعذّر ذلك على هذا المتصفح: " + (err && (err.message || err.name)), "error");
      })
      .then(function () { button.disabled = false; });
  });

  render();

  /* ---------- signing out: leave nothing of this account on the device ---------- */
  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (e.defaultPrevented || !form || form.getAttribute("action") !== "/logout") return;
    paint(0);
    store.set(SYNCED, "");
    if (registration) {
      registration
        .then(function (reg) { return reg.getNotifications(); })
        .then(function (shown) { shown.forEach(function (n) { n.close(); }); })
        .catch(function () {});
    }
  });
})();
