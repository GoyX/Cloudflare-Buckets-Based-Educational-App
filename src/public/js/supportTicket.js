/* Extracted verbatim from an inline <script> in views/supportTicket.ejs so the CSP can forbid inline scripts. */
document.getElementById("copy-report").addEventListener("click", function () {
  var text = document.getElementById("report-text").value;
  var done = function () { showCopiedSnackbar(); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
  } else {
    fallbackCopy(text, done);
  }
});
