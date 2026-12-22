/**
 * The binary Office formats (.doc .xls .ppt) and the OLE objects embedded in newer
 * files. Refuses VBA projects, Excel 4.0 macro sheets, packaged files, PowerPoint
 * "run a program / macro" actions and password protection.
 */
const zlib = require("zlib");
const { promisify } = require("util");
const { reject, readAt } = require("./inspectionError.js");
const { openCompoundFile, SIGNATURE } = require("./compoundFile.js");

const inflate = promisify(zlib.inflate);
const MAX_STORAGE = 32 * 1024 * 1024; // one decompressed object inside a presentation
const MAX_STORAGE_TOTAL = 128 * 1024 * 1024;

const MACRO_ENTRIES = /^(_VBA_PROJECT|_VBA_PROJECT_CUR|VBA|Macros)$/i;
const PACKAGE_ENTRY = "\u0001ole10native"; // a whole file wrapped up inside the document

/** Excel: the workbook's list of sheets sits before the first end-of-section record. */
const checkWorkbook = (book) => {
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

/** What any compound file, outer or embedded, must not contain. */
const checkStorage = async (file) => {
  if (file.entries.some((e) => MACRO_ENTRIES.test(e.name))) reject("macros");
  if (file.entries.some((e) => e.name.toLowerCase() === PACKAGE_ENTRY)) reject("embedded");
  let read = 0;
  for (const entry of file.entries) {
    if (entry.type !== 2 || !/^(workbook|book)$/i.test(entry.name)) continue;
    read += entry.size;
    if (read > file.size) reject("corrupt"); // real streams do not overlap
    checkWorkbook(await file.read(entry));
  }
};

const openBuffer = (bytes) => openCompoundFile(async (at, length) => bytes.subarray(at, at + length), bytes.length);
const isCompound = (bytes) => bytes.length >= 8 && bytes.toString("hex", 0, 8) === SIGNATURE;

/** An object embedded in a newer (ZIP based) Office file. */
const checkEmbedded = async (bytes) => {
  if (!isCompound(bytes)) return;
  try {
    await checkStorage(await openBuffer(bytes));
  } catch (error) {
    if (error.code === "CFB") reject("corrupt");
    throw error;
  }
};

/** Every place a record header appears. PowerPoint finds records by offset, not in sequence. */
function* occurrences(data, hex) {
  const header = Buffer.from(hex, "hex");
  for (let at = data.indexOf(header); at >= 0; at = data.indexOf(header, at + 1)) yield at;
}

const checkPresentation = async (data) => {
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
  for (const [hex, packed] of [["10001110", true], ["00001110", false]]) {
    for (const at of occurrences(data, hex)) {
      if (at + 8 > data.length) continue;
      let body = data.subarray(at + 8, at + 8 + data.readUInt32LE(at + 4));
      if (packed) {
        body = body.subarray(4); // the unpacked size comes first
        if (body.length < 3 || (body[0] & 0x0f) !== 8 || ((body[0] << 8) | body[1]) % 31 !== 0) continue;
        try {
          body = await inflate(body, { maxOutputLength: MAX_STORAGE });
        } catch (error) {
          reject(error.code === "ERR_BUFFER_TOO_LARGE" ? "bomb" : "corrupt");
        }
      }
      total += body.length;
      if (total > MAX_STORAGE_TOTAL) reject("bomb");
      await checkEmbedded(body);
    }
  }
};

/** @param {object} type entry of documentTypes: `stream` (and `altStream`) name the format */
const inspectOffice97 = async (handle, size, type) => {
  if ((await readAt(handle, 0, 8)).toString("hex") !== SIGNATURE) reject("signature");
  try {
    const file = await openCompoundFile((at, length) => readAt(handle, at, length), size);
    await checkStorage(file);
    // The same container carries installers (.msi): require the Office stream.
    const main = file.find(type.stream) || (type.altStream && file.find(type.altStream));
    if (!main) reject("signature");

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
    if (error.code === "CFB") reject("corrupt");
    throw error;
  }
};

module.exports = { inspectOffice97, checkEmbedded };
