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

  const inputs = (scope, kind) => Array.from(scope.querySelectorAll('input[data-doc-input="' + kind + '"]'));
  const filesOf = (scope, kind) => inputs(scope, kind).flatMap((input) => Array.from(input.files));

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

  const uploadAll = (form, groups, ids) => {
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

    const open = new Set();
    let failed = 0;
    const settle = () => {
      failed = Array.from(open).filter((u) => u.state === "failed").length;
      if (!open.size) window.location.assign(next.href);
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
    const groups = collect(form);
    if (!groups.length) return; // the ordinary submit

    e.preventDefault();
    const problems = problemsIn(groups);
    if (problems.length) return notice(form, problems.join(" · "));
    notice(form, "");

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
    uploadAll(form, groups, ids);
  });
})();
