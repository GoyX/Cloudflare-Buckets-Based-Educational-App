/*
 * Watch page: resume where you left off, per-lesson progress, "next lesson"
 * auto-advance. Progress lives in this browser only (localStorage), so it
 * adds no server load and nothing here can affect playback if it fails.
 */
(function () {
  "use strict";

  var root = document.getElementById("watch-root");
  if (!root) return;
  var OHS = window.OHS || {};
  var store = OHS.store;
  if (!store) return;

  var uk = root.getAttribute("data-uk") || "";
  var videoId = root.getAttribute("data-video-id") || "";
  var nextUrl = root.getAttribute("data-next-url") || "";
  var nextTitle = root.getAttribute("data-next-title") || "";
  var courseId = root.getAttribute("data-course-id") || "";
  var lessonUrl = window.location.pathname;
  var progressKey = "ohs:v1:" + uk + ":progress";
  var lastKey = "ohs:v1:" + uk + ":last";
  var autoKey = "ohs:v1:autonext";
  var MAX_ENTRIES = 400;

  var progress = store.get(progressKey) || {};

  var fmt = function (sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var mm = h ? ("0" + m).slice(-2) : String(m);
    return (h ? h + ":" : "") + mm + ":" + ("0" + s).slice(-2);
  };

  var persist = function () {
    var keys = Object.keys(progress);
    if (keys.length > MAX_ENTRIES) {
      keys
        .sort(function (a, b) {
          return (progress[a].u || 0) - (progress[b].u || 0);
        })
        .slice(0, keys.length - MAX_ENTRIES)
        .forEach(function (k) {
          delete progress[k];
        });
    }
    store.set(progressKey, progress);
  };

  /* ----- decorate the lesson list with saved progress ----- */
  var completedCount = 0;
  var paintList = function () {
    completedCount = 0;
    var items = document.querySelectorAll("[data-lesson-vid]");
    for (var i = 0; i < items.length; i++) {
      var li = items[i];
      var entry = progress[li.getAttribute("data-lesson-vid")];
      var done = !!(entry && entry.done);
      if (done) completedCount++;
      li.setAttribute("data-done", done ? "true" : "false");
      var bar = li.querySelector("[data-lesson-bar]");
      if (bar) {
        var pct = 0;
        if (done) pct = 100;
        else if (entry && entry.d > 0) pct = Math.min(100, Math.round((entry.t / entry.d) * 100));
        bar.style.width = pct + "%";
      }
    }
    var counter = document.getElementById("course-progress-text");
    if (counter) {
      var total = Number(counter.getAttribute("data-total")) || items.length;
      counter.textContent = completedCount + " من " + total + " دروس مكتملة";
    }
    var overall = document.getElementById("course-progress-bar");
    if (overall) {
      var totalN = Number(overall.getAttribute("data-total")) || items.length || 1;
      overall.style.width = Math.round((completedCount / totalN) * 100) + "%";
    }
  };
  paintList();

  if (!videoId) return;

  /* ----- remember this lesson for the "continue watching" card ----- */
  var touchLast = function (media) {
    var d = media && isFinite(media.duration) ? media.duration : 0;
    var t = media && media.currentTime ? media.currentTime : 0;
    store.set(lastKey, {
      url: lessonUrl,
      title: root.getAttribute("data-title") || "",
      courseTitle: root.getAttribute("data-course-title") || "",
      courseId: courseId,
      t: t,
      d: d,
      u: Date.now(),
    });
  };

  customElements.whenDefined("hlsjs-video").then(function () {
    var media = document.querySelector("hlsjs-video");
    if (!media) return;

    /* ----- fit the player box to the real video ----- */
    // The box reserves 16:9 while loading, then takes the video's own shape,
    // so there is no black band under (or beside) a video that is not 16:9.
    var playerBox = document.querySelector(".player");
    var fitPlayer = function () {
      if (!playerBox) return;
      var holder = media.querySelector("video") || (media.shadowRoot && media.shadowRoot.querySelector("video")) || media;
      var w = media.videoWidth || holder.videoWidth || 0;
      var h = media.videoHeight || holder.videoHeight || 0;
      if (w > 0 && h > 0) playerBox.style.setProperty("--ar", String(Math.round((w / h) * 1000) / 1000));
    };
    ["loadedmetadata", "loadeddata", "resize", "canplay"].forEach(function (evt) {
      media.addEventListener(evt, fitPlayer);
    });
    fitPlayer();

    /* ----- player problems go to the diagnostic log (support requests) ----- */
    var note = function (level, msg) {
      if (window.OHS && window.OHS.log) window.OHS.log(level, msg);
    };
    media.addEventListener("error", function () {
      var err = media.error;
      note("error", "player error code=" + (err && err.code ? err.code : "?") + (err && err.message ? " " + err.message : ""));
    });
    media.addEventListener("loadedmetadata", function () {
      note("info", "video ready " + (media.videoWidth || 0) + "x" + (media.videoHeight || 0) + ", " + Math.round(media.duration || 0) + "s");
    });
    var lastWait = 0;
    var logWait = function (evt) {
      var now = Date.now();
      if (now - lastWait < 10000) return; // at most once every 10 s
      lastWait = now;
      note("warn", "player " + evt + " at " + Math.round(media.currentTime || 0) + "s");
    };
    media.addEventListener("waiting", function () { logWait("buffering"); });
    media.addEventListener("stalled", function () { logWait("stalled"); });

    var resumed = false;
    var lastSaved = 0;
    var finished = false;

    var save = function (force) {
      var now = Date.now();
      if (!force && now - lastSaved < 5000) return;
      var t = media.currentTime || 0;
      var d = isFinite(media.duration) ? media.duration : 0;
      if (!d || t <= 0) return;
      lastSaved = now;
      var prev = progress[videoId] || {};
      var done = !!prev.done || t / d >= 0.92;
      progress[videoId] = { t: finished ? 0 : t, d: d, done: done, u: now };
      persist();
      touchLast(media);
      paintList();
    };

    /* ----- resume ----- */
    var toast = document.getElementById("resume-toast");
    var tryResume = function () {
      if (resumed) return;
      var d = isFinite(media.duration) ? media.duration : 0;
      if (!d) return; // metadata not ready yet; a later event will retry
      resumed = true;
      var entry = progress[videoId];
      if (!entry || !(entry.t > 5) || entry.t > d - 10) return;
      try {
        media.currentTime = entry.t;
      } catch (e) {
        return;
      }
      if (toast) {
        var label = toast.querySelector("[data-resume-time]");
        if (label) label.textContent = fmt(entry.t);
        toast.hidden = false;
        setTimeout(function () {
          toast.hidden = true;
        }, 8000);
        var restart = toast.querySelector("[data-resume-restart]");
        if (restart) {
          restart.onclick = function () {
            try {
              media.currentTime = 0;
            } catch (e) {}
            toast.hidden = true;
          };
        }
      }
    };
    ["loadedmetadata", "durationchange", "canplay"].forEach(function (evt) {
      media.addEventListener(evt, tryResume);
    });
    tryResume();

    /* ----- save progress ----- */
    media.addEventListener("timeupdate", function () {
      finished = false;
      save(false);
    });
    media.addEventListener("pause", function () {
      save(true);
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") save(true);
    });
    window.addEventListener("pagehide", function () {
      save(true);
    });

    /* ----- tell the server what was watched (analytics) ----- */
    // Sends the stretches actually played, not where the scrubber is: skipped parts do not count.
    var lectureId = root.getAttribute("data-lecture-id") || "";
    var csrfMeta = document.querySelector('meta[name="csrf-token"]');
    var played = []; // [from, to] in seconds, not yet sent
    var lastTime = null;
    var opened = false; // the first report of this page load counts as one view
    var heard = 0; // seconds waiting to be sent
    var sentAt = Date.now();
    var report = function () {
      if (!lectureId || !courseId || !played.length) return;
      var body = { courseId: courseId, lectureId: lectureId, ranges: played, duration: isFinite(media.duration) ? media.duration : 0, start: !opened };
      opened = true;
      played = [];
      heard = 0;
      sentAt = Date.now();
      // keepalive lets the last report leave with the page.
      fetch("/analytics/watch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrfMeta ? csrfMeta.getAttribute("content") : "" },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(function () {});
    };
    var track = function () {
      var t = media.currentTime;
      var from = lastTime;
      lastTime = t;
      // A jump (seek) is not watching; normal playback moves a little at a time.
      if (media.paused || media.seeking || from === null || t <= from || t - from > 5) return;
      var last = played[played.length - 1];
      if (last && Math.abs(last[1] - from) < 0.5) last[1] = t;
      else played.push([from, t]);
      heard += t - from;
      if (heard >= 30 || Date.now() - sentAt >= 30000 || played.length >= 20) report();
    };
    media.addEventListener("timeupdate", track);
    media.addEventListener("seeking", function () {
      lastTime = null;
    });
    media.addEventListener("playing", function () {
      lastTime = media.currentTime;
    });
    // Short pauses are common; only send when there is something worth a request.
    media.addEventListener("pause", function () {
      if (heard >= 5) report();
    });
    media.addEventListener("ended", report);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") report();
    });
    window.addEventListener("pagehide", report);

    /* ----- auto-advance to the next lesson ----- */
    var autoBox = document.getElementById("autonext");
    var enabled = store.get(autoKey);
    enabled = enabled === null ? true : !!enabled;
    if (autoBox) {
      autoBox.checked = enabled;
      autoBox.addEventListener("change", function () {
        store.set(autoKey, autoBox.checked);
      });
    }

    var overlay = document.getElementById("next-overlay");
    var countdownTimer = null;
    var cancelCountdown = function () {
      clearInterval(countdownTimer);
      countdownTimer = null;
      if (overlay) overlay.hidden = true;
    };

    media.addEventListener("ended", function () {
      finished = true;
      var d = isFinite(media.duration) ? media.duration : 0;
      progress[videoId] = { t: 0, d: d, done: true, u: Date.now() };
      persist();
      paintList();
      if (!nextUrl) return;
      var box = document.getElementById("autonext");
      if (box && !box.checked) return;
      // Moving on would cancel a file that is still downloading.
      if (window.OHS && window.OHS.downloads && window.OHS.downloads.busy()) return;
      if (!overlay) return;

      var left = 5;
      var num = overlay.querySelector("[data-next-count]");
      var name = overlay.querySelector("[data-next-name]");
      if (name) name.textContent = nextTitle;
      if (num) num.textContent = String(left);
      overlay.hidden = false;
      clearInterval(countdownTimer);
      countdownTimer = setInterval(function () {
        left--;
        if (num) num.textContent = String(Math.max(left, 0));
        if (left <= 0) {
          clearInterval(countdownTimer);
          window.location.href = nextUrl;
        }
      }, 1000);
    });
    media.addEventListener("play", cancelCountdown);
    media.addEventListener("seeking", cancelCountdown);
    var cancelBtn = document.querySelector("[data-next-cancel]");
    if (cancelBtn) cancelBtn.addEventListener("click", cancelCountdown);
  });
})();
