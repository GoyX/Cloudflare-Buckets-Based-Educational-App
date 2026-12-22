/*
 * Download manager for course files (course and watch pages).
 *
 * Without this script each "تنزيل" link is a plain authenticated download.
 * With it, a file is fetched in ranged pieces that the server authorises one by
 * one, so progress is real and pause, cancel, retry and sign-out stop it.
 *
 *   memory   up to MEMORY_LIMIT: pieces are held by this tab, then saved.
 *   disk     larger, where showSaveFilePicker exists: pieces go straight to disk.
 *   browser  larger, elsewhere: handed to the browser's own downloader, which
 *            shows its own progress and is outside this page's control.
 *
 * Nothing is persisted: no storage, no service worker, no offline copy.
 */
(function () {
  "use strict";

  if (!window.fetch || !window.AbortController || !window.Blob || !window.URL) return;

  const MB = 1024 * 1024;
  const MEMORY_LIMIT = 64 * MB;
  const PIECE = 4 * MB;
  const MAX_ACTIVE = 2;
  const RETRY_DELAYS = [1500, 5000];

  const LABELS = {
    queued: "في قائمة الانتظار",
    preparing: "جارٍ تجهيز التنزيل",
    checking: "جارٍ التحقق من الصلاحية",
    connecting: "جارٍ الاتصال",
    downloading: "جارٍ التنزيل",
    paused: "متوقف مؤقتاً",
    saving: "جارٍ الحفظ",
    completed: "اكتمل التنزيل",
    failed: "تعذّر التنزيل",
    cancelled: "أُلغي التنزيل",
    expired: "انتهت الجلسة",
    revoked: "لم يعد الوصول متاحاً",
    interrupted: "انقطع الاتصال",
    unavailable: "خدمة التخزين غير متاحة",
    browser: "بدأ التنزيل في المتصفح",
  };
  // States in which a second click must not start a second copy.
  const LIVE = ["preparing", "queued", "checking", "connecting", "downloading", "paused", "saving", "interrupted", "unavailable"];

  const tasks = new Map(); // documentId -> task

  const isAppleTouch = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => window.navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  // An installed iOS app ignores scripted downloads: saving needs a tap.
  const needsTapToSave = () => isAppleTouch && isStandalone();

  const formatBytes = (n) => {
    if (n < 1024) return n + " B";
    if (n < MB) return Math.round(n / 1024) + " KB";
    return (n / MB).toFixed(1) + " MB";
  };
  const safeName = (name) => String(name || "file").replace(/[\\/:*?"<>|]/g, "-");

  /* ---------- panel ---------- */
  let panel = null;
  let list = null;
  let heading = null;
  let live = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "i");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  };

  const build = () => {
    if (panel) return;
    panel = el("section", "downloads");
    panel.setAttribute("aria-label", "التنزيلات");
    panel.hidden = true;
    const toggle = el("button", "downloads-head");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "true");
    heading = el("span");
    toggle.append(icon("download"), heading, icon("chevron-down"));
    toggle.addEventListener("click", () => {
      const collapse = !panel.hasAttribute("data-collapsed");
      panel.toggleAttribute("data-collapsed", collapse);
      toggle.setAttribute("aria-expanded", String(!collapse));
    });
    list = el("ul", "downloads-list");
    panel.append(toggle, list);
    // Outside the panel so status changes are announced even when it is closed.
    live = el("p", "sr-only");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    document.body.append(panel, live);
  };

  const refreshPanel = () => {
    if (!panel) return;
    panel.hidden = list.children.length === 0;
    heading.textContent = "التنزيلات (" + list.children.length + ")";
    updateLeaveGuard();
  };

  const addRow = (task) => {
    build();
    const row = el("li", "dl");
    const top = el("div", "dl-top");
    const name = el("p", "dl-name");
    name.appendChild(el("bdi", "", task.name));
    name.title = task.name;
    task.actions = el("div", "dl-actions");
    top.append(name, task.actions);
    task.bar = el("div", "dl-bar");
    task.bar.setAttribute("role", "progressbar");
    task.bar.setAttribute("aria-label", task.name);
    task.bar.setAttribute("aria-valuemin", "0");
    task.bar.setAttribute("aria-valuemax", "100");
    task.fill = el("span");
    task.bar.appendChild(task.fill);
    const status = el("p", "dl-status");
    task.label = el("span");
    task.detail = el("span", "num");
    status.append(task.label, " ", task.detail);
    row.append(top, task.bar, status);
    task.row = row;
    list.appendChild(row);
    panel.removeAttribute("data-collapsed");
    refreshPanel();
  };

  const paintProgress = (task) => {
    const measuring = ["downloading", "paused", "interrupted", "unavailable"].includes(task.state) && task.loaded > 0;
    const waiting = ["preparing", "queued", "checking", "connecting", "saving"].includes(task.state);
    const done = task.state === "completed";
    task.bar.hidden = !(measuring || waiting || done);
    task.bar.toggleAttribute("data-indeterminate", waiting);
    const percent = done ? 100 : task.size ? Math.floor((task.loaded / task.size) * 100) : 0;
    task.fill.style.width = measuring || done ? percent + "%" : "";
    if (waiting) task.bar.removeAttribute("aria-valuenow");
    else task.bar.setAttribute("aria-valuenow", String(percent));
    task.detail.textContent = measuring
      ? percent + "% · " + formatBytes(task.loaded) + " / " + formatBytes(task.size)
      : done
        ? formatBytes(task.size)
        : "";
  };

  const button = (label, iconName, onClick, asText) => {
    const b = el("button", "dl-act" + (asText ? " is-text" : ""));
    b.type = "button";
    if (asText) b.textContent = label;
    else {
      b.setAttribute("aria-label", label);
      b.title = label;
      b.appendChild(icon(iconName));
    }
    b.addEventListener("click", onClick);
    return b;
  };

  const actionsFor = (task) => {
    const cancelButton = () => button("إلغاء", "x", () => cancel(task));
    const dismissButton = () => button("إخفاء", "x", () => remove(task));
    const retryButton = () => button("إعادة المحاولة", "refresh", () => retry(task), true);
    switch (task.state) {
      case "preparing":
      case "queued":
      case "checking":
      case "saving":
        return [cancelButton()];
      case "connecting":
      case "downloading":
        return [button("إيقاف مؤقت", "pause", () => pause(task)), cancelButton()];
      case "paused":
        return [button("استئناف", "play", () => retry(task)), cancelButton()];
      case "interrupted":
      case "unavailable":
        return [retryButton(), cancelButton()];
      case "completed":
        return task.file
          ? [button("حفظ الملف", "download", () => shareOrSave(task), true), dismissButton()]
          : [dismissButton()];
      case "expired": {
        const link = el("a", "dl-act is-text", "تسجيل الدخول");
        link.href = "/login";
        return [link, dismissButton()];
      }
      case "failed":
        return task.retryable ? [retryButton(), dismissButton()] : [dismissButton()];
      default:
        return [dismissButton()];
    }
  };

  const setState = (task, state, note) => {
    const changed = task.state !== state || task.note !== (note || "");
    task.state = state;
    task.note = note || "";
    if (!task.row) return;
    if (changed) {
      const hadFocus = task.actions.contains(document.activeElement);
      task.row.setAttribute("data-state", state);
      task.label.textContent = task.note ? LABELS[state] + ": " + task.note : LABELS[state];
      task.actions.replaceChildren(...actionsFor(task));
      if (hadFocus) {
        const first = task.actions.querySelector("button, a");
        if (first) first.focus();
      }
      live.textContent = task.name + ": " + task.label.textContent;
      updateLeaveGuard();
    }
    paintProgress(task);
  };

  const dismissLater = (task, ms) => {
    clearTimeout(task.dismissTimer);
    task.dismissTimer = setTimeout(() => {
      // Never pull a row away from under the keyboard or the pointer.
      if (task.row && (task.row.contains(document.activeElement) || task.row.matches(":hover"))) return dismissLater(task, ms);
      remove(task);
    }, ms);
  };

  /* ---------- task control ---------- */
  /** Ends the current attempt. Anything it does afterwards is ignored. */
  const stop = (task) => {
    task.attempt += 1;
    task.running = false;
    clearTimeout(task.retryTimer);
    if (task.controller) task.controller.abort();
    task.controller = null;
  };

  /** Forgets every byte received so far. */
  const discard = (task) => {
    task.chunks = [];
    task.loaded = 0;
    task.file = null;
    if (task.blobUrl) URL.revokeObjectURL(task.blobUrl);
    task.blobUrl = null;
    if (task.writer) task.writer.abort().catch(() => {});
    task.writer = null;
  };

  const remove = (task) => {
    stop(task);
    clearTimeout(task.dismissTimer);
    // A blob URL just handed to the browser must outlive the row for a moment.
    const url = task.blobUrl;
    task.blobUrl = null;
    if (url) setTimeout(() => URL.revokeObjectURL(url), 60000);
    discard(task);
    if (task.row) task.row.remove();
    if (tasks.get(task.id) === task) tasks.delete(task.id);
    refreshPanel();
    pump();
  };

  /** A final state: partial data goes, the row explains why. */
  const end = (task, state, note) => {
    stop(task);
    discard(task);
    setState(task, state, note);
    pump();
  };

  /** Keeps what was received so the student can carry on from there. */
  const hold = (task, state, note) => {
    stop(task);
    setState(task, state, note);
    pump();
  };

  const cancel = (task) => {
    end(task, "cancelled");
    dismissLater(task, 4000);
  };
  const pause = (task) => hold(task, "paused");

  const retry = (task) => {
    clearTimeout(task.retryTimer); // or a pending automatic retry would fire too
    task.retries = 0;
    task.restarted = false;
    // A disk download that failed lost its file handle: start over from the click.
    if (task.mode === "disk" && !task.writer) {
      const source = document.querySelector('[data-doc="' + task.id + '"]');
      remove(task);
      if (source) start(source);
      return;
    }
    setState(task, "queued");
    pump();
  };

  const pump = () => {
    let active = 0;
    tasks.forEach((t) => { if (t.running) active += 1; });
    tasks.forEach((t) => {
      if (active >= MAX_ACTIVE || t.state !== "queued" || t.running) return;
      active += 1;
      run(t);
    });
  };

  /* ---------- transfer ---------- */
  const request = (url, options) =>
    fetch(url, Object.assign({ credentials: "same-origin", cache: "no-store", redirect: "error" }, options));

  const httpError = async (res) => {
    let body = {};
    try { body = await res.json(); } catch (e) { /* not JSON */ }
    return Object.assign(new Error(body.error || ""), {
      status: res.status,
      retryAfter: Number(res.headers.get("retry-after")) || 0,
    });
  };
  const fileChanged = () => Object.assign(new Error("changed"), { changed: true });

  const restart = async (task) => {
    task.chunks = [];
    task.loaded = 0;
    if (task.writer) {
      await task.writer.truncate(0);
      await task.writer.seek(0);
    }
  };

  const append = (task, bytes) => {
    // Counted before the write finishes: writes are queued in order.
    task.loaded += bytes.byteLength;
    paintProgress(task);
    if (task.writer) return task.writer.write(bytes);
    task.chunks.push(bytes);
    return Promise.resolve();
  };

  const fetchPiece = async (task, signal, current) => {
    const from = task.loaded;
    const to = Math.min(from + PIECE, task.size) - 1;
    const res = await request("/documents/" + task.id + "/content", {
      signal,
      headers: { Range: "bytes=" + from + "-" + to, "If-Range": task.etag, "X-Download-Session": task.session },
    });
    if (!res.ok) throw await httpError(res);
    // Never splice bytes of one version of a file onto another.
    const range = res.headers.get("content-range") || "";
    if (res.headers.get("etag") !== task.etag) throw fileChanged();
    if (res.status === 206 ? range.indexOf("bytes " + from + "-") !== 0 : from > 0) throw fileChanged();
    if (!current()) return;
    setState(task, "downloading");
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!current()) return;
        await append(task, value);
      }
    } else {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (current()) await append(task, bytes);
    }
    if (current() && task.loaded === from) throw new TypeError("empty response");
  };

  const clickLink = (href, name) => {
    const a = el("a");
    a.href = href;
    a.download = name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const save = (task) => clickLink(task.blobUrl, task.name);
  const shareOrSave = async (task) => {
    if (needsTapToSave() && navigator.canShare && window.File) {
      const file = new File([task.file], task.name, { type: task.type });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          remove(task);
        } catch (e) {
          if (e.name !== "AbortError") save(task);
        }
        return;
      }
    }
    save(task);
  };

  const finish = async (task, current) => {
    if (task.loaded !== task.size) throw new Error("size mismatch");
    setState(task, "saving");
    if (task.writer) {
      await task.writer.close();
      task.writer = null;
    } else {
      task.file = new Blob(task.chunks, { type: task.type });
      task.chunks = [];
      task.blobUrl = URL.createObjectURL(task.file);
      if (!needsTapToSave()) save(task);
    }
    if (!current()) return;
    task.running = false;
    setState(task, "completed", task.file && needsTapToSave() ? "اضغط «حفظ الملف»" : "");
    if (!(task.file && needsTapToSave())) dismissLater(task, 10000);
  };

  const fail = (task, error) => {
    const status = error && error.status;
    if (error.changed || status === 416) {
      if (task.restarted) return end(task, "failed", "تغيّر الملف أثناء التنزيل");
      task.restarted = true;
      hold(task, "preparing");
      return restart(task).then(() => {
        if (task.state !== "preparing") return;
        setState(task, "queued");
        pump();
      }, () => end(task, "failed", "تعذّر الحفظ على جهازك"));
    }
    if (status === 401) return expireAll();
    if (status === 403) return end(task, "revoked", error.message);
    if (status === 404) {
      task.retryable = false;
      return end(task, "failed", "لم يعد الملف متاحاً");
    }
    if (status === 429 && task.retries < 5) {
      task.retries += 1;
      hold(task, "preparing", "ننتظر دورنا");
      task.retryTimer = setTimeout(() => { setState(task, "queued"); pump(); }, (error.retryAfter || 3) * 1000);
      return;
    }
    if (status >= 500) return hold(task, "unavailable");
    if (status) return end(task, "failed", error.message);
    // fetch and stream failures (including a stream the server cut) are TypeErrors.
    if (error.name !== "TypeError") {
      task.retryable = true;
      return end(task, "failed", "تعذّر الحفظ على جهازك");
    }
    if (task.retries < RETRY_DELAYS.length) {
      const delay = RETRY_DELAYS[task.retries];
      task.retries += 1;
      hold(task, "interrupted", "نحاول مجدداً (" + task.retries + " من " + RETRY_DELAYS.length + ")");
      // Coming back through "queued" asks the server for permission again.
      task.retryTimer = setTimeout(() => { setState(task, "queued"); pump(); }, delay);
      return;
    }
    return hold(task, "interrupted");
  };

  const run = async (task) => {
    task.attempt += 1;
    const attempt = task.attempt;
    const current = () => task.attempt === attempt;
    const controller = new AbortController();
    task.controller = controller;
    task.running = true;
    try {
      setState(task, "checking");
      const res = await request("/documents/" + task.id, { signal: controller.signal });
      if (!res.ok) throw await httpError(res);
      const meta = await res.json();
      if (!current()) return;
      if (task.etag && task.etag !== meta.etag) await restart(task);
      Object.assign(task, { etag: meta.etag, session: meta.session, size: meta.size, type: meta.type, name: safeName(meta.name) });
      if (task.mode === "browser") {
        clickLink("/documents/" + task.id + "/content?s=" + encodeURIComponent(meta.session), task.name);
        task.running = false;
        setState(task, "browser", "تابِع التقدّم في تنزيلات المتصفح");
        dismissLater(task, 10000);
        return;
      }
      setState(task, "connecting");
      while (task.loaded < task.size) {
        await fetchPiece(task, controller.signal, current);
        if (!current()) return;
        task.retries = 0;
      }
      await finish(task, current);
    } catch (error) {
      if (current()) fail(task, error);
    } finally {
      if (current()) task.running = false;
      pump();
    }
  };

  const start = (source) => {
    const id = source.getAttribute("data-doc");
    const existing = tasks.get(id);
    if (existing) {
      if (LIVE.includes(existing.state)) {
        panel.removeAttribute("data-collapsed");
        existing.row.scrollIntoView({ block: "nearest" });
        existing.row.setAttribute("data-flash", "");
        setTimeout(() => existing.row && existing.row.removeAttribute("data-flash"), 800);
        live.textContent = existing.name + ": " + existing.label.textContent;
        return;
      }
      remove(existing);
    }
    const size = Number(source.getAttribute("data-size")) || 0;
    const task = {
      id,
      size,
      name: safeName(source.getAttribute("data-name")),
      mode: size <= MEMORY_LIMIT ? "memory" : window.showSaveFilePicker ? "disk" : "browser",
      state: "",
      note: "",
      loaded: 0,
      chunks: [],
      attempt: 0,
      retries: 0,
      retryable: true,
    };
    tasks.set(id, task);
    addRow(task);

    if (task.mode === "disk") {
      setState(task, "preparing");
      // Must be called inside the click, before anything is awaited.
      window.showSaveFilePicker({ suggestedName: task.name }).then(
        async (handle) => {
          if (tasks.get(id) !== task || task.state !== "preparing") return;
          try {
            task.writer = await handle.createWritable();
          } catch (e) {
            return end(task, "failed", "تعذّر الحفظ على جهازك");
          }
          setState(task, "queued");
          pump();
        },
        (error) => {
          if (error.name === "AbortError") return remove(task); // closed the dialog
          task.mode = "browser";
          run(task);
        },
      );
      return;
    }
    if (task.mode === "browser") return void run(task);
    setState(task, "queued");
    pump();
  };

  /* ---------- session changes ---------- */
  /** The login is gone: nothing may continue, and nothing half-read is kept. */
  const expireAll = () => {
    tasks.forEach((task) => {
      if (task.state === "completed" || task.state === "browser" || task.state === "cancelled") return remove(task);
      stop(task);
      discard(task);
      setState(task, "expired", "سجّل الدخول ثم ابدأ التنزيل من جديد");
    });
  };

  /** Signing out: no names, files or tasks survive for the next account. */
  const cancelAll = () => {
    Array.from(tasks.values()).forEach((task) => {
      task.state = "cancelled";
      remove(task);
    });
    if (live) live.textContent = "";
  };

  /* ---------- leaving the page ---------- */
  const unsaved = () =>
    Array.from(tasks.values()).some((t) => t.mode !== "browser" && LIVE.includes(t.state));
  const warn = (e) => {
    e.preventDefault();
    e.returnValue = "";
  };
  let guarding = false;
  function updateLeaveGuard() {
    const needed = unsaved();
    if (needed === guarding) return;
    guarding = needed;
    window[needed ? "addEventListener" : "removeEventListener"]("beforeunload", warn);
  }

  // iOS ignores beforeunload, so links are checked too. Capture phase: the page
  // loader must see the click as cancelled.
  document.addEventListener(
    "click",
    (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !unsaved()) return;
      const link = e.target.closest && e.target.closest("a[href]");
      if (!link || link.hasAttribute("download") || link.target === "_blank") return;
      if (link.pathname === window.location.pathname && link.search === window.location.search) return;
      if (!window.confirm("لديك تنزيل لم يكتمل، ومغادرة الصفحة ستلغيه. هل تريد المغادرة؟")) {
        e.preventDefault();
        return;
      }
      cancelAll();
    },
    true,
  );

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target.closest && e.target.closest("a.doc-get");
    const source = link && link.closest("[data-doc]");
    if (!source) return;
    e.preventDefault();
    start(source);
  });

  // Restored from the back/forward cache: the account may have changed meanwhile.
  window.addEventListener("pageshow", (e) => { if (e.persisted) cancelAll(); });

  // Signing out in another tab stops downloads in this one.
  if (window.BroadcastChannel) {
    new BroadcastChannel("ohs-session").onmessage = (e) => { if (e.data === "logout") cancelAll(); };
  }
  window.addEventListener("storage", (e) => { if (e.key === "ohs:v1:logout") cancelAll(); });

  window.OHS = window.OHS || {};
  window.OHS.downloads = { cancelAll, busy: unsaved };
})();
