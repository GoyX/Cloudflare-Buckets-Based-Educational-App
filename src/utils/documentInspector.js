/**
 * Content inspection for course documents. Extensions and browser MIME types are
 * claims; this checks the bytes. It works on a temporary file so memory stays flat.
 *
 * It is structural validation, NOT antivirus: it proves a file is the format it
 * says it is and refuses known-dangerous structures (macros, ActiveX, zip bombs,
 * path traversal, programs inside ZIPs). Malicious content that stays within a
 * valid format is the malware scanner's job (documentScanner.js).
 */
const fs = require("fs/promises");
const zlib = require("zlib");
const { HttpError } = require("./httpError.js");
const { TYPES, ZIP_EXTRA_ENTRIES, extensionOf, isEnabled } = require("./documentTypes.js");

const ZIP_LIMITS = Object.freeze({
  entries: 5000,
  directoryBytes: 10 * 1024 * 1024,
  uncompressedBytes: 1024 * 1024 * 1024,
  ratioFloorBytes: 50 * 1024 * 1024, // small archives may compress extremely well
  ratio: 100,
  xmlBytes: 2 * 1024 * 1024,
  relsBytes: 16 * 1024 * 1024, // all relationship parts of one Office file together
});

const MESSAGES = {
  signature: "محتوى الملف لا يطابق امتداده",
  macros: "الملفات التي تحتوي على ماكرو أو عناصر تنفيذية غير مسموح بها",
  corrupt: "الملف تالف أو غير مكتمل",
  encrypted: "لا يمكن فحص الملفات المحمية بكلمة مرور",
  bomb: "الملف المضغوط يتجاوز حدود الفحص الآمنة",
  path: "الملف المضغوط يحتوي على مسارات غير آمنة",
  zipEntry: "الملف المضغوط يحتوي على نوع ملف غير مسموح به",
  markup: "الملف النصي يحتوي على صفحة ويب أو سكربت",
  binary: "الملف ليس ملفاً نصياً",
};

const reject = (code, detail) => {
  const error = new HttpError(422, detail ? `${MESSAGES[code]}: ${detail}` : MESSAGES[code]);
  error.code = code;
  throw error;
};

const readAt = async (handle, position, length) => {
  const buffer = Buffer.alloc(Math.max(0, length));
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await handle.read(buffer, done, buffer.length - done, position + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return buffer.subarray(0, done);
};

/** Which of the byte patterns occur anywhere in the file (chunked, with overlap). */
const findPatterns = async (handle, size, patterns) => {
  const found = new Set();
  const overlap = Math.max(...patterns.map((p) => p.length)) - 1;
  const CHUNK = 1024 * 1024;
  for (let position = 0; position < size && found.size < patterns.length; position += CHUNK) {
    const buffer = await readAt(handle, position, Math.min(CHUNK + overlap, size - position));
    patterns.forEach((pattern, i) => {
      if (buffer.includes(pattern)) found.add(i);
    });
  }
  return found;
};

// ---------------------------------------------------------------- ZIP (also OOXML / ODF)
const readZip = async (handle, size) => {
  const tail = await readAt(handle, Math.max(0, size - 65557), Math.min(size, 65557));
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) reject("corrupt");
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (count > ZIP_LIMITS.entries || cdSize > ZIP_LIMITS.directoryBytes || cdOffset === 0xffffffff) reject("bomb");
  // Data before the archive (self-extracting programs, polyglots) shifts the directory.
  if (cdOffset + cdSize !== size - tail.length + eocd) reject("corrupt");
  if ((await readAt(handle, 0, 4)).toString("latin1") !== "PK\u0003\u0004") reject("signature");

  const directory = await readAt(handle, cdOffset, cdSize);
  const entries = [];
  const offsets = new Set();
  let cursor = 0;
  let compressed = 0;
  let uncompressed = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > directory.length || directory.readUInt32LE(cursor) !== 0x02014b50) reject("corrupt");
    const nameLength = directory.readUInt16LE(cursor + 28);
    const extraLength = directory.readUInt16LE(cursor + 30);
    const commentLength = directory.readUInt16LE(cursor + 32);
    const entry = {
      encrypted: (directory.readUInt16LE(cursor + 8) & 1) === 1,
      method: directory.readUInt16LE(cursor + 10),
      compressedSize: directory.readUInt32LE(cursor + 20),
      size: directory.readUInt32LE(cursor + 24),
      offset: directory.readUInt32LE(cursor + 42),
      name: directory.toString("utf8", cursor + 46, cursor + 46 + nameLength),
    };
    // Sizes of 0xFFFFFFFF point to ZIP64 fields, i.e. 4 GB+: far over every limit here.
    if (entry.size === 0xffffffff || entry.compressedSize === 0xffffffff) reject("bomb");
    const segments = entry.name.split("/");
    if (!entry.name || entry.name.startsWith("/") || /[\\\u0000]|^[A-Za-z]:/.test(entry.name) || segments.includes("..")) reject("path");
    if (entry.encrypted) reject("encrypted");
    if (offsets.has(entry.offset)) reject("bomb"); // overlapping entries
    offsets.add(entry.offset);
    compressed += entry.compressedSize;
    uncompressed += entry.size;
    entries.push(entry);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (compressed > size) reject("bomb");
  if (uncompressed > ZIP_LIMITS.uncompressedBytes) reject("bomb");
  if (uncompressed > ZIP_LIMITS.ratioFloorBytes && uncompressed / Math.max(1, compressed) > ZIP_LIMITS.ratio) reject("bomb");
  return entries;
};

