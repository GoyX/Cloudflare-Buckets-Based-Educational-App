/**
 * PDF: refuses scripts, "run a program" actions, XFA forms (which carry scripts),
 * Flash and attached files.
 *
 * It looks for the structures that make those things work, not for words, so a
 * link to ".../JavaScript" is fine. Names may be written with #xx escapes and
 * objects may be packed in compressed "object streams": both are opened up.
 * Structural checking, not a PDF interpreter: the malware scanner still matters.
 */
const zlib = require("zlib");
const { promisify } = require("util");
const { reject, readAt } = require("./inspectionError.js");

const inflate = promisify(zlib.inflate);
const MB = 1024 * 1024;
const CHUNK = MB;
const OVERLAP = 64 * 1024; // comfortably more than a dictionary and its filler
const FILLER_MAX = 8 * 1024; // white space and comments between a key and its value
const LIMITS = Object.freeze({ packedBytes: 16 * MB, streamBytes: 16 * MB, totalBytes: 96 * MB });

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const END = "(?=[\\x00\\t\\n\\f\\r ()<>\\[\\]{}/%])"; // where a name stops
/** A name in any of its spellings: /JS, /J#53, /#4A#53 ... */
const spelled = (name) =>
  "/" + [...name].map((c) => `(?:${c}|#${c.charCodeAt(0).toString(16).replace(/[a-f]/g, (h) => `[${h}${h.toUpperCase()}]`)})`).join("") + END;
const OBJSTM = new RegExp(spelled("ObjStm"));
// Only object streams (and outlines, which are not streams) have /First.
const FIRST = new RegExp(spelled("First"));
// "obj" as it opens an object (after a space). "endobj" is not one: files may be padded after it.
const KEYS = new RegExp(`/(JS|S|XFA|EF|Subtype|Encrypt)${END}|(?<=[\\x00\\t\\n\\f\\r ])obj(?=[\\x00\\t\\n\\f\\r /%])`, "g");
const GAP = "(?:[\\x00\\t\\n\\f\\r ]|%[^\\r\\n]{0,1024}[\\r\\n])+"; // comments count as space
const REFERENCE = new RegExp(`\\d{1,10}${GAP}\\d{1,5}${GAP}R`, "y");
const RUNS = /\/(?:JavaScript|Launch)(?![A-Za-z0-9])/y;
const RICH = /\/RichMedia(?![A-Za-z0-9])/y;

const unescapeNames = (text) => (text.includes("#") ? text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : text);
const matchesAt = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.test(text);
};

/** Index of the next token after white space and comments; -1 if there is absurdly much of it. */
const skipFiller = (text, at) => {
  const limit = at + FILLER_MAX;
  while (at <= limit) {
    const code = text.charCodeAt(at);
    if (SPACE.has(code)) at += 1;
    else if (code === 37) {
      // a comment runs to the end of its line
      while (at <= limit && at < text.length && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at += 1;
    } else return at;
  }
  return -1;
};

/** Refuses active content in a stretch of PDF syntax; returns true when it is encrypted. */
const scanSyntax = (text) => {
  let encrypted = false;
  KEYS.lastIndex = 0;
  for (let match = KEYS.exec(text); match; match = KEYS.exec(text)) {
    const key = match[1] || "obj";
    const at = skipFiller(text, match.index + match[0].length);
    if (at < 0) reject("uninspectable");
    const next = text[at];
    const isReference = () => matchesAt(REFERENCE, text, at);
    const isDictionary = next === "<" && text[at + 1] === "<";
    if (key === "JS" && (next === "(" || (next === "<" && !isDictionary) || isReference())) reject("script");
    if ((key === "S" || key === "obj") && matchesAt(RUNS, text, at)) reject("script");
    if (key === "XFA" && (next === "[" || isReference())) reject("script");
    if (key === "Subtype" && matchesAt(RICH, text, at)) reject("script");
    if (key === "EF" && (isDictionary || isReference())) reject("embedded");
    if (key === "Encrypt" && (isDictionary || isReference())) encrypted = true;
  }
  return encrypted;
};

/** PDF literal strings removed, so that names inside URLs and titles do not count. */
const withoutStrings = (text) => {
  let out = "";
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (depth && c === "\\") i += 1;
    else if (c === "(") {
      if (!depth) out += text.slice(from, i);
      depth += 1;
    } else if (c === ")" && depth) {
      depth -= 1;
      if (!depth) from = i + 1;
    }
  }
  return depth ? out : out + text.slice(from);
};

