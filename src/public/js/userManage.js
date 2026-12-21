function showCopiedSnackbar() {
  const snackbar = document.getElementById("copied-snackbar");
  if (!snackbar) return;
  snackbar.classList.add("is-on");
  clearTimeout(snackbar._hideTimer);
  snackbar._hideTimer = setTimeout(() => snackbar.classList.remove("is-on"), 1800);
}

function copyToClipboard() {
  const el = document.getElementById("user-id");
  if (!el) return;
  const text = el.innerText.trim();
  const done = () => showCopiedSnackbar();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

// Older in-app browsers (and non-HTTPS pages) have no async clipboard API.
function fallbackCopy(text, done) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
    done();
  } catch (e) {
    /* nothing more we can do */
  }
  document.body.removeChild(area);
}

// Replaces the inline onclick="copyToClipboard()" attributes (blocked by the CSP).
document.addEventListener("click", (event) => {
  if (event.target.closest && event.target.closest("[data-copy-user-id]")) copyToClipboard();
});
