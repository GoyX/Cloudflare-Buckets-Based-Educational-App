/* "Add course" page: dynamic chapters/videos + direct-to-R2 upload. Vanilla port of the
 * former inline jQuery block (CSP: no inline scripts, no jQuery). All text is inserted with
 * textContent / form-control values, never as HTML. */
(() => {
  "use strict";
  const container = document.getElementById("chaptersContainer");
  const addChapterBtn = document.getElementById("addChapter");
  if (!container || !addChapterBtn) return;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const input = (attrs) => Object.assign(el("input"), attrs);
  const icon = (cls) => el("i", cls);
  const chapters = () => [...container.querySelectorAll(":scope > .chapter")];

  const renumber = () => chapters().forEach((chapter, i) => {
    chapter.querySelector(".chapter-heading").textContent = `الفصل ${i + 1}`;
    chapter.className = chapter.className.split(/\s+/).filter((c) => !/^chapter-\d+$/.test(c)).concat(`chapter-${i}`).join(" ");
    chapter.querySelector(".addVideo").dataset.idx = i;
    chapter.querySelectorAll('input[name="videoChapter"]').forEach((h) => { h.value = i; });
  });

  const buildChapter = (idx) => {
    const card = el("div", `chapter chapter-${idx} card bg-base-200/30 border border-neutral-600`);
    const body = el("div", "card-body gap-3");
    const head = el("div", "flex items-center justify-between");
    head.append(el("h3", "chapter-heading text-white text-sm font-medium", `الفصل ${idx + 1}`));
    const remove = el("button", "removeChapter btn btn-text btn-circle btn-xs");
    remove.type = "button";
    remove.setAttribute("aria-label", "حذف الفصل");
    remove.append(icon("fi fi-sr-cross text-xs"));
    head.append(remove);
    const add = el("button", "addVideo btn btn-soft btn-primary btn-sm self-start", "إضافة فيديو ");
    add.type = "button";
    add.dataset.idx = idx;
    add.append(icon("fi fi-sr-plus text-xs"));
    body.append(head, input({ type: "text", name: "chapterTitle", placeholder: "عنوان الفصل", className: "input", required: true }), el("div", "videosContainer flex flex-col gap-3"), add);
    card.append(body);
    return card;
  };

  const buildVideo = (chIdx) => {
    const row = el("div", "input-con video-field bg-blur border border-neutral-600 rounded-box p-3 flex flex-col gap-2");
    const folder = input({ type: "file", className: "videoFolderInput input input-sm", multiple: true, required: true });
    folder.setAttribute("webkitdirectory", "");
    folder.setAttribute("directory", "");
    const remove = el("button", "removeVideo btn btn-text btn-error btn-xs self-start", "إزالة الفيديو");
    remove.type = "button";
    row.append(
      input({ type: "text", name: "videoTitle", placeholder: "عنوان الفيديو", className: "input input-sm", required: true }),
      el("span", "text-white/40 text-xs", "مجلد الفيديو المُرمّز (ناتج سكربت الترميز)"),
      folder,
      input({ type: "hidden", name: "videoId" }), input({ type: "hidden", name: "keyHex" }),
      input({ type: "hidden", name: "durationSeconds" }), input({ type: "hidden", name: "qualitiesJson" }),
      el("span", "upload-status text-xs text-white/60"),
      input({ type: "hidden", name: "videoChapter", value: chIdx }),
      remove,
    );
    return row;
  };

  addChapterBtn.addEventListener("click", () => container.append(buildChapter(chapters().length)));

  container.addEventListener("click", (e) => {
    const add = e.target.closest(".addVideo");
    if (add) return add.parentElement.querySelector(".videosContainer").append(buildVideo(add.dataset.idx));
    const removeChapter = e.target.closest(".removeChapter");
    if (removeChapter) { removeChapter.closest(".chapter").remove(); return renumber(); }
    const removeVideo = e.target.closest(".removeVideo");
    if (removeVideo) removeVideo.closest(".video-field").remove();
  });

  container.addEventListener("change", async (e) => {
    if (!e.target.classList.contains("videoFolderInput")) return;
    const row = e.target.closest(".video-field");
    const status = row.querySelector(".upload-status");
    const field = (name) => row.querySelector(`input[name="${name}"]`);
    const setStatus = (text, tone) => { status.textContent = text; status.className = `upload-status text-xs ${tone}`; };
    setStatus("جاري الرفع...", "text-white/60");
    try {
      const manifest = await uploadEncodedVideo(e.target.files, { onProgress: (done, total) => setStatus(`جاري الرفع... (${done}/${total})`, "text-white/60") });
      field("videoId").value = manifest.videoId;
      field("keyHex").value = manifest.keyHex;
      field("durationSeconds").value = manifest.durationSeconds || 0;
      field("qualitiesJson").value = JSON.stringify(manifest.qualities);
      setStatus("تم الرفع ✓", "text-success");
      if (!field("videoTitle").value && manifest.title) field("videoTitle").value = manifest.title;
    } catch (err) {
      setStatus(`خطأ: ${err.message}`, "text-error");
    }
  });

  document.querySelector("form[action='/admin/add-course']").addEventListener("submit", (e) => {
    if ([...container.querySelectorAll(".video-field")].some((row) => !row.querySelector('input[name="videoId"]').value)) {
      e.preventDefault();
      alert("يرجى الانتظار حتى اكتمال رفع جميع الفيديوهات قبل الحفظ.");
    }
  });
})();
