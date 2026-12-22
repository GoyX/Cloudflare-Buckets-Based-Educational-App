/**
 * PDF: refuses scripts, "run a program" actions, XFA forms (which carry scripts),
 * Flash and dangerous attached files (see embeddedFiles.js).
 *
 * It looks for the structures that make those things work, not for words, so a
 * link to ".../JavaScript" is fine. Names may be written with #xx escapes and
 * objects may be packed in compressed "object streams": both are opened up.
 * Structural checking, not a PDF interpreter: the malware scanner still matters.
 */
const zlib = require("zlib");
const { promisify } = require("util");
const { reject, readAt } = require("./inspectionError.js");
const { isDangerousName, shownName } = require("./embeddedFiles.js");
const { GAP, REFERENCE, skipFiller, readValue, decodeText } = require("./pdfValues.js");

const inflate = promisify(zlib.inflate);
const MB = 1024 * 1024;
const CHUNK = MB;
const OVERLAP = 64 * 1024; // comfortably more than a dictionary and its filler
const LIMITS = Object.freeze({ packedBytes: 16 * MB, streamBytes: 16 * MB, totalBytes: 96 * MB });
// How far a file specification reaches around its /EF, and how much may be re-read to find them.
const SPEC = Object.freeze({ reach: 16 * 1024, tries: 64, budget: 16 * MB });
const FILE_NAME_KEYS = new Set(["F", "UF", "DOS", "Mac", "Unix"]);

const END = "(?=[\\x00\\t\\n\\f\\r ()<>\\[\\]{}/%])"; // where a name stops
/** A name in any of its spellings: /JS, /J#53, /#4A#53 ... */
const spelled = (name) =>
  "/" + [...name].map((c) => `(?:${c}|#${c.charCodeAt(0).toString(16).replace(/[a-f]/g, (h) => `[${h}${h.toUpperCase()}]`)})`).join("") + END;
const OBJSTM = new RegExp(spelled("ObjStm"));
// Only object streams (and outlines, which are not streams) have /First.
const FIRST = new RegExp(spelled("First"));
// "obj" as it opens an object (after a space). "endobj" is not one: files may be padded after it.
const KEYS = new RegExp(`/(JS|S|XFA|EF|Subtype|Encrypt)${END}|(?<=[\\x00\\t\\n\\f\\r ])obj(?=[\\x00\\t\\n\\f\\r /%])`, "g");
const RUNS = /\/(?:JavaScript|Launch)(?![A-Za-z0-9])/y;
const RICH = /\/RichMedia(?![A-Za-z0-9])/y;

const unescapeNames = (text) => (text.includes("#") ? text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : text);
const matchesAt = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.test(text);
};

const holdsFiles = (value) => value.type === "dict" && value.entries.some(([key]) => FILE_NAME_KEYS.has(key));

const spend = (state, characters) => {
  state.parsed += characters;
  if (state.parsed > SPEC.budget) reject("uninspectable");
};

/** The dictionary that has the key at `keyAt` as one of its own, or null. */
const owningDictionary = (text, keyAt, state) => {
  let open = text.lastIndexOf("<<", keyAt);
  for (let tries = 0; open >= 0 && keyAt - open <= SPEC.reach && tries < SPEC.tries; tries++) {
    const dictionary = readValue(text, open, Math.min(text.length, open + 2 * SPEC.reach));
    spend(state, dictionary ? dictionary.end - open : 2 * SPEC.reach);
    if (dictionary && dictionary.entries.some((entry) => entry[2] === keyAt)) return dictionary.entries;
    open = open ? text.lastIndexOf("<<", open - 1) : -1;
  }
  return null;
};

/**
 * `/EF` in a file specification means an attached file, which is judged by its name.
 * The same letters also name ordinary things (a font, a text style): those are not
 * specifications and pass.
 */
