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
const ole = (streamName, extra = "") =>
  Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(504), Buffer.from(streamName, "utf16le"), Buffer.alloc(64), Buffer.from(extra, "utf16le")]);

module.exports = { makeZip, pdf, docx, pptx, xlsx, odt, ole, office };
