/*
 * Course files on the manage page: each [data-docs] element is one destination
 * (the course, a chapter or a lecture) and is rendered from the admin API, so
 * routine changes never reload the page.
 */
(function () {
  "use strict";

  const root = document.getElementById("documents-root");
  if (!root || !window.OHS || !window.OHS.docUpload) return;
  const { create, check, api, row, el, icon, tool, ltr } = window.OHS.docUpload;
  const { isZip, expand } = window.OHS.docZip;

  const courseId = root.getAttribute("data-course-id");
  const mounts = Array.from(root.querySelectorAll("[data-docs]"));
  const uploads = []; // {upload, key, element}
  const unpublishedByDefault = new Set(); // destinations where "publish" was unticked
  const messages = new Map(); // destination -> error text
  const successes = new Map(); // destination -> "uploaded" text
  const unpacking = new Map(); // destination -> archives being opened
  const announcer = el("p", "sr-only"); // upload results, for screen readers
  announcer.setAttribute("role", "status");
  announcer.setAttribute("aria-live", "polite");
  root.append(announcer);
  let data = null;
  let loadError = "";
  let editing = null; // {id, title, description}

  const keyOf = (chapterId, videoId) => (chapterId || "") + "/" + (videoId || "");
  const targetOf = (mount) => ({
    courseId,
    chapterId: mount.getAttribute("data-chapter") || null,
    videoId: mount.getAttribute("data-video") || null,
  });
  const mountKey = (mount) => keyOf(mount.getAttribute("data-chapter"), mount.getAttribute("data-video"));
  const docsAt = (key) => data.documents.filter((d) => keyOf(d.chapterId, d.videoId) === key);
  const lockedAt = ({ chapterId, videoId }) =>
    videoId ? data.locks.lectures[videoId] : chapterId ? data.locks.chapters[chapterId] : data.locks.course;

  /* ---------- loading ---------- */
  let loading = null;
  let again = false;
  const reload = () => {
    if (loading) {
      again = true;
      return loading;
    }
    loading = api("/admin/documents/course/" + courseId)
      .then(
        (body) => {
          data = body;
          loadError = "";
        },
        (error) => {
          loadError = error.message;
        },
      )
      .then(() => {
        loading = null;
        if (again) {
          again = false;
          return reload();
        }
        renderAll();
      });
    return loading;
  };

  /** Runs a change, shows its error where it happened, and refreshes. */
  const change = async (mount, request) => {
    const key = mountKey(mount);
    messages.delete(key);
    successes.delete(key);
    mount.setAttribute("aria-busy", "true");
    try {
      await request();
    } catch (error) {
      messages.set(key, error.message);
    }
    mount.removeAttribute("aria-busy");
    await reload();
  };

  /* ---------- uploading ---------- */
  const addFiles = async (mount, chosen, replaced) => {
    // Read the list at once: a drop's FileList is emptied after the event.
    const files = Array.from(chosen);
    const key = mountKey(mount);
    let batches = [{ from: null, files, skipped: [], error: "" }];
    if (files.some((file) => isZip(file, data.limits))) {
      if (replaced) {
        messages.set(key, "للاستبدال اختر ملفاً واحداً غير مضغوط");
        return renderAll();
      }
      unpacking.set(key, (unpacking.get(key) || 0) + 1);
      announcer.textContent = "جارٍ فك الضغط";
      renderAll();
      batches = await expand(files, data.limits);
      if (unpacking.get(key) > 1) unpacking.set(key, unpacking.get(key) - 1);
      else unpacking.delete(key);
    }
    queue(mount, batches, replaced);
  };

  const queue = (mount, batches, replaced) => {
    const key = mountKey(mount);
    const target = targetOf(mount);
    const rules = data.limits;
    messages.delete(key);
    successes.delete(key);
    const current = docsAt(key);
    const pending = uploads.filter((u) => u.key === key && !u.upload.options.replaceId && u.upload.state !== "failed");
    // Records of uploads in progress are in both lists: count each file once.
    let count = current.filter((d) => !pending.some((u) => u.upload.documentId === d.id)).length + pending.length;
    const skipped = [];
    const accepted = [];
    for (const batch of batches) {
      if (batch.error) skipped.push(batch.from + ": " + batch.error);
      skipped.push(...batch.skipped.map((text) => batch.from + ": " + text));
      // An archive goes in whole or not at all, so it is never half uploaded by surprise.
      const room = rules.maxPerLecture - count - accepted.length;
      if (batch.from && target.videoId && batch.files.length > room) {
        skipped.push(batch.from + ": فيه " + batch.files.length + " ملفات ولا تتسع المحاضرة إلا لـ " + Math.max(0, room) + "، فلم يُرفع منه شيء");
        continue;
      }
      accepted.push(...batch.files);
    }

    for (const file of accepted) {
      let problem = check(file, rules);
      if (!problem && !replaced && target.videoId && count >= rules.maxPerLecture) {
        problem = "الحد الأقصى " + rules.maxPerLecture + " ملفات لكل محاضرة";
      }
      if (problem) {
        skipped.push(file.name + ": " + problem);
        continue;
      }
      const twin = !replaced && current.find((d) => d.originalName === file.name && d.size === file.size);
      if (twin && !window.confirm("يوجد ملف بالاسم والحجم نفسيهما («" + twin.title + "»). رفع «" + file.name + "» على أي حال؟")) {
        continue;
      }
      count += 1;
      const entry = { key };
      entry.upload = create({
        file,
        courseId,
        chapterId: target.chapterId,
        videoId: target.videoId,
        replaceId: replaced ? replaced.id : null,
        published: !unpublishedByDefault.has(key),
        onChange: (upload, progressOnly) => {
          if (entry.element) entry.element.update();
          if (progressOnly) return;
          if (upload.state === "done") {
            successes.set(key, "تم رفع «" + upload.name + "»");
            announcer.textContent = successes.get(key);
          }
          if (upload.state === "failed") announcer.textContent = "تعذّر رفع " + upload.name + ": " + upload.error;
          if (upload.state === "done" || upload.state === "cancelled") {
            uploads.splice(uploads.indexOf(entry), 1);
            reload();
          }
        },
      });
      entry.element = row(entry.upload, {
        label: replaced ? "استبدال «" + replaced.title + "»" : "",
        onDismiss: () => {
          if (uploads.includes(entry)) uploads.splice(uploads.indexOf(entry), 1);
          renderAll();
        },
      });
      uploads.push(entry);
      entry.upload.start();
    }
    if (skipped.length) messages.set(key, skipped.join(" · "));
    renderAll();
  };

  // The picker must be in the page until it answers: iPhone Safari can discard one that
  // is not, and then the chosen file never arrives.
  let picker = null;
  const pickFiles = (mount, replaced) => {
    if (picker) picker.remove(); // a cancelled picker says nothing, so it is cleared here
    const input = el("input", "sr-only");
    picker = input;
    input.type = "file";
    input.accept = replaced ? data.limits.accept.replace(/,\.zip\b/, "") : data.limits.accept;
    input.multiple = !replaced;
    input.tabIndex = -1;
    input.setAttribute("aria-hidden", "true");
    input.addEventListener("change", () => {
      addFiles(mount, input.files, replaced);
      input.remove();
    });
    root.append(input);
    input.click();
  };

  /* ---------- rendering ---------- */
  const badge = (text, className, iconName) => {
    const node = el("span", "badge " + className);
    if (iconName) node.appendChild(icon(iconName, "i-sm"));
    node.append(text);
    return node;
  };

  const editForm = (mount, doc) => {
    const form = el("form", "doc-edit");
    const title = el("input", "input");
    title.value = editing.title;
    title.maxLength = 160;
    title.required = true;
    title.dataset.key = doc.id + ":title";
    title.setAttribute("aria-label", "عنوان الملف");
    title.addEventListener("input", () => { editing.title = title.value; });
    const description = el("textarea", "textarea");
    description.value = editing.description;
    description.maxLength = 500;
    description.rows = 2;
    description.placeholder = "وصف اختياري";
    description.dataset.key = doc.id + ":description";
    description.setAttribute("aria-label", "وصف الملف");
    description.addEventListener("input", () => { editing.description = description.value; });
    const actions = el("div", "cluster");
    const save = el("button", "btn btn-sm", "حفظ");
    save.type = "submit";
    save.dataset.key = doc.id + ":save";
    const cancel = el("button", "btn btn-sm btn-line", "إلغاء");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      editing = null;
      renderAll();
    });
    actions.append(save, cancel);
    form.append(title, description, actions);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const values = { title: editing.title, description: editing.description, revision: editing.revision };
      editing = null;
      change(mount, () => api("/admin/documents/" + doc.id + "/update", values));
    });
    return form;
  };

  const docRow = (mount, doc, index, docs) => {
    const li = el("li", "doc doc-admin");
    const mark = el("span", "doc-icon");
    mark.setAttribute("data-kind", doc.kind);
    mark.appendChild(icon(doc.kind === "file" || !doc.kind ? "file" : "file-" + doc.kind, "i-lg"));
    const text = el("div", "doc-text");
    const title = el("p", "doc-title");
    title.appendChild(el("bdi", "", doc.title));
    const meta = el("p", "doc-meta");
    meta.append(el("span", "num", doc.ext.toUpperCase()), el("span", "", "·"), el("span", "num", doc.sizeLabel));
    if (doc.originalName) meta.append(el("span", "", "·"), el("bdi", "", doc.originalName));
    text.append(title, meta);
    if (doc.description) {
      const description = el("p", "doc-desc");
      description.appendChild(el("bdi", "", doc.description));
      text.append(description);
    }
    const flags = el("p", "doc-flags");
    if (doc.status !== "ready") flags.append(badge(doc.status === "processing" ? "قيد الفحص" : "لم يكتمل رفعه", "badge-warn", "alert"));
    if (!doc.published) flags.append(badge("مخفي عن الطلاب", "", "eye-off"));
    if (doc.locked) flags.append(badge("مقفل", "badge-warn", "lock"));
    if (flags.children.length) text.append(flags);

    const tools = el("div", "doc-tools");
    const update = (changes) => () =>
      change(mount, () => api("/admin/documents/" + doc.id + "/update", Object.assign({ revision: doc.revision }, changes)));
    const move = (delta) => () => {
      const ids = docs.map((d) => d.id);
      ids.splice(index, 1);
      ids.splice(index + delta, 0, doc.id);
      change(mount, () => api("/admin/documents/reorder", Object.assign({ ids }, targetOf(mount))));
    };
    const remove = () => {
      if (!window.confirm("حذف «" + doc.title + "»؟ لا يمكن التراجع عن هذا الإجراء.")) return;
      change(mount, () => api("/admin/documents/" + doc.id + "/delete", {}));
    };

    if (doc.status === "ready") {
      const up = tool("تقديم «" + doc.title + "»", "arrow-up", doc.id + ":up", move(-1));
      up.disabled = index === 0;
      const down = tool("تأخير «" + doc.title + "»", "arrow-down", doc.id + ":down", move(1));
      down.disabled = index === docs.length - 1;
      const lock = tool(doc.locked ? "فتح قفل الملف" : "قفل الملف", doc.locked ? "lock" : "unlock", doc.id + ":lock", update({ locked: !doc.locked }));
      lock.setAttribute("aria-pressed", String(doc.locked));
      const show = tool(doc.published ? "إخفاء عن الطلاب" : "إظهار للطلاب", doc.published ? "eye" : "eye-off", doc.id + ":publish", update({ published: !doc.published }));
      show.setAttribute("aria-pressed", String(!doc.published));
      const edit = tool("تعديل العنوان والوصف", "edit", doc.id + ":edit", () => {
        editing = { id: doc.id, title: doc.title, description: doc.description, revision: doc.revision };
        renderAll();
        const field = root.querySelector('[data-key="' + doc.id + ':title"]');
        if (field) field.focus();
      });
      const replace = tool("استبدال الملف", "refresh", doc.id + ":replace", () => pickFiles(mount, doc));
      const preview = el("a", "doc-tool");
      preview.href = "/documents/" + doc.id + "/content";
      preview.setAttribute("download", "");
      preview.setAttribute("aria-label", "تنزيل للمعاينة");
      preview.title = "تنزيل للمعاينة";
      preview.appendChild(icon("download"));
      tools.append(up, down, lock, show, edit, replace, preview);
    }
    const trash = tool("حذف «" + doc.title + "»", "trash", doc.id + ":delete", remove);
    trash.classList.add("is-danger");
    tools.append(trash);

    li.append(mark, text, tools);
    if (editing && editing.id === doc.id) li.append(editForm(mount, doc));
    return li;
  };

  const render = (mount) => {
    const key = mountKey(mount);
    const target = targetOf(mount);
    const label = mount.getAttribute("data-label");
    const content = [];

    if (loadError) {
      const problem = el("p", "doc-error", "تعذّر تحميل الملفات: " + loadError + " ");
      const retry = el("button", "link", "إعادة المحاولة");
      retry.type = "button";
      retry.addEventListener("click", reload);
      problem.append(retry);
      mount.replaceChildren(problem);
      return;
    }

    const mine = uploads.filter((u) => u.key === key);
    const inFlight = new Set(mine.map((u) => u.upload.documentId).filter(Boolean));
    const docs = docsAt(key).filter((d) => !inFlight.has(d.id));
    const locked = !!lockedAt(target);

    const head = el("div", "docman-head");
    const count = docs.length + mine.filter((u) => !u.upload.options.replaceId && u.upload.state !== "failed").length;
    const name = el("p", "label", "ملفات " + label + " ");
    name.append(el("span", "num faint", target.videoId ? "(" + count + "/" + data.limits.maxPerLecture + ")" : "(" + count + ")"));
    const toggle = el("label", "check");
    const box = el("input", "switch");
    box.type = "checkbox";
    box.checked = locked;
    box.dataset.key = key + ":lockall";
    box.addEventListener("change", () =>
      change(mount, () => api("/admin/documents/locks", Object.assign({ locked: box.checked }, target))));
    toggle.append(box, " قفل ملفات " + label);
    head.append(name, toggle);
    content.push(head);

    if (locked) {
      content.push(el("p", "doc-why", target.videoId || target.chapterId
        ? "كل ملفات " + label + " مقفلة على الطلاب. القفل يخص الملفات ولا يوقف مشاهدة الفيديو."
        : "كل ملفات الدورة (بما فيها ملفات الفصول والمحاضرات) مقفلة على الطلاب. القفل لا يوقف مشاهدة الفيديو."));
    }
    if (messages.has(key)) {
      const problem = el("p", "doc-error", messages.get(key));
      problem.setAttribute("role", "alert");
      content.push(problem);
    }

    if (successes.has(key)) content.push(el("p", "doc-ok", successes.get(key)));
    if (unpacking.has(key)) content.push(el("p", "doc-why", "جارٍ فك الضغط…"));

    if (docs.length || mine.length) {
      const list = el("ul", "docs");
      docs.forEach((doc, index) => list.append(docRow(mount, doc, index, docs)));
      mine.forEach((u) => list.append(u.element));
      content.push(list);
    }

    if (data.uploadsDisabledReason) {
      content.push(el("p", "doc-why", data.uploadsDisabledReason));
    } else {
      const full = target.videoId && count >= data.limits.maxPerLecture;
      const drop = el("div", "dropzone");
      const add = el("button", "btn btn-sm btn-quiet");
      add.type = "button";
      add.dataset.key = key + ":add";
      add.disabled = !!full;
      add.append(icon("plus"), "إضافة ملفات");
      add.addEventListener("click", () => pickFiles(mount));
      const hint = el("span", "hint", full
        ? "بلغت المحاضرة الحد الأقصى."
        : "أو اسحبها إلى هنا · حتى " + ltr(data.limits.maxLabel) + " للملف" + (data.limits.zip ? " · ملفات ZIP تُفك تلقائياً" : ""));
      const publish = el("label", "check small");
      const tick = el("input");
      tick.type = "checkbox";
      tick.checked = !unpublishedByDefault.has(key);
      tick.dataset.key = key + ":publishdefault";
      tick.addEventListener("change", () => unpublishedByDefault[tick.checked ? "delete" : "add"](key));
      publish.append(tick, " نشر للطلاب فور اكتمال الرفع");
      drop.append(add, hint, publish);
      content.push(drop);
    }
    mount.replaceChildren(...content);

    const summary = mount.closest("details") && mount.closest("details").querySelector("[data-docs-summary]");
    if (summary) {
      summary.textContent = "ملفات المحاضرة (" + count + "/" + data.limits.maxPerLecture + ")" + (locked ? " · مقفلة" : "");
    }
  };

  function renderAll() {
    if (!data && !loadError) return;
    const active = document.activeElement;
    const focusKey = active && root.contains(active) ? active.dataset.key : null;
    mounts.forEach(render);
    if (focusKey) {
      const next = root.querySelector('[data-key="' + focusKey + '"]');
      if (next && !next.disabled) next.focus();
    }
  }

  /* ---------- drag and drop ---------- */
  const holdsFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  mounts.forEach((mount) => {
    mount.addEventListener("dragover", (e) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      mount.setAttribute("data-dragover", "");
    });
    mount.addEventListener("dragleave", (e) => {
      if (!mount.contains(e.relatedTarget)) mount.removeAttribute("data-dragover");
    });
    mount.addEventListener("drop", (e) => {
      mount.removeAttribute("data-dragover");
      if (!holdsFiles(e)) return;
      e.preventDefault();
      if (data && !data.uploadsDisabledReason) addFiles(mount, e.dataTransfer.files);
    });
    const details = mount.closest("details");
    if (details) details.addEventListener("dragenter", (e) => { if (holdsFiles(e)) details.open = true; });
  });
  // A file dropped beside a destination must not replace the page with that file.
  ["dragover", "drop"].forEach((type) =>
    window.addEventListener(type, (e) => {
      if (holdsFiles(e) && !e.defaultPrevented) e.preventDefault();
    }));

  reload();
})();
