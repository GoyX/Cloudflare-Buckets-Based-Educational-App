/** Tiny but genuine sample files for upload tests. */
const zlib = require("zlib");

/** Minimal ZIP writer: [{ name, data, store, encrypted, declaredSize, localName }] */
function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const data = Buffer.from(e.data || "");
    const packed = e.store ? data : zlib.deflateRawSync(data);
    const name = Buffer.from(e.name);
    const localName = Buffer.from(e.localName || e.name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(e.encrypted ? 1 : 0, 6);
    head.writeUInt16LE(e.store ? 0 : 8, 8);
    head.writeUInt32LE(zlib.crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(e.declaredSize ?? data.length, 22);
    head.writeUInt16LE(localName.length, 26);
    locals.push(head, localName, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(e.encrypted ? 1 : 0, 8);
    dir.writeUInt16LE(e.store ? 0 : 8, 10);
    dir.writeUInt32LE(zlib.crc32(data), 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(e.declaredSize ?? data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += 30 + localName.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const pdf = (label = "a", padding = 0) =>
  Buffer.concat([Buffer.from(`%PDF-1.7\n% ${label}\n1 0 obj << >> endobj\n`), Buffer.alloc(padding, 0x20), Buffer.from("\n%%EOF\n")]);

const contentTypes = (extra = "") => `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${extra}</Types>`;
const office = (part, extraEntries = [], types = "") =>
  makeZip([{ name: "[Content_Types].xml", data: contentTypes(types) }, { name: part, data: "<x/>" }, ...extraEntries]);
const docx = (extra, types) => office("word/document.xml", extra, types);
const pptx = () => office("ppt/presentation.xml");
const xlsx = () => office("xl/workbook.xml");
const odt = (extra = []) =>
  makeZip([{ name: "mimetype", data: "application/vnd.oasis.opendocument.text", store: true }, { name: "content.xml", data: "<x/>" }, ...extra]);
/** Minimal OLE compound file writer: { "Stream": data, "Storage/Stream": data }. */
function compound(streams) {
  const SIZE = 512;
  const END = 0xfffffffe;
  const entries = [{ name: "Root Entry", type: 5 }];
  const storages = new Set();
  for (const [path, data] of Object.entries(streams)) {
    const parts = path.split("/");
    for (const name of parts.slice(0, -1)) if (!storages.has(name)) storages.add(name) && entries.push({ name, type: 1 });
    entries.push({ name: parts.at(-1), type: 2, data: Buffer.from(data) });
  }
  const sectors = [];
  const fat = [];
  const chainOf = (target, table, data, unit) => {
    const count = Math.ceil(data.length / unit);
    if (!count) return END;
    const start = target.length;
    for (let i = 0; i < count; i++) {
      const block = Buffer.alloc(unit);
      data.copy(block, 0, i * unit, (i + 1) * unit);
      target.push(block);
      table.push(i === count - 1 ? END : start + i + 1);
    }
    return start;
  };
  const mini = [];
  const miniFat = [];
  for (const e of entries) {
    if (e.type !== 2) continue;
    e.size = e.data.length;
    e.start = e.size < 4096 ? chainOf(mini, miniFat, e.data, 64) : chainOf(sectors, fat, e.data, SIZE);
  }
  const words = (values, unit) => {
    const out = Buffer.alloc(Math.ceil((values.length * 4) / unit) * unit, 0xff);
    values.forEach((v, i) => out.writeUInt32LE(v >>> 0, i * 4));
    return out;
  };
  const miniStream = Buffer.concat(mini);
  entries[0].size = miniStream.length;
  entries[0].start = chainOf(sectors, fat, miniStream, SIZE);
  const miniFatBytes = words(miniFat, SIZE);
  const miniFatStart = chainOf(sectors, fat, miniFatBytes, SIZE);
  const directory = Buffer.alloc(Math.ceil((entries.length * 128) / SIZE) * SIZE);
  entries.forEach((e, i) => {
    const at = i * 128;
    directory.write(e.name, at, "utf16le");
    directory.writeUInt16LE((e.name.length + 1) * 2, at + 64);
    directory[at + 66] = e.type;
    directory[at + 67] = 1;
    directory.writeUInt32LE(0xffffffff, at + 68);
    directory.writeUInt32LE(i > 0 && i + 1 < entries.length ? i + 1 : 0xffffffff, at + 72);
    directory.writeUInt32LE(i === 0 && entries.length > 1 ? 1 : 0xffffffff, at + 76);
    directory.writeUInt32LE(e.type === 1 ? 0 : e.start, at + 116);
    directory.writeUInt32LE(e.size || 0, at + 120);
  });
  const directoryStart = chainOf(sectors, fat, directory, SIZE);
  let fatCount = 1;
  while (fatCount * (SIZE / 4) < sectors.length + fatCount) fatCount++;
  const fatStart = sectors.length;
  for (let i = 0; i < fatCount; i++) fat.push(0xfffffffd);
  const header = Buffer.alloc(SIZE);
  Buffer.from("d0cf11e0a1b11ae1", "hex").copy(header);
  [[24, 0x3e], [26, 3], [28, 0xfffe], [30, 9], [32, 6]].forEach(([at, v]) => header.writeUInt16LE(v, at));
  [[44, fatCount], [48, directoryStart], [56, 4096], [60, miniFatStart], [64, miniFat.length ? miniFatBytes.length / SIZE : 0], [68, END], [72, 0]].forEach(([at, v]) => header.writeUInt32LE(v >>> 0, at));
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i < fatCount ? fatStart + i : 0xffffffff, 76 + i * 4);
  return Buffer.concat([header, ...sectors, words(fat, SIZE)]);
}

// ---- the three binary Office formats, reduced to what inspection reads
const wordStart = (flags = 0) => {
  const fib = Buffer.alloc(32);
  fib.writeUInt16LE(0xa5ec, 0);
  fib.writeUInt16LE(flags, 10);
  return fib;
};
const doc = (streams = {}, flags) => compound({ WordDocument: wordStart(flags), "1Table": "t", ...streams });

const biff = (type, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(type, 0);
  head.writeUInt16LE(body.length, 2);
  return Buffer.concat([head, body]);
};
/** kind: 0 worksheet, 1 Excel 4.0 macro sheet, 6 VBA module */
const workbook = (kind = 0, extra = []) =>
  Buffer.concat([biff(0x0809, Buffer.alloc(16)), ...extra, biff(0x0085, Buffer.from([0, 0, 0, 0, 0, kind, 2, 0, 83, 49])), biff(0x000a)]);
const xls = (kind, extra, streams = {}) => compound({ Workbook: workbook(kind, extra), ...streams });

const atom = (verInstance, type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt16LE(verInstance, 0);
  head.writeUInt16LE(type, 2);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
const clickAction = (action) => atom(0, 0x0ff3, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, action, 0, 0, 0, 0, 0, 0, 0]));
const vbaInfo = (hasMacros) => atom(2, 0x0400, Buffer.from([1, 0, 0, 0, hasMacros, 0, 0, 0, 2, 0, 0, 0]));
/** A stored object (embedded file or VBA project): deflated unless raw. */
const storedObject = (bytes, raw) => {
  if (raw) return atom(0, 0x1011, bytes);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(bytes.length, 0);
  return atom(0x10, 0x1011, Buffer.concat([size, zlib.deflateSync(bytes)]));
};
const ppt = (records = [], token = 0xe391c05f) => {
  const user = Buffer.alloc(28);
  user.writeUInt32LE(20, 8);
  user.writeUInt32LE(token, 12);
  return compound({ "PowerPoint Document": Buffer.concat([atom(0x0f, 0x03e8, Buffer.alloc(64)), ...records]), "Current User": user });
};

/** A PDF skeleton around the given objects. */
const pdfWith = (...objects) => Buffer.concat([Buffer.from("%PDF-1.7\n"), ...objects.map((o) => Buffer.from(o)), Buffer.from("\n%%EOF\n")]);
const pdfStream = (dictionary, data) => Buffer.concat([Buffer.from(`9 0 obj << ${dictionary} /Length ${data.length} >> stream\n`), Buffer.from(data), Buffer.from("\nendstream endobj\n")]);

/** The stream of an OLE "package": a whole file carried inside a document, under its names. */
const olePackage = (name, { content = "data", unicodeName } = {}) => {
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const text = (s) => Buffer.from(s + "\0", "latin1");
  const temp = text("C:\\Temp\\" + name);
  const parts = [Buffer.from([2, 0]), text(name), text("C:\\Users\\x\\" + name), Buffer.from([0, 0, 3, 0]), u32(temp.length), temp, u32(content.length), Buffer.from(content)];
  if (unicodeName) parts.push(u32(unicodeName.length), Buffer.from(unicodeName, "utf16le"));
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length), body]);
};

module.exports = { olePackage, makeZip, pdf, docx, pptx, xlsx, odt, office, compound, doc, xls, ppt, workbook, biff, clickAction, vbaInfo, storedObject, pdfWith, pdfStream };
