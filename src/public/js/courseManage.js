/* Extracted verbatim from an inline <script> in views/courseManage.ejs so the CSP can forbid inline scripts. */
(function () {
  var folderInput = document.getElementById("videoFolderInput");
  if (!folderInput) return;

  var submitBtn = document.getElementById("addVideoSubmitBtn");
  var statusEl = document.getElementById("uploadStatus");
  var form = document.getElementById("addVideoForm");
  var setStatus = function (text, kind) {
    statusEl.textContent = text;
    statusEl.className = "upload-status" + (kind ? " is-" + kind : "");
  };

  folderInput.addEventListener("change", async function () {
    submitBtn.disabled = true;
    setStatus("جاري الرفع...", "");
    try {
      var manifest = await uploadEncodedVideo(folderInput.files, {
        onProgress: function (done, total) {
          setStatus("جاري الرفع... (" + done + "/" + total + ")", "");
        },
      });
      form.videoId.value = manifest.videoId;
      form.keyHex.value = manifest.keyHex;
      form.durationSeconds.value = manifest.durationSeconds || 0;
      form.qualitiesJson.value = JSON.stringify(manifest.qualities);
      if (!form.videoTitle.value && manifest.title) {
        form.videoTitle.value = manifest.title;
      }
      setStatus("تم الرفع بنجاح. يمكنك الآن إضافة الفيديو.", "ok");
      submitBtn.disabled = false;
    } catch (err) {
      setStatus("تعذّر الرفع: " + err.message, "error");
      submitBtn.disabled = true;
    }
  });
})();
