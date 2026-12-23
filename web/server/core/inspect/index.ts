/**
 * Content inspection for course documents. Extensions and browser MIME types are
 * claims; this checks the bytes. It reads the file in pieces, so memory stays flat.
 *
 * It is structural validation, NOT antivirus: it proves a file is the format it
 * says it is and refuses known-dangerous structures (macros, scripts, programs to
 * run, packaged files, spreadsheet formulas, zip bombs). Malicious content that
 * stays within a valid format is the malware scanner's job (../scan.ts).
 */
import { StringDecoder } from "node:string_decoder";
import { inflateRawSync } from "node:zlib";
import { TYPES, type FileType } from "../file-types";
import { checkEmbedded, inspectOffice97 } from "./office97";
import { inspectPdf } from "./pdf";
import { type Code, Refused, type Source, codeOf, reject } from "./source";

interface Entry { encrypted: boolean; method: number; compressedSize: number; size: number; offset: number; name: string }

const ZIP_LIMITS = Object.freeze({
  entries: 5000,
  directoryBytes: 10 * 1024 * 1024,
  uncompressedBytes: 1024 * 1024 * 1024,
  ratioFloorBytes: 50 * 1024 * 1024, // small archives may compress extremely well
  ratio: 100,
  xmlBytes: 2 * 1024 * 1024,
  partBytes: 32 * 1024 * 1024, // one slide or embedded object
  scannedBytes: 128 * 1024 * 1024, // all parts read from one Office file together
});

/** Which of the byte patterns occur anywhere in the file (chunked, with overlap). */
const findPatterns = async (file: Source, patterns: Buffer[]) => {
  const { size } = file;
  const found = new Set<number>();
  const overlap = Math.max(...patterns.map((p) => p.length)) - 1;
  const CHUNK = 1024 * 1024;
  for (let position = 0; position < size && found.size < patterns.length; position += CHUNK) {
    const buffer = await file.read(position, Math.min(CHUNK + overlap, size - position));
    patterns.forEach((pattern, i) => {
      if (buffer.includes(pattern)) found.add(i);
    });
  }
  return found;
};

// ---------------------------------------------------------------- ZIP (also OOXML / ODF)
const readZip = async (file: Source) => {
  const { size } = file;
  const tail = await file.read(Math.max(0, size - 65557), Math.min(size, 65557));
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
  if ((await file.read(0, 4)).toString("latin1") !== "PK\u0003\u0004") reject("signature");

  const directory = await file.read(cdOffset, cdSize);
  const entries: Entry[] = [];
  const offsets = new Set<number>();
  let cursor = 0;
  let compressed = 0;
  let uncompressed = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > directory.length || directory.readUInt32LE(cursor) !== 0x02014b50) reject("corrupt");
    const nameLength = directory.readUInt16LE(cursor + 28);
    const extraLength = directory.readUInt16LE(cursor + 30);
    const commentLength = directory.readUInt16LE(cursor + 32);
    const entry: Entry = {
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
const xmlText = (data: Buffer) => {
  const bom = data.subarray(0, 2).toString("hex");
  let text = data.toString(bom === "fffe" ? "utf16le" : "utf8");
  if (bom === "feff") text = Buffer.from(data.subarray(0, data.length - (data.length % 2))).swap16().toString("utf16le");
  return text.replace(/&#(x[0-9a-f]+|\d+);/gi, (reference, code: string) => {
    const point = code[0] === "x" || code[0] === "X" ? parseInt(code.slice(1), 16) : Number(code);
    return point <= 0x10ffff ? String.fromCodePoint(point) : reference;
  });
};