const looksZlib = (data) => data.length > 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0;
// An object stream opens with pairs of numbers, then the first object.
const PACKED_OBJECTS = /^[\x00\s]*(?:\d+\s+){2,}(?:<<|\[|\/|\()/;
const PAIRS = /^[\x00\s]*\d+\s+\d+/;

// "stream" begins a stream only straight after a dictionary.
const AFTER_DICTIONARY = />>(?:[\x00\t\n\f\r ]|%[^\r\n]*[\r\n])*$/;
const LENGTH = /\/Length[\x00\t\n\f\r ]+(\d{1,9})(?!\d)(?![\x00\t\n\f\r ]+\d+[\x00\t\n\f\r ]+R)/;
const FILTER_KEY = /\/Filter(?![A-Za-z0-9])[\x00\s]*/g;
const PLAIN_FILTER = /^(?:\/(?:FlateDecode|Fl)(?![A-Za-z0-9])|\[[\x00\s]*(?:\/(?:FlateDecode|Fl))?[\x00\s]*\])/;

/** The stream's bytes: by /Length when it is stated and right, otherwise up to "endstream". */
const streamData = async (handle, size, start, dictionary) => {
  const stated = LENGTH.exec(dictionary);
  const length = stated ? Number(stated[1]) : -1;
  if (length >= 0 && length <= LIMITS.packedBytes && start + length <= size) {
    const after = await readAt(handle, start + length, Math.min(16, size - start - length));
    if (/^[\x00\t\n\f\r ]*endstream/.test(after.toString("latin1"))) return readAt(handle, start, length);
  }
  for (let window = 64 * 1024; ; window *= 4) {
    const data = await readAt(handle, start, Math.min(window, size - start));
    const end = data.indexOf("endstream");
    if (end >= 0) return data.subarray(0, end);
    if (window >= size - start || window >= LIMITS.packedBytes) return null;
  }
};

/** An object stream that can only be read through an unusual filter cannot be inspected. */
const requirePlainPacking = (dictionary) => {
  for (const match of dictionary.matchAll(FILTER_KEY)) {
    if (!PLAIN_FILTER.test(dictionary.slice(match.index + match[0].length))) reject("uninspectable");
  }
  if (/\/(?:DecodeParms|DP)(?![A-Za-z0-9])[\x00\s]*\d/.test(dictionary)) reject("uninspectable");
  if (/\/Predictor[\x00\s]+(?:[2-9]|\d{2})/.test(dictionary)) reject("uninspectable");
};

/**
 * Is the stream at `start` a packed object stream? If so, inspect what is inside.
 * Streams are recognised by their content as well as by what they claim to be.
 * @param {string} before the text leading up to the "stream" keyword
 */
const inspectStream = async (handle, size, start, before, state) => {
  const afterStream = before.slice(before.lastIndexOf("endstream") + 1);
  const dictionary = unescapeNames(afterStream.slice(afterStream.lastIndexOf("endobj") + 1));
  const declared = OBJSTM.test(unescapeNames(afterStream)) || FIRST.test(dictionary);
  if (declared) requirePlainPacking(dictionary);

  const head = await readAt(handle, start, Math.min(256, size - start));
  let opening = head;
  if (looksZlib(head)) {
    try {
      opening = zlib.inflateSync(head, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    } catch {
      opening = Buffer.alloc(0);
    }
  }
  const text = opening.toString("latin1", 0, 2048);
  if (!declared && !PACKED_OBJECTS.test(text)) return;
  if (declared) state.objectStreams = true;
  if (declared && !PAIRS.test(text)) {
    state.unreadable = true; // judged at the end: encryption explains it
    return;
  }

  // A stream that only LOOKS like packed objects may be anything, so only one that
  // claims to be an object stream is refused for being unreadable.
  let data = await streamData(handle, size, start, dictionary);
  if (!data) return declared ? reject("uninspectable") : undefined;
  if (looksZlib(data)) {
    try {
      data = await inflate(data, { maxOutputLength: LIMITS.streamBytes });
    } catch (error) {
      if (error.code === "ERR_BUFFER_TOO_LARGE") reject("bomb");
      return declared ? reject("corrupt") : undefined;
    }
  }
  state.total += data.length;
  if (state.total > LIMITS.totalBytes) reject("bomb");
  const inside = unescapeNames(data.toString("latin1"));
  scanSyntax(inside);
  // Inside an object stream there is no "obj" keyword before a name stored by itself.
  if (inside.includes("/Launch") && /\/Launch(?![A-Za-z0-9])/.test(withoutStrings(inside))) reject("script");
};

const inspectPdf = async (handle, size) => {
  if ((await readAt(handle, 0, 5)).toString("latin1") !== "%PDF-") reject("signature");
  if (!(await readAt(handle, Math.max(0, size - 2048), Math.min(size, 2048))).includes("%%EOF")) reject("corrupt");

  const state = { total: 0, objectStreams: false, unreadable: false };
  let encrypted = false;
  let previous = "";
  for (let position = 0; position < size; position += CHUNK) {
    const chunk = (await readAt(handle, position, Math.min(CHUNK, size - position))).toString("latin1");
    const text = previous + chunk;
    const textAt = position - previous.length; // file offset of text[0]
    if (scanSyntax(unescapeNames(text))) encrypted = true;

    const keyword = /stream[\x00\t\f ]*(?:%[^\r\n]{0,256})?(\r\n|\n|\r)/g;
    for (let match = keyword.exec(text); match; match = keyword.exec(text)) {
      if (text.startsWith("end", match.index - 3)) continue;
      const dataAt = match.index + match[0].length;
      if (dataAt <= previous.length) continue; // seen with the previous chunk
      // "\r\n" split across two chunks: wait for the "\n"
      if (match[1] === "\r" && dataAt === text.length && textAt + dataAt < size) continue;
      const before = text.slice(Math.max(0, match.index - 4096), match.index);
      if (AFTER_DICTIONARY.test(before)) await inspectStream(handle, size, textAt + dataAt, before, state);
    }
    previous = text.slice(-OVERLAP);
  }
  // Names stay readable in an encrypted PDF, but the contents of object streams do not.
  if (encrypted && state.objectStreams) reject("encrypted");
  if (state.unreadable) reject("uninspectable");
};

module.exports = { inspectPdf };
