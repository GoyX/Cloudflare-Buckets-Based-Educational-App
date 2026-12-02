/* "Manage course" page: single-video upload to R2, then enable the submit button. */
(() => {
  "use strict";
  const folderInput = document.getElementById("videoFolderInput");
  if (!folderInput) return;
  const submitBtn = document.getElementById("addVideoSubmitBtn");
  const statusEl = document.getElementById("uploadStatus");
  const form = document.getElementById("addVideoForm");

  folderInput.addEventListener("change", async () => {
    submitBtn.disabled = true;
    statusEl.textContent = "جاري الرفع...";
    statusEl.className = "text-sm text-white/60";
    try {
      const manifest = await uploadEncodedVideo(folderInput.files, { onProgress: (done, total) => { statusEl.textContent = `جاري الرفع... (${done}/${total})`; } });
      form.videoId.value = manifest.videoId;
      form.keyHex.value = manifest.keyHex;
      form.durationSeconds.value = manifest.durationSeconds || 0;
      form.qualitiesJson.value = JSON.stringify(manifest.qualities);
      if (!form.videoTitle.value && manifest.title) form.videoTitle.value = manifest.title;
      statusEl.textContent = "تم الرفع بنجاح ✓";
      statusEl.className = "text-sm text-success";
      submitBtn.disabled = false;
    } catch (err) {
      statusEl.textContent = `خطأ: ${err.message}`;
      statusEl.className = "text-sm text-error";
      submitBtn.disabled = true;
    }
  });
})();
