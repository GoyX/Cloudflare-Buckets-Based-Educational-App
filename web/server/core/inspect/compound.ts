/**
 * A small reader for OLE compound files: the container of .doc / .xls / .ppt and
 * of objects embedded in newer Office files. Inspection only needs the names of
 * the entries and the bytes of a stream. Every chain and size is bounded, because
 * the input is hostile until proven otherwise.
 */
export const SIGNATURE = "d0cf11e0a1b11ae1";
const LAST_SECTOR = 0xfffffffa; // values from here up are markers, not sector numbers
const MAX_DIRECTORY = 10 * 1024 * 1024;

const corrupt = () => Object.assign(new Error("not a valid compound file"), { code: "CFB" });

export interface CompoundEntry { name: string; type: number; start: number; size: number }
export type CompoundFile = Awaited<ReturnType<typeof openCompoundFile>>;

export const openCompoundFile = async (read: (position: number, length: number) => Promise<Buffer>, size: number) => {
  const header = await read(0, 512);
  if (header.length < 512 || header.toString("hex", 0, 8) !== SIGNATURE) throw corrupt();
  const shift = header.readUInt16LE(30);
  if (shift !== 9 && shift !== 12) throw corrupt();
  const sectorSize = 1 << shift;
  const sectorCount = Math.ceil(size / sectorSize);
  const position = (sector: number) => (sector + 1) * sectorSize;
  const sector = async (n: number) => {
    if (n >= sectorCount) throw corrupt();
    const block = await read(position(n), sectorSize);
    // the very last sector of a file may be written short
    return block.length < sectorSize ? Buffer.concat([block, Buffer.alloc(sectorSize - block.length)]) : block;
  };

  // The FAT's own sectors: 109 listed in the header, the rest in a DIFAT chain.
  const fatSectors: number[] = [];
  const collect = (buffer: Buffer, from: number, to: number) => {
    for (let at = from; at < to; at += 4) {
      const n = buffer.readUInt32LE(at);
      if (n < LAST_SECTOR) fatSectors.push(n);
    }
  };
  collect(header, 76, 512);
  let difat = header.readUInt32LE(68);
  for (let hops = 0; difat < LAST_SECTOR; hops++) {
    if (hops > sectorCount) throw corrupt();
    const block = await sector(difat);
    collect(block, 0, sectorSize - 4);
    difat = block.readUInt32LE(sectorSize - 4);
  }
  if (fatSectors.length > sectorCount) throw corrupt();
  const blocks: Buffer[] = [];
  for (const n of fatSectors) blocks.push(await sector(n));
  const fat = Buffer.concat(blocks);

  const chain = (table: Buffer, start: number, limit: number) => {
    const list: number[] = [];
    for (let n = start; n < LAST_SECTOR; n = table.readUInt32LE(n * 4)) {
      if (list.length >= limit || n * 4 + 4 > table.length) throw corrupt(); // loops end here
      list.push(n);
    }
    return list;
  };

  const readSectors = async (start: number, length: number) => {
    const list = chain(fat, start, sectorCount);
    const parts: Buffer[] = [];
    let have = 0;
    for (let i = 0; i < list.length && have < length; ) {
      let j = i + 1;
      while (j < list.length && list[j] === list[j - 1]! + 1) j++; // one read per contiguous run
      if (list[j - 1]! >= sectorCount) throw corrupt();
      const part = await read(position(list[i]!), Math.min((j - i) * sectorSize, length - have));
      parts.push(part);
      have += part.length;
      i = j;
    }
    return Buffer.concat(parts);
  };

  const directoryStart = header.readUInt32LE(48);
  // Longer than the cap is refused: cutting it short would hide entries from inspection.
  const directorySectors = chain(fat, directoryStart, Math.ceil(MAX_DIRECTORY / sectorSize)).length;
  const directory = await readSectors(directoryStart, directorySectors * sectorSize);
  const entries: CompoundEntry[] = [];
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const type = directory[at + 66]; // 1 storage, 2 stream, 5 root
    if (type !== 1 && type !== 2 && type !== 5) continue;
    const nameBytes = Math.min(64, directory.readUInt16LE(at + 64));
    entries.push({
      name: directory.toString("utf16le", at, at + Math.max(0, nameBytes - 2)),
      type,
      start: directory.readUInt32LE(at + 116),
      size: directory.readUInt32LE(at + 120),
    });
  }
  const root = entries.find((e) => e.type === 5);
  if (!root) throw corrupt();

  // Streams below the cutoff live in 64-byte pieces inside the root entry's stream.
  let mini: { data: Buffer; table: Buffer } | null = null;
  const loadMini = async () => {
    if (root.size > size) throw corrupt();
    const count = header.readUInt32LE(64);
    if (count > sectorCount) throw corrupt();
    return {
      data: await readSectors(root.start, root.size),
      table: await readSectors(header.readUInt32LE(60), count * sectorSize),
    };
  };

  const bytesOf = async (entry: CompoundEntry) => {
    if (entry.size >= header.readUInt32LE(56)) return readSectors(entry.start, entry.size);
    const { data, table } = (mini ??= await loadMini());
    const list = chain(table, entry.start, Math.ceil(data.length / 64));
    return Buffer.concat(list.map((n) => data.subarray(n * 64, n * 64 + 64))).subarray(0, entry.size);
  };
  const readStream = async (entry: CompoundEntry) => {
    if (entry.size > size) throw corrupt();
    const data = await bytesOf(entry);
    if (data.length !== entry.size) throw corrupt(); // never inspect less than the file declares
    return data;
  };

  const find = (name: string) => entries.find((e) => e.type === 2 && e.name.toLowerCase() === name.toLowerCase());

  return { entries, find, size, read: readStream };
};