const checkAttachment = (text, keyAt, valueAt, state) => {
  const value = readValue(text, valueAt, Math.min(text.length, valueAt + SPEC.reach));
  spend(state, value ? value.end - valueAt : SPEC.reach);
  const spec = owningDictionary(text, keyAt, state);
  if (!spec) {
    // Unreadable surroundings: refuse what is clearly an attachment all the same.
    const nearby = text.slice(Math.max(0, keyAt - 1024), keyAt + 1024);
    if (!value || holdsFiles(value) || /\/Filespec(?![A-Za-z0-9])/.test(nearby)) reject("embedded");
    return;
  }
  const names = spec.filter(([key]) => FILE_NAME_KEYS.has(key)).map((entry) => entry[1]);
  const typed = spec.some(([key, type]) => key === "Type" && type.value === "Filespec");
  if (!typed && !names.some((name) => name.type === "string") && !(value && holdsFiles(value))) return;
  state.attached = true;
  // An attachment whose name cannot be read cannot be judged.
  if (!names.length || names.some((name) => name.type !== "string")) reject("embedded");
  const bad = names.map((name) => decodeText(name.value)).find(isDangerousName);
  if (bad !== undefined) reject("embedded", shownName(bad));
};

/**
 * Refuses active content in a stretch of PDF syntax; returns true when it is encrypted.
 * Attachments are judged only between `from` and `to`, where their surroundings are whole.
 */
const scanSyntax = (text, state, from = 0, to = text.length) => {
  let encrypted = false;
  KEYS.lastIndex = 0;
  for (let match = KEYS.exec(text); match; match = KEYS.exec(text)) {
    const key = match[1] || "obj";
    const at = skipFiller(text, match.index + match[0].length);
    if (at < 0) reject("uninspectable");
    const next = text[at];
    const isReference = () => matchesAt(REFERENCE, text, at);
    const isDictionary = next === "<" && text[at + 1] === "<";
    if (key === "JS" && (next === "(" || (next === "<" && !isDictionary) || isReference())) reject("script", "JavaScript");
    if ((key === "S" || key === "obj") && matchesAt(RUNS, text, at)) reject("script", text.startsWith("/Launch", at) ? "Launch" : "JavaScript");
    if (key === "XFA" && (next === "[" || isReference())) reject("script", "XFA");
    if (key === "Subtype" && matchesAt(RICH, text, at)) reject("script", "Flash");
    if (key === "EF" && match.index >= from && match.index < to && (isDictionary || isReference())) {
      checkAttachment(text, match.index, at, state);
    }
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
  scanSyntax(inside, state);
  // Inside an object stream there is no "obj" keyword before a name stored by itself.
  if (inside.includes("/Launch") && /\/Launch(?![A-Za-z0-9])/.test(withoutStrings(inside))) reject("script", "Launch");
};

const inspectPdf = async (handle, size) => {
  if ((await readAt(handle, 0, 5)).toString("latin1") !== "%PDF-") reject("signature");
  if (!(await readAt(handle, Math.max(0, size - 2048), Math.min(size, 2048))).includes("%%EOF")) reject("corrupt");

  const state = { total: 0, parsed: 0, attached: false, objectStreams: false, unreadable: false };
  let encrypted = false;
  let previous = "";
  for (let position = 0; position < size; position += CHUNK) {
    const chunk = (await readAt(handle, position, Math.min(CHUNK, size - position))).toString("latin1");
    const text = previous + chunk;
    const textAt = position - previous.length; // file offset of text[0]
    // What lies at the very end is seen again, whole, at the start of the next chunk.
    const syntax = unescapeNames(text);
    const from = previous ? 4 * 1024 : 0;
    const to = position + CHUNK < size ? syntax.length - 16 * 1024 : syntax.length;
    if (scanSyntax(syntax, state, from, to)) encrypted = true;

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
  // Names like /JS stay readable in an encrypted PDF, but strings (so an attachment's
  // name) and the contents of object streams do not.
  if (encrypted && (state.objectStreams || state.attached)) reject("encrypted");
  if (state.unreadable) reject("uninspectable");
};

module.exports = { inspectPdf };
