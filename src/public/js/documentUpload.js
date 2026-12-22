/*
 * Admin file uploads: reserve -> PUT straight to storage -> finalise (the server
 * checks the object before publishing). Shared by the manage page and the
 * create forms. Progress comes from the browser's real upload events.
 */
(function () {
  "use strict";

  const CONCURRENCY = 3;
  const MB = 1024 * 1024;
  const uploads = new Set(); // everything not yet finished or dismissed
  const waiting = [];
  let running = 0;
  // Reservations go one at a time, so files keep the order they were chosen in.
  let lastReservation = Promise.resolve();
  const inOrder = (request) => {
    const result = lastReservation.then(request);
    lastReservation = result.catch(() => {});
    return result;
  };

  // Keeps "12 MB" from being reordered inside right-to-left text.
  const ltr = (text) => "\u2066" + text + "\u2069";
  const formatBytes = (n) => {
    if (n < 1024) return ltr(Math.round(n) + " B");
    if (n < MB) return ltr(Math.round(n / 1024) + " KB");
    return ltr((n / MB).toFixed(1) + " MB");
  };

  /** A first check for a quick answer; the server decides. */
  const check = (file, rules) => {
    const match = /\.([A-Za-z0-9]{1,8})$/.exec(file.name);
    if (!match || !rules.extensions.includes(match[1].toLowerCase())) return "نوع الملف غير مدعوم";
    if (!file.size) return "الملف فارغ";
    if (file.size > rules.maxBytes) return "أكبر من الحد المسموح (" + ltr(rules.maxLabel) + ")";
    return null;
  };

  const fault = (message, extra) => Object.assign(new Error(message), extra);
  const csrf = () => {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.content : "";
  };

  /** JSON request to our own API (GET without data, POST with). */
  const api = async (url, data) => {
    let res;
    try {
      res = await fetch(url, {
        method: data ? "POST" : "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: data
          ? { "Content-Type": "application/json", Accept: "application/json", "X-CSRF-Token": csrf() }
          : { Accept: "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      });
    } catch (e) {
      throw fault("تعذّر الاتصال بالخادم", { retryable: true });
    }
    const body = await res.json().catch(() => null);
    if (res.ok && body) return body;
    if (res.status === 401) throw fault("انتهت الجلسة، أعد تسجيل الدخول", { status: 401, retryable: true });
    throw fault((body && body.error) || "فشل الطلب (" + res.status + ")", {
      status: res.status,
      code: body && body.code,
      waivable: !!(body && body.waivable),
      retryable: res.status >= 500 || res.status === 429,
    });
  };

  const put = (target, file, upload) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      upload.xhr = xhr;
      xhr.open("PUT", target.url);
      Object.keys(target.headers).forEach((name) => xhr.setRequestHeader(name, target.headers[name]));
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        upload.progress = e.loaded / e.total;
        upload.onChange(upload, true);
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(fault("رفض التخزين الملف (" + xhr.status + ")", { retryable: true }));
      xhr.onerror = () => reject(fault("انقطع الاتصال أثناء الرفع", { retryable: true }));
      xhr.onabort = () => reject(fault("aborted", { name: "AbortError" }));
      xhr.send(file);
    });

  const pump = () => {
    while (running < CONCURRENCY && waiting.length) {
      const upload = waiting.shift();
      if (upload.state !== "waiting") continue;
      running += 1;
      upload.run().finally(() => {
        running -= 1;
        pump();
      });
    }
  };

  const busy = () => Array.from(uploads).some((u) => ["waiting", "uploading", "verifying"].includes(u.state));
  const warn = (e) => {
    e.preventDefault();
    e.returnValue = "";
  };
  const guard = () => window[busy() ? "addEventListener" : "removeEventListener"]("beforeunload", warn);

  /**
   * options: {file, courseId, chapterId, videoId, replaceId, published, onChange}
   * onChange(upload, progressOnly)
   */
  const create = (options) => {
    const { file } = options;
    let documentId = null;
    let stored = false; // the bytes reached storage; only finalising is left

    const forget = async () => {
      if (!documentId) return;
      const id = documentId;
      documentId = null;
      stored = false;
      try {
        await api("/admin/documents/" + id + "/delete", {});
      } catch (e) {
        /* already gone, or cleaned up later */
      }
    };

    const upload = {
      file,
      name: file.name,
      size: file.size,
      options,
      state: "waiting",
      progress: 0,
      error: "",
      retryable: false,
      waivable: false, // refused by a check the admin may overrule
      trusted: false,
      xhr: null,
      get documentId() {
        return documentId;
      },
      onChange: (u, progressOnly) => {
        guard();
        if (options.onChange) options.onChange(u, progressOnly);
      },
      set(state, error) {
        upload.state = state;
        upload.error = error || "";
        upload.onChange(upload);
      },
      start() {
        uploads.add(upload);
        upload.set("waiting");
        waiting.push(upload);
        pump();
      },
      /** Upload again, vouching for the file. */
      trust() {
        upload.trusted = true;
        upload.waivable = false;
        upload.start();
      },
      async cancel() {
        const wasDone = upload.state === "done";
        uploads.delete(upload);
        upload.set("cancelled");
        if (upload.xhr) upload.xhr.abort();
        if (!wasDone) await forget();
      },
      async run() {
        const cancelled = () => upload.state === "cancelled";
        try {
          if (!stored) {
            await forget(); // what a failed attempt left behind
            upload.progress = 0;
            upload.set("uploading");
            const reserved = await inOrder(() => api("/admin/documents/uploads", {
              courseId: options.courseId,
              chapterId: options.chapterId || undefined,
              videoId: options.videoId || undefined,
              replaceId: options.replaceId || undefined,
              published: options.published !== false,
              filename: file.name,
              size: file.size,
            }));
            documentId = reserved.document.id;
            if (cancelled()) return await forget();
            await put(reserved.upload, file, upload);
            stored = true;
          }
          if (cancelled()) return await forget();
          upload.set("verifying");
          for (let attempt = 0; ; attempt++) {
            try {
              await api("/admin/documents/" + documentId + "/complete", upload.trusted ? { trusted: true } : {});
              break;
            } catch (e) {
              if (e.code !== "processing" || attempt >= 30) throw e;
              await new Promise((r) => setTimeout(r, 2000));
            }
          }
          uploads.delete(upload);
          if (!cancelled()) upload.set("done");
        } catch (e) {
          if (cancelled()) return;
          if (e.code === "missing") stored = false;
          upload.retryable = !!e.retryable || e.code === "missing" || e.code === "processing";
          upload.waivable = !!e.waivable && !upload.trusted;
          if (!upload.retryable) await forget();
          upload.set("failed", e.message);
        } finally {
          upload.xhr = null;
          guard();
        }
      },
    };
    return upload;
  };

  /* ---------- a row showing one upload ---------- */
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const icon = (name, className) => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "i" + (className ? " " + className : ""));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  };
  const tool = (label, iconName, key, onClick) => {
    const b = el("button", "doc-tool");
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    if (key) b.dataset.key = key;
    b.appendChild(icon(iconName));
    if (onClick) b.addEventListener("click", onClick);
    return b;
  };

  const statusText = (upload) => {
    if (upload.state === "waiting") return "في قائمة الانتظار";
    if (upload.state === "uploading") {
      const percent = Math.floor(upload.progress * 100);
      return "جارٍ الرفع " + ltr(percent + "%") + " · " + formatBytes(upload.progress * upload.size) + " من " + formatBytes(upload.size);
    }
    if (upload.state === "verifying") return "اكتمل الرفع، جارٍ فحص الملف";
    if (upload.state === "done") return "تم الرفع";
    return upload.error;
  };

  /** A <li> for one upload; call .update() when it changes. */
  const row = (upload, { label, onDismiss } = {}) => {
    const li = el("li", "doc doc-upload");
    const badge = el("span", "doc-icon");
    badge.appendChild(icon("upload", "i-lg"));
    const text = el("div", "doc-text");
    const title = el("p", "doc-title");
    title.appendChild(el("bdi", "", upload.name));
    const bar = el("div", "dl-bar");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", upload.name);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    const fill = el("span");
    bar.appendChild(fill);
    const status = el("p", "doc-meta");
    const hint = el("p", "doc-why", "إن كنت تثق بمصدر الملف يمكنك رفعه كما هو.");
    text.append(title);
    if (label) text.append(el("p", "doc-desc", label));
    text.append(bar, status, hint);
    const tools = el("div", "doc-tools");
    li.append(badge, text, tools);

    let shown = "";
    li.update = () => {
      status.textContent = statusText(upload);
      const failed = upload.state === "failed";
      bar.hidden = failed || upload.state === "done";
      bar.toggleAttribute("data-indeterminate", upload.state === "waiting" || upload.state === "verifying");
      const percent = Math.floor(upload.progress * 100);
      fill.style.width = upload.state === "uploading" ? percent + "%" : "";
      if (upload.state === "uploading") bar.setAttribute("aria-valuenow", String(percent));
      else bar.removeAttribute("aria-valuenow");
      li.toggleAttribute("data-failed", failed);
      const kind = failed ? (upload.retryable ? "retry" : upload.waivable ? "waivable" : "failed") : upload.state === "done" ? "done" : "live";
      hint.hidden = kind !== "waivable";
      if (kind === shown) return;
      shown = kind;
      tools.replaceChildren();
      if (kind === "retry") tools.append(tool("إعادة المحاولة", "refresh", "", () => upload.start()));
      if (kind === "live") tools.append(tool("إلغاء الرفع", "x", "", () => upload.cancel()));
      if (kind === "waivable") {
        const anyway = el("button", "btn btn-sm btn-line", "ارفعه رغم ذلك");
        anyway.type = "button";
        anyway.addEventListener("click", () => upload.trust());
        tools.append(anyway);
      }
      if (failed) {
        tools.append(tool("إزالة", "trash", "", () => {
          upload.cancel();
          if (onDismiss) onDismiss();
        }));
      }
    };
    li.update();
    return li;
  };

  window.OHS = window.OHS || {};
  window.OHS.docUpload = { create, check, api, row, el, icon, tool, ltr, busy };
})();
