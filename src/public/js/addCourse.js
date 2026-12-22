/* Extracted verbatim from an inline <script> in views/addCourse.ejs so the CSP can forbid inline scripts. */
$(document).ready(function () {
  var ICON = function (name, cls) {
    return '<svg class="i ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  };

  // Optional attachments for the chapter or lecture being described.
  var rulesEl = document.getElementById('doc-rules');
  var rules = rulesEl ? JSON.parse(rulesEl.getAttribute('data-rules')) : null;
  function docsField(kind, label) {
    if (!rules || rules.disabledReason) return '';
    return '  <div class="field"><span class="label">' + label + '</span><input type="file" class="input" multiple ' +
      'data-doc-input="' + kind + '" aria-label="' + label + '" accept="' + rules.accept + '"></div>';
  }

  function syncEmptyHint() {
    $('#chaptersEmpty').prop('hidden', $('#chaptersContainer > .chapter').length > 0);
  }

  function renumberChapters() {
    $('#chaptersContainer > .chapter').each(function (newIdx) {
      var $chapter = $(this);
      $chapter.find('.chapter-heading').first().text('الفصل ' + (newIdx + 1));

      var classes = ($chapter.attr('class') || '').split(/\s+/).filter(function (c) {
        return !/^chapter-\d+$/.test(c);
      });
      classes.push('chapter-' + newIdx);
      $chapter.attr('class', classes.join(' '));

      $chapter.find('.removeChapter').attr('data-idx', newIdx);
      $chapter.find('.addVideo').attr('data-idx', newIdx);
      $chapter.find('input[name="videoChapter"]').val(newIdx);
    });
    syncEmptyHint();
  }

  $('#addChapter').on('click', function () {
    var idx = $('#chaptersContainer > .chapter').length;
    var chapterHtml =
      '<div class="chapter chapter-' + idx + ' sub">' +
      '  <div class="subhead">' +
      '    <h3 class="chapter-heading" style="font-size:1rem">الفصل ' + (idx + 1) + '</h3>' +
      '    <button type="button" class="removeChapter btn btn-danger btn-sm" data-idx="' + idx + '">' + ICON('trash') + 'حذف الفصل</button>' +
      '  </div>' +
      '  <div class="field"><label>عنوان الفصل</label><input type="text" name="chapterTitle" class="input" required></div>' +
      docsField('chapter', 'ملفات الفصل (اختياري)') +
      '  <div class="videosContainer stack" style="gap:.75rem"></div>' +
      '  <button type="button" class="addVideo btn btn-quiet btn-sm" style="justify-self:start" data-idx="' + idx + '">' + ICON('plus') + 'إضافة فيديو</button>' +
      '</div>';
    $('#chaptersContainer').append(chapterHtml);
    syncEmptyHint();
  });

  $('#chaptersContainer').on('click', '.addVideo', function () {
    var chIdx = $(this).attr('data-idx');
    var videoHtml =
      '<div class="video-field sub" style="border-top-style:solid;border-top-color:var(--line)">' +
      '  <div class="field"><label>عنوان الفيديو</label><input type="text" name="videoTitle" class="input" required></div>' +
      '  <div class="field"><label>مجلد الفيديو المُرمّز</label><input type="file" class="videoFolderInput input" webkitdirectory directory multiple required></div>' +
      docsField('video', 'ملفات المحاضرة (اختياري)') +
      '  <input type="hidden" name="videoId">' +
      '  <input type="hidden" name="keyHex">' +
      '  <input type="hidden" name="durationSeconds">' +
      '  <input type="hidden" name="qualitiesJson">' +
      '  <input type="hidden" name="videoChapter" value="' + chIdx + '">' +
      '  <p class="upload-status" role="status"></p>' +
      '  <button type="button" class="removeVideo btn btn-danger btn-sm" style="justify-self:start">إزالة الفيديو</button>' +
      '</div>';
    $(this).siblings('.videosContainer').append(videoHtml);
  });

  $('#chaptersContainer').on('change', '.videoFolderInput', async function () {
    var $row = $(this).closest('.video-field');
    var $status = $row.find('.upload-status');
    var fileInput = this;
    var setStatus = function (text, kind) {
      $status.attr('class', 'upload-status' + (kind ? ' is-' + kind : '')).text(text);
    };
    setStatus('جاري الرفع...', '');
    try {
      var manifest = await uploadEncodedVideo(fileInput.files, {
        onProgress: function (done, total) {
          setStatus('جاري الرفع... (' + done + '/' + total + ')', '');
        },
      });
      $row.find('input[name="videoId"]').val(manifest.videoId);
      $row.find('input[name="keyHex"]').val(manifest.keyHex);
      $row.find('input[name="durationSeconds"]').val(manifest.durationSeconds || 0);
      $row.find('input[name="qualitiesJson"]').val(JSON.stringify(manifest.qualities));
      setStatus('تم الرفع بنجاح', 'ok');
      if (!$row.find('input[name="videoTitle"]').val() && manifest.title) {
        $row.find('input[name="videoTitle"]').val(manifest.title);
      }
    } catch (err) {
      setStatus('تعذّر الرفع: ' + err.message, 'error');
    }
  });

  $('#chaptersContainer').on('click', '.removeChapter', function () {
    $(this).closest('.chapter').remove();
    renumberChapters();
  });

  $('#chaptersContainer').on('click', '.removeVideo', function () {
    $(this).closest('.video-field').remove();
  });

  $('#courseForm').on('submit', function (e) {
    var missing = false;
    $('.video-field').each(function () {
      if (!$(this).find('input[name="videoId"]').val()) missing = true;
    });
    if (missing) {
      e.preventDefault();
      alert('انتظر حتى يكتمل رفع جميع الفيديوهات ثم احفظ الدورة.');
    }
  });
});
