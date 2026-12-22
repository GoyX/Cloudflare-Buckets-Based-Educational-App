/*
 * Attaching files while creating a course, chapter or lecture. Forms marked
 * data-doc-form submit normally unless files were chosen. With files, the form
 * is sent with fetch to get the new ids back, then the files are uploaded to
 * them and the manage page opens.
 */
(function () {
  "use strict";

  const holder = document.getElementById("doc-rules");
  if (!holder || !window.OHS || !window.OHS.docUpload || !window.fetch) return;
  const rules = JSON.parse(holder.getAttribute("data-rules"));
  const { create, check, row, el, icon } = window.OHS.docUpload;
  const { isZip, expand } = window.OHS.docZip;

  const inputs = (scope, kind) => Array.from(scope.querySelectorAll('input[data-doc-input="' + kind + '"]'));
  const opened = new WeakMap(); // input holding a ZIP -> {done, files, skipped, error, list}
  const filesOf = (scope, kind) =>
    inputs(scope, kind).flatMap((input) => (opened.has(input) ? opened.get(input).files : Array.from(input.files)));

  /** Unpacks a chosen ZIP straight away and lists what will be uploaded. */
  const open = (input) => {
    const previous = opened.get(input);
    if (previous) previous.list.remove();
    opened.delete(input);
    const chosen = Array.from(input.files);
    if (!chosen.some((file) => isZip(file, rules))) return;

    const state = { files: [], skipped: [], error: "", list: el("ul", "docs doc-zip") };
    state.list.setAttribute("aria-live", "polite");
    state.list.append(el("li", "doc-why", "جارٍ فك الضغط…"));
    input.after(state.list);
    opened.set(input, state);
    state.done = expand(chosen, rules).then((batches) => {
      state.files = batches.flatMap((batch) => batch.files);
      state.error = batches.filter((b) => b.error).map((b) => b.from + ": " + b.error).join(" · ");
      state.skipped = batches.flatMap((b) => b.skipped.map((text) => b.from + ": " + text));
      state.list.replaceChildren(
        ...state.files.map((file) => {
          const item = el("li", "doc-zip-file");
          item.append(icon("file"), el("bdi", "", file.name));
          return item;
        }),
        ...state.skipped.map((text) => el("li", "doc-why", text)),
      );
      if (state.error) state.list.append(el("li", "doc-error", state.error));
    });
  };
  document.addEventListener("change", (e) => {
    if (e.target.matches && e.target.matches("input[data-doc-input]")) open(e.target);
  });

  /** Every chosen group of files, with a way to find its destination id later. */
  const collect = (form) => {
    const type = form.getAttribute("data-doc-form");
    const groups = [];
    const add = (files, label, place) => {
      if (files.length) groups.push({ files, label, place });
    };
    if (type === "course") {
      add(filesOf(form, "course"), "ملفات الدورة", (ids) => ({ courseId: ids.courseId }));
      form.querySelectorAll("#chaptersContainer > .chapter").forEach((block, i) => {
        add(filesOf(block, "chapter"), "ملفات الفصل " + (i + 1), (ids) =>
          ids.chapters[i] && { courseId: ids.courseId, chapterId: ids.chapters[i].id });
        block.querySelectorAll(".video-field").forEach((video, j) => {
          add(filesOf(video, "video"), "محاضرة " + (j + 1) + " في الفصل " + (i + 1), (ids) =>
            ids.chapters[i] && ids.chapters[i].videos[j] &&
            { courseId: ids.courseId, chapterId: ids.chapters[i].id, videoId: ids.chapters[i].videos[j] });
        });
      });
    } else {
      add(filesOf(form, type), type === "chapter" ? "ملفات الفصل" : "ملفات المحاضرة", (ids) =>
        ({ courseId: ids.courseId, chapterId: ids.chapterId, videoId: ids.videoId }));
    }
    return groups;
  };

  /** Catch what would be refused anyway, before anything is created. */
  const problemsIn = (groups) => {
    const problems = [];
    groups.forEach((group) => {
      const isLecture = group.files.length && /محاضر/.test(group.label);
      if (isLecture && group.files.length > rules.maxPerLecture) {
        problems.push(group.label + ": الحد الأقصى " + rules.maxPerLecture + " ملفات لكل محاضرة");
      }
      group.files.forEach((file) => {
        const problem = check(file, rules);
        if (problem) problems.push(file.name + ": " + problem);
      });
    });
    return problems;
  };

  const notice = (form, text) => {
    let box = form.querySelector("[data-doc-notice]");
    if (!box) {
      box = el("p", "doc-error");
      box.setAttribute("data-doc-notice", "");
      box.setAttribute("role", "alert");
      form.append(box);
    }
    box.textContent = text;
    box.hidden = !text;
    if (text) box.scrollIntoView({ block: "nearest" });
  };

  const uploadAll = (form, groups, ids, skipped) => {
    const panel = el("section", "panel stack doc-progress");
    panel.append(el("h2", "panel-title", "رفع الملفات"));
    const note = el("p", "muted small", "تم الحفظ. أبقِ هذه الصفحة مفتوحة حتى يكتمل الرفع.");
    note.setAttribute("role", "status");
    const list = el("ul", "docs");
    const next = el("a", "btn btn-line", "المتابعة إلى إدارة الدورة");
    next.href = "/manage/" + ids.courseId;
    panel.append(note, list, next);
    form.after(panel);
    panel.scrollIntoView({ block: "start" });

    skipped.forEach((text) => list.append(el("li", "doc-why", text)));
    const open = new Set();
    let failed = 0;
    const settle = () => {
      failed = Array.from(open).filter((u) => u.state === "failed").length;
      if (!open.size && !skipped.length) window.location.assign(next.href);
      else if (!open.size) note.textContent = "اكتمل الرفع. لم تُرفع بعض محتويات الملف المضغوط.";
      else if (failed) note.textContent = "تعذّر رفع " + failed + " من الملفات. أعد المحاولة، أو تابع وأضفها لاحقاً.";
    };

    groups.forEach((group) => {
      const place = group.place(ids);
      group.files.forEach((file) => {
        if (!place) {
          list.append(el("li", "doc-error", file.name + ": لم تُنشأ وجهة هذا الملف"));
          return;
        }
        let element = null;
        const upload = create(Object.assign({ file }, place, {
          onChange: (u, progressOnly) => {
            if (element) element.update();
            if (progressOnly) return;
            if (u.state === "done") {
              open.delete(u);
              element.remove();
              settle();
            } else if (u.state === "cancelled") {
              open.delete(u);
              element.remove();
              settle();
            } else if (u.state === "failed") settle();
          },
        }));
        element = row(upload, { label: group.label });
        open.add(upload);
        list.append(element);
        upload.start();
      });
    });
  };

  // On the document so that the form's own submit handlers have already run.
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    if (e.defaultPrevented || !form.hasAttribute || !form.hasAttribute("data-doc-form")) return;
    if (form.hasAttribute("data-doc-sent")) return void e.preventDefault();
    const chosen = Array.from(form.querySelectorAll("input[data-doc-input]")).filter((input) => input.files.length);
    if (!chosen.length) return; // the ordinary submit

    e.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    form.setAttribute("data-doc-sent", ""); // a second submit would create a second copy
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    const release = (message) => {
      form.removeAttribute("data-doc-sent");
      button.disabled = false;
      button.removeAttribute("aria-busy");
      notice(form, message);
    };
    notice(form, "");

    const archives = chosen.map((input) => opened.get(input)).filter(Boolean);
    await Promise.all(archives.map((state) => state.done));
    const groups = collect(form);
    const problems = archives.map((state) => state.error).filter(Boolean).concat(problemsIn(groups));
    if (problems.length || !groups.length) return release(problems.join(" · ") || "لا توجد ملفات لرفعها");

    let ids;
    try {
      const data = new FormData(form);
      const res = await fetch(form.getAttribute("action"), {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        body: form.enctype === "multipart/form-data" ? data : new URLSearchParams(data),
      });
      ids = await res.json();
      if (!res.ok || !ids.courseId) return release(ids.error || "تعذّر الحفظ");
    } catch (error) {
      return release("تعذّر تأكيد الحفظ. افتح صفحة إدارة الدورة للتحقق قبل المحاولة مجدداً.");
    }
    button.removeAttribute("aria-busy");
    form.querySelectorAll("input, textarea, select, button").forEach((control) => {
      control.disabled = true;
    });
    uploadAll(form, groups, ids, archives.flatMap((state) => state.skipped));
  });
})();