/** XML as a parser would read it: UTF-8 or UTF-16, numeric character references resolved. */
const xmlText = (data) => {
  const bom = data.subarray(0, 2).toString("hex");
  let text = data.toString(bom === "fffe" ? "utf16le" : "utf8");
  if (bom === "feff") text = Buffer.from(data.subarray(0, data.length - (data.length % 2))).swap16().toString("utf16le");
  return text.replace(/&#(x[0-9a-f]+|\d+);/gi, (reference, code) => {
    const point = code[0] === "x" || code[0] === "X" ? parseInt(code.slice(1), 16) : Number(code);
    return point <= 0x10ffff ? String.fromCodePoint(point) : reference;
  });
};

// One <Relationship ...> tag. "<" cannot occur inside a tag, which keeps matching linear.
const RELATIONSHIP = /<(?:[\w.-]+:)?Relationship\b(?:[^<>"']|"[^<"]*"|'[^<']*')*>/g;

/** Does opening the document make Office fetch something from elsewhere and run it? */
const loadsRemoteContent = (tag) => {
  if (!/\sTargetMode\s*=\s*["']External["']/.test(tag)) return false; // hyperlinks etc. stay inside
  if (/\/attachedTemplate\s*["']/.test(tag)) return true;
  return /\/(oleObject|frame)\s*["']/.test(tag) && /\sTarget\s*=\s*["']\s*(https?:|ftp:|mhtml:|ms-[a-z-]+:|\\\\|\/\/)/i.test(tag);
};

/** Small XML parts only; inflation is capped so a lying size field cannot exhaust memory. */
const readEntry = async (handle, entry) => {
  if (entry.compressedSize > ZIP_LIMITS.xmlBytes) reject("bomb");
  const local = await readAt(handle, entry.offset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) reject("corrupt");
  const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const data = await readAt(handle, start, entry.compressedSize);
  if (entry.method === 0) return xmlText(data);
  if (entry.method !== 8) reject("corrupt");
  try {
    return xmlText(zlib.inflateRawSync(data, { maxOutputLength: ZIP_LIMITS.xmlBytes }));
  } catch {
    return reject("corrupt");
  }
};

const checks = {
  async pdf(handle, size) {
    if ((await readAt(handle, 0, 5)).toString("latin1") !== "%PDF-") reject("signature");
    const tail = await readAt(handle, Math.max(0, size - 2048), Math.min(size, 2048));
    if (!tail.includes("%%EOF")) reject("corrupt");
  },

  async ole(handle, size, type) {
    if ((await readAt(handle, 0, 8)).toString("hex") !== "d0cf11e0a1b11ae1") reject("signature");
    const utf16 = (s) => Buffer.from(s, "utf16le");
    const patterns = [utf16("_VBA_PROJECT"), utf16(type.stream), ...(type.altStream ? [utf16(type.altStream)] : [])];
    const found = await findPatterns(handle, size, patterns);
    if (found.has(0)) reject("macros");
    // The same container format carries installers (.msi): require the Office stream.
    if (!found.has(1) && !found.has(2)) reject("signature");
  },

  async ooxml(handle, size, type) {
    const magic = (await readAt(handle, 0, 8)).toString("hex");
    if (magic === "d0cf11e0a1b11ae1") reject("encrypted"); // password-protected Office file
    if (!magic.startsWith("504b0304")) reject("signature");
    const entries = await readZip(handle, size);
    const byName = new Map(entries.map((e) => [e.name, e]));
    const contentTypes = byName.get("[Content_Types].xml");
    if (!contentTypes || !byName.has(type.part)) reject("signature");
    if (entries.some((e) => /(^|\/)vbaProject\.bin$|(^|\/)activeX\//i.test(e.name))) reject("macros");
    if (/macroEnabled/i.test(await readEntry(handle, contentTypes))) reject("macros");
    // Remote templates and objects can be declared by any part, under any file name.
    let budget = ZIP_LIMITS.relsBytes;
    for (const entry of entries) {
      if (!/\.rels$/i.test(entry.name)) continue;
      const xml = await readEntry(handle, entry);
      budget -= xml.length;
      if (budget < 0) reject("bomb");
      if ((xml.match(RELATIONSHIP) || []).some(loadsRemoteContent)) reject("macros");
    }
  },

  async odf(handle, size, type) {
    const entries = await readZip(handle, size);
    const first = entries.find((e) => e.offset === 0);
    if (!first || first.name !== "mimetype" || first.method !== 0) reject("signature");
    if ((await readEntry(handle, first)).trim() !== type.mime) reject("signature");
    if (entries.some((e) => /^(Basic|Scripts)\//i.test(e.name))) reject("macros");
  },

  async zip(handle, size) {
    const entries = await readZip(handle, size);
    // Some extractors trust the name in front of the data instead of the directory's.
    for (const entry of entries) {
      const local = await readAt(handle, entry.offset, 30);
      if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) reject("corrupt");
      const name = await readAt(handle, entry.offset + 30, local.readUInt16LE(26));
      if (name.toString("utf8") !== entry.name) reject("path");
    }
    const files = entries.filter((e) => !e.name.endsWith("/") && !/^__MACOSX\/|(^|\/)(\.DS_Store|Thumbs\.db)$/.test(e.name));
    if (!files.length) reject("corrupt");
    for (const entry of files) {
      const ext = extensionOf(entry.name);
      const allowed = (ext !== "zip" && isEnabled(ext)) || ZIP_EXTRA_ENTRIES.includes(ext);
      if (!allowed) reject("zipEntry", entry.name.split("/").pop().slice(0, 80));
    }
  },

  async text(handle, size) {
    const head = await readAt(handle, 0, Math.min(size, 4096));
    const bom = head.subarray(0, 2).toString("hex");
    const utf16 = bom === "fffe" || bom === "feff";
    if (!utf16 && (await findPatterns(handle, size, [Buffer.from([0])])).size) reject("binary");
    let start = utf16 ? head.subarray(2).toString("utf16le") : head.toString("utf8");
    if (bom === "feff") start = Buffer.from(head.subarray(2, head.length - (head.length % 2))).swap16().toString("utf16le");
    if (/^[\ufeff\s]*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html|head|body|script|svg|iframe)\b/i.test(start)) reject("markup");
  },

  async rtf(handle, size) {
    if ((await readAt(handle, 0, 5)).toString("latin1") !== "{\\rtf") reject("signature");
    const risky = ["\\objdata", "\\objupdate", "\\objocx", "\\*\\template"].map((s) => Buffer.from(s, "latin1"));
    if ((await findPatterns(handle, size, risky)).size) reject("macros");
  },
};

/** Resolves when the file really is a safe `ext` file; throws HttpError(422) otherwise. */
const inspectFile = async (filePath, ext) => {
  const type = TYPES[ext];
  if (!type) reject("signature");
  const handle = await fs.open(filePath, "r");
  try {
    const { size } = await handle.stat();
    if (!size) reject("corrupt");
    await checks[type.check](handle, size, type);
  } finally {
    await handle.close();
  }
};

module.exports = { inspectFile, ZIP_LIMITS };
