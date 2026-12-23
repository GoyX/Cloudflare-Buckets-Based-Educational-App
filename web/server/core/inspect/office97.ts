/**
 * The binary Office formats (.doc .xls .ppt) and the OLE objects embedded in newer
 * files. Refuses VBA projects, Excel 4.0 macro sheets, dangerous packaged files,
 * PowerPoint "run a program / macro" actions and password protection.
 */
import { inflate as inflateCallback } from "node:zlib";
import { promisify } from "node:util";
import { type CompoundFile, SIGNATURE, openCompoundFile } from "./compound";
import { isDangerousName, shownName } from "./names";
import { type Source, codeOf, reject } from "./source";

const inflate = promisify(inflateCallback) as (data: Buffer, options: object) => Promise<Buffer>;
const MAX_STORAGE = 32 * 1024 * 1024; // one decompressed object inside a presentation
const MAX_STORAGE_TOTAL = 128 * 1024 * 1024;

const MACRO_ENTRIES = /^(_VBA_PROJECT|_VBA_PROJECT_CUR|VBA|Macros)$/i;
const PACKAGE_ENTRY = "\u0001ole10native"; // a whole file wrapped up inside the document

/** Excel: the workbook's list of sheets sits before the first end-of-section record. */
const checkWorkbook = (book: Buffer) => {
  for (let at = 0; at + 4 <= book.length; ) {
    const type = book.readUInt16LE(at);
    const length = book.readUInt16LE(at + 2);
    if (type === 0x002f) reject("encrypted");
    // BoundSheet: the sheet's kind is the sixth byte. 1 = Excel 4.0 macro sheet, 6 = VBA module.
    if (type === 0x0085 && length >= 6 && (book[at + 9] === 0x01 || book[at + 9] === 0x06)) reject("macros");
    if (type === 0x000a) break;
    at += 4 + length;
  }
};

/**
 * The names a "package" (a whole file wrapped up inside the document) goes by,
 * or null if it is not laid out as one.
 */
const packageNames = (data: Buffer): string[] | null => {
  if (data.length < 2 || data.readUInt16LE(0) !== 2) return null;
  let at = 2;
  const text = () => {
    const end = data.indexOf(0, at);
    if (end < 0) return null;
    const value = data.toString("latin1", at, end);
    at = end + 1;
    return value;
  };
  const label = text();
  const source = text();
  if (label === null || source === null || at + 8 > data.length) return null;
  const length = data.readUInt32LE(at + 4);
  at += 8;
  if (at + length + 4 > data.length) return null;
  const names = [label, source, data.toString("latin1", at, at + length).replace(/\0+$/, "")];
  at += length;
  at += 4 + data.readUInt32LE(at); // the file itself
  if (at > data.length) return null;
  // Newer writers repeat the names in Unicode after the file.
  while (at + 4 <= data.length && names.length < 6) {
    const bytes = data.readUInt32LE(at) * 2;
    if (at + 4 + bytes > data.length) break;
    names.push(data.toString("utf16le", at + 4, at + 4 + bytes));
    at += 4 + bytes;
  }
  return names;
};

const checkPackage = (stream: Buffer) => {
  const data = stream.subarray(4); // its length comes first
  // Paint, sound and MIDI objects keep their own data here: nothing opens as a file.
  if (/^(BM|RIFF|MThd)/.test(data.toString("latin1", 0, 4))) return;
  const names = packageNames(data);
  if (!names) return reject("embedded");
  const bad = names.find(isDangerousName);
  if (bad !== undefined) reject("embedded", shownName(bad));
};

/** What any compound file, outer or embedded, must not contain. */
const checkStorage = async (file: CompoundFile) => {
  if (file.entries.some((e) => MACRO_ENTRIES.test(e.name))) reject("macros");
  let read = 0;
  for (const entry of file.entries) {
    if (entry.type !== 2) continue;
    const check = /^(workbook|book)$/i.test(entry.name) ? checkWorkbook : entry.name.toLowerCase() === PACKAGE_ENTRY ? checkPackage : null;
    if (!check) continue;
    read += entry.size;
    if (read > file.size) reject("corrupt"); // real streams do not overlap
    check(await file.read(entry));
  }
};

