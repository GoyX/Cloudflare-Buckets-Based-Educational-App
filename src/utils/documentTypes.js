/**
 * The one place that says which files may be attached to a course.
 * To add a format, add an entry here; `check` picks the content inspection in
 * documentInspector.js. Never add anything a browser would render or execute
 * (html, svg, scripts, installers).
 */
const { getConfig } = require("../config");

// A product rule, enforced by numbered slots and a unique database index.
const MAX_PER_LECTURE = 10;

const OOXML = "application/vnd.openxmlformats-officedocument";
const ODF = "application/vnd.oasis.opendocument";

const TYPES = Object.freeze({
  pdf: { mime: "application/pdf", kind: "pdf", check: "pdf" },
  doc: { mime: "application/msword", kind: "word", check: "ole", stream: "WordDocument" },
  docx: { mime: `${OOXML}.wordprocessingml.document`, kind: "word", check: "ooxml", part: "word/document.xml" },
  ppt: { mime: "application/vnd.ms-powerpoint", kind: "slides", check: "ole", stream: "PowerPoint Document" },
  pptx: { mime: `${OOXML}.presentationml.presentation`, kind: "slides", check: "ooxml", part: "ppt/presentation.xml" },
  xls: { mime: "application/vnd.ms-excel", kind: "sheet", check: "ole", stream: "Workbook", altStream: "Book" },
  xlsx: { mime: `${OOXML}.spreadsheetml.sheet`, kind: "sheet", check: "ooxml", part: "xl/workbook.xml" },
  odt: { mime: `${ODF}.text`, kind: "word", check: "odf" },
  odp: { mime: `${ODF}.presentation`, kind: "slides", check: "odf" },
  ods: { mime: `${ODF}.spreadsheet`, kind: "sheet", check: "odf" },
  rtf: { mime: "application/rtf", kind: "word", check: "rtf" },
  txt: { mime: "text/plain", kind: "text", check: "text" },
  csv: { mime: "text/csv", kind: "sheet", check: "text" },
  zip: { mime: "application/zip", kind: "zip", check: "zip" },
});

// What a ZIP attachment may contain. An allow-list: programs, scripts, HTML, SVG and
// nested archives are refused without having to name every dangerous extension.
const ZIP_EXTRA_ENTRIES = Object.freeze(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "dcm", "mp3", "m4a", "wav", "mp4", "md"]);

const isEnabled = (ext) =>
  Object.prototype.hasOwnProperty.call(TYPES, ext) && !getConfig().documents.disabledTypes.includes(ext);

const enabledExtensions = () => Object.keys(TYPES).filter(isEnabled);

/** Lower-cased last extension of a file name, or "". */
const extensionOf = (name) => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
};

const getType = (ext) => (isEnabled(ext) ? TYPES[ext] : null);

// Control characters and bidirectional overrides (used to disguise "gpj.exe" as "exe.jpg").
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Plain single-line text for titles and descriptions. */
const cleanText = (value, max) =>
  String(value == null ? "" : value).replace(UNSAFE_TEXT, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A name that is safe to offer for saving: no paths, no reserved characters. */
const safeFileName = (value, max = 120) =>
  cleanText(value, 400)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/^[.\s-]+/, "")
    .slice(0, max)
    .trim() || "file";

/** What the student's browser saves: the display title plus the real extension. */
const downloadName = (doc) => {
  const base = safeFileName(doc.title);
  return base.toLowerCase().endsWith(`.${doc.ext}`) ? base : `${base}.${doc.ext}`;
};

/** RFC 6266 attachment header; header injection is impossible after safeFileName. */
const contentDisposition = (name) => {
  const wellFormed = String(name).toWellFormed();
  const ascii = wellFormed.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%;]/g, "_");
  const utf8 = encodeURIComponent(wellFormed).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
};

const ICONS = Object.freeze({ pdf: "file-pdf", word: "file-word", slides: "file-slides", sheet: "file-sheet", text: "file-text", zip: "file-zip" });
/** Sprite id (partials/icons.ejs) for a document kind. */
const iconFor = (kind) => ICONS[kind] || "file";

const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

module.exports = {
  MAX_PER_LECTURE,
  TYPES,
  ZIP_EXTRA_ENTRIES,
  isEnabled,
  enabledExtensions,
  extensionOf,
  getType,
  cleanText,
  safeFileName,
  downloadName,
  contentDisposition,
  formatBytes,
  iconFor,
};