// One <Relationship ...> tag. "<" cannot occur inside a tag, which keeps matching linear.
const RELATIONSHIP = /<(?:[\w.-]+:)?Relationship\b(?:[^<>"']|"[^<"]*"|'[^<']*')*>/g;

/** Does opening the document make Office fetch something from elsewhere and run it? */
const loadsRemoteContent = (tag: string) => {
  if (!/\sTargetMode\s*=\s*["']External["']/.test(tag)) return false; // hyperlinks etc. stay inside
  if (/\/attachedTemplate\s*["']/.test(tag)) return true;
  return /\/(oleObject|frame)\s*["']/.test(tag) && /\sTarget\s*=\s*["']\s*(https?:|ftp:|mhtml:|ms-[a-z-]+:|\\\\|\/\/)/i.test(tag);
};

/** One entry's bytes; inflation is capped so a lying size field cannot exhaust memory. */
const entryBytes = async (file: Source, entry: Entry, max: number): Promise<Buffer> => {
  if (entry.compressedSize > max) reject("bomb");
  const local = await file.read(entry.offset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) reject("corrupt");
  const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const data = await file.read(start, entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) reject("corrupt");
  try {
    return inflateRawSync(data, { maxOutputLength: max });
  } catch (error) {
    return reject(codeOf(error) === "ERR_BUFFER_TOO_LARGE" ? "bomb" : "corrupt");
  }
};
const readEntry = async (file: Source, entry: Entry) => xmlText(await entryBytes(file, entry, ZIP_LIMITS.xmlBytes));

// A spreadsheet runs a cell that begins like a formula. "=" always does. "+", "-" and "@"
// are everyday text in medical data (+ve, -5.3, +964 ...), so after those only what can
// reach outside the sheet counts: a DDE command, a network path or a function that does.
const CELL =
  /[,;\t\r\n][ \u00a0]*(?:"[ \u00a0"]*([=\uff1d+\-@\uff0b\uff0d\uff20])(?=((?:[^"]|""){0,512}))|([=\uff1d+\-@\uff0b\uff0d\uff20])(?=([^\t\r\n]{0,512})))/g;
// A function counts where a formula could call it, not where a word precedes a bracket.
const REACHES_OUT =
  /\|.*!|\\\\|(?:^|[=+\-*/^&,;(<>:@\uff0b\uff0d\uff20\uff1d])[ \t]*(?:_xlfn\.)?(?:HYPERLINK|WEBSERVICE|IMPORT(?:XML|DATA|HTML|FEED|RANGE)|IMAGE|FILTERXML|RTD|DDE(?:AUTO)?|CALL|REGISTER(?:\.ID)?|EXEC)[ \t]*\(/i;

/** The part of an unquoted value that belongs to its cell: a separator inside brackets does not end it. */
const cellOf = (rest: string) => {
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if ((c === "," || c === ";") && depth <= 0) return rest.slice(0, i);
  }
  return rest;
};

const checkCells = async (file: Source) => {
  const { size } = file;
  const bom = (await file.read(0, 3)).toString("hex");
  const bigEndian = bom.startsWith("feff");
  const wide = bigEndian || bom.startsWith("fffe");
  const decoder = new StringDecoder(wide ? "utf16le" : "utf8");
  const newlines = (text: string) => text.split("\n").length - 1;
  let carry = "\n"; // so that the very first cell has a separator before it
  let line = 0;
  for (let position = wide ? 2 : bom === "efbbbf" ? 3 : 0; position < size; position += 1024 * 1024) {
    let data = await file.read(position, Math.min(1024 * 1024, size - position));
    if (bigEndian) data = Buffer.from(data.subarray(0, data.length - (data.length % 2))).swap16();
    const decoded = decoder.write(data);
    const text = (carry + decoded).replace(/[ \u00a0]{2,}/g, " "); // padding cannot push a cell out of view
    if (line === 0) {
      // Excel reads "ID;..." as a different, macro-capable format, and "sep=" changes the separator.
      if (/^\n\s*ID;/.test(text) || /^\n"?sep=[^,;\t\r\n"]/i.test(text)) reject("formula");
      line = 1;
    }
    for (const match of text.matchAll(CELL)) {
      const first = match[1] || match[3];
      const rest = match[1] ? match[2]! : cellOf(match[4]!);
      if (first === "=" || first === "\uff1d" || REACHES_OUT.test(rest)) {
        const row = line - newlines(carry) + newlines(text.slice(0, match.index + 1));
        reject("formula", String(row));
      }
    }
    line += newlines(decoded);
    carry = text.slice(-600);
  }
};

const checks: Record<FileType["check"], (file: Source, type: FileType) => Promise<void>> = {
  pdf: inspectPdf,
  ole: inspectOffice97,

  async ooxml(file, type) {
    const magic = (await file.read(0, 8)).toString("hex");
    if (magic === "d0cf11e0a1b11ae1") reject("encrypted"); // password-protected Office file
    if (!magic.startsWith("504b0304")) reject("signature");
    const entries = await readZip(file);
    const byName = new Map(entries.map((e) => [e.name, e]));
    const contentTypes = byName.get("[Content_Types].xml");
    if (!contentTypes || !byName.has(type.part!)) return reject("signature");
    if (entries.some((e) => /(^|\/)vbaProject\.bin$|(^|\/)activeX\//i.test(e.name))) reject("macros");
    if (/macroEnabled/i.test(await readEntry(file, contentTypes))) reject("macros");
    // Remote templates and objects can be declared by any part, under any file name.
    // Slides can carry "run a program" actions, and embedded objects whole files.
    let budget = ZIP_LIMITS.scannedBytes;
    for (const entry of entries) {
      const rels = /\.rels$/i.test(entry.name);
      const slide = /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/i.test(entry.name);
      const embedded = /(^|\/)embeddings\/[^/]+$/i.test(entry.name);
      if (!rels && !slide && !embedded) continue;
      if (embedded && /\.(docm|dotm|xlsm|xltm|xlsb|pptm|potm|ppsm)$/i.test(entry.name)) reject("macros");
      const bytes = await entryBytes(file, entry, rels ? ZIP_LIMITS.xmlBytes : ZIP_LIMITS.partBytes);
      budget -= bytes.length;
      if (budget < 0) reject("bomb");
      if (embedded) await checkEmbedded(bytes);
      else {
        const xml = xmlText(bytes);
        if (rels && (xml.match(RELATIONSHIP) || []).some(loadsRemoteContent)) reject("macros");
        if (slide && /ppaction:\/\/(program|macro)/i.test(xml)) reject("macros");
      }
    }
  },

  async odf(file, type) {
    const entries = await readZip(file);
    const first = entries.find((e) => e.offset === 0);
    if (!first || first.name !== "mimetype" || first.method !== 0) return reject("signature");
    if ((await readEntry(file, first)).trim() !== type.mime) reject("signature");
    if (entries.some((e) => /^(Basic|Scripts)\//i.test(e.name))) reject("macros");
  },

  async text(file) {
    const head = await file.read(0, Math.min(file.size, 4096));
    const bom = head.subarray(0, 2).toString("hex");
    const utf16 = bom === "fffe" || bom === "feff";
    if (!utf16 && (await findPatterns(file, [Buffer.from([0])])).size) reject("binary");
    let start = utf16 ? head.subarray(2).toString("utf16le") : head.toString("utf8");
    if (bom === "feff") start = Buffer.from(head.subarray(2, head.length - (head.length % 2))).swap16().toString("utf16le");
    if (/^[\ufeff\s]*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html|head|body|script|svg|iframe)\b/i.test(start)) reject("markup");
  },

  async csv(file) {
    await checks.text(file, TYPES.txt!);
    await checkCells(file);
  },

  async rtf(file) {
    if ((await file.read(0, 5)).toString("latin1") !== "{\\rtf") reject("signature");
    const risky = ["\\objdata", "\\objupdate", "\\objocx", "\\*\\template"].map((s) => Buffer.from(s, "latin1"));
    if ((await findPatterns(file, risky)).size) reject("macros");
  },
};

// Rules that can be wrong about a harmless file, so the admin may publish it all the same.
// Each is reached only after the format itself has been verified. Everything else (wrong or
// broken content, macros, bombs, any other type's rules) is always refused.
const WAIVABLE: Partial<Record<FileType["check"], Code[]>> = { pdf: ["script", "embedded", "encrypted", "uninspectable"], csv: ["formula"] };

const inspect = async (file: Source, ext: string, trusted: boolean) => {
  const type = TYPES[ext];
  if (!type) return reject("signature");
  if (!file.size) reject("corrupt");
  try {
    await checks[type.check](file, type);
    return null;
  } catch (error) {
    if (!(error instanceof Refused) || !WAIVABLE[type.check]?.includes(error.code)) throw error;
    if (trusted) return error.code;
    error.waivable = true;
    throw error;
  }
};

// One file at a time, so a small server keeps its memory however many arrive together.
let queue: Promise<unknown> = Promise.resolve();
/**
 * Resolves when the file really is a safe `ext` file and throws `Refused` otherwise, marked `waivable`
 * if a trusted upload would be accepted. Resolves with the refusal that was waived, if one was.
 */
export const inspectFile = (file: Source, ext: string, trusted = false): Promise<Code | null> => {
  const result = queue.then(() => inspect(file, ext, trusted));
  queue = result.catch(() => {});
  return result;
};