const openBuffer = (bytes: Buffer) => openCompoundFile(async (at, length) => bytes.subarray(at, at + length), bytes.length);
const isCompound = (bytes: Buffer) => bytes.length >= 8 && bytes.toString("hex", 0, 8) === SIGNATURE;

/** An object embedded in a newer (ZIP based) Office file. */
export const checkEmbedded = async (bytes: Buffer) => {
  if (!isCompound(bytes)) return;
  try {
    await checkStorage(await openBuffer(bytes));
  } catch (error) {
    if (codeOf(error) === "CFB") reject("corrupt");
    throw error;
  }
};

/** Every place a record header appears. PowerPoint finds records by offset, not in sequence. */
function* occurrences(data: Buffer, hex: string) {
  const header = Buffer.from(hex, "hex");
  for (let at = data.indexOf(header); at >= 0; at = data.indexOf(header, at + 1)) yield at;
}

const checkPresentation = async (data: Buffer) => {
  // Click / hover action of a shape: 1 runs a macro, 2 runs a program.
  for (const at of occurrences(data, "0000f30f10000000")) {
    const action = data[at + 16];
    if (action === 1 || action === 2) reject("macros");
  }
  // VBA information atom: the second value says the file has macros.
  for (const at of occurrences(data, "020000040c000000")) {
    if (at + 16 <= data.length && data.readUInt32LE(at + 12) !== 0) reject("macros");
  }
  // Embedded objects and the VBA project are whole compound files, usually deflated.
  let total = 0;
  for (const [hex, packed] of [["10001110", true], ["00001110", false]] as const) {
    for (const at of occurrences(data, hex)) {
      if (at + 8 > data.length) continue;
      let body: Buffer = data.subarray(at + 8, at + 8 + data.readUInt32LE(at + 4));
      if (packed) {
        body = body.subarray(4); // the unpacked size comes first
        if (body.length < 3 || (body[0]! & 0x0f) !== 8 || ((body[0]! << 8) | body[1]!) % 31 !== 0) continue;
        try {
          body = await inflate(body, { maxOutputLength: MAX_STORAGE });
        } catch (error) {
          reject(codeOf(error) === "ERR_BUFFER_TOO_LARGE" ? "bomb" : "corrupt");
        }
      }
      total += body.length;
      if (total > MAX_STORAGE_TOTAL) reject("bomb");
      await checkEmbedded(body);
    }
  }
};

/** `stream` (and `altStream`) are the names that make the container a Word, Excel or PowerPoint file. */
export const inspectOffice97 = async (source: Source, type: { stream?: string; altStream?: string }) => {
  if ((await source.read(0, 8)).toString("hex") !== SIGNATURE) reject("signature");
  try {
    const file = await openCompoundFile(source.read, source.size);
    await checkStorage(file);
    // The same container carries installers (.msi): require the Office stream.
    const main = file.find(type.stream ?? "") || (type.altStream && file.find(type.altStream));
    if (!main) return reject("signature");

    if (type.stream === "WordDocument") {
      const start = await file.read(main);
      // File information block: bit 8 of the flags means the document is encrypted.
      if (start.length >= 12 && start.readUInt16LE(0) === 0xa5ec && start.readUInt16LE(10) & 0x0100) reject("encrypted");
    }
    if (type.stream === "PowerPoint Document") {
      const user = file.find("Current User");
      const header = user ? await file.read(user) : null;
      if (header && header.length >= 16 && header.readUInt32LE(12) === 0xf3d1c4df) reject("encrypted");
      await checkPresentation(await file.read(main));
    }
  } catch (error) {
    if (codeOf(error) === "CFB") reject("corrupt");
    throw error;
  }
};
