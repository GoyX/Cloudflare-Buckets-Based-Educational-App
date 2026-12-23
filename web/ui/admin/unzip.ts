/**
 * ZIP files are unpacked here, in the admin's browser: the server never accepts an archive. Each file inside is then
 * uploaded and checked like any other, so nothing here is relied on for security.
 */
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import type { Rules } from "@/server/core/admin/files";

type T = AdminText["files"];
const LIMITS = { entries: 1000, files: 100, totalBytes: 500 * 1024 * 1024, directoryBytes: 4 * 1024 * 1024 };
const JUNK = /(^|\/)(__MACOSX\/|\.|~\$|Thumbs\.db$|desktop\.ini$)/i;
class Stop extends Error { constructor(public why: keyof T) { super(why); } }
const stop = (why: keyof T): never => { throw new Stop(why); };
interface Entry { encrypted: boolean; method: number; packed: number; size: number; offset: number; name: string }
export const isZip = (file: File, rules: Rules) => rules.zip && /\.zip$/i.test(file.name);
export const extension = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]!.toLowerCase() ?? "";
const view = async (blob: Blob, start: number, length: number) => new DataView(await blob.slice(start, start + length).arrayBuffer());
/** UTF-8 where the bytes are UTF-8; otherwise the Arabic Windows code page. */
const nameOf = (bytes: Uint8Array<ArrayBuffer>) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1256").decode(bytes); } };

const directoryOf = async (zip: File): Promise<Entry[]> => {
  const tail = await view(zip, Math.max(0, zip.size - 65_557), 65_557);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) stop("zipBroken");
  const [entries, size, offset] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  if (entries > LIMITS.entries || size > LIMITS.directoryBytes || offset === 0xffffffff) stop("zipBig");
  if (offset + size > zip.size) stop("zipBroken");
  const list = await view(zip, offset, size);
  const found: Entry[] = [];
  let at = 0;
  for (let i = 0; i < entries; i++) {
    if (at + 46 > size || list.getUint32(at, true) !== 0x02014b50) stop("zipBroken");
    const length = list.getUint16(at + 28, true);
    found.push({ encrypted: (list.getUint16(at + 8, true) & 1) === 1, method: list.getUint16(at + 10, true), packed: list.getUint32(at + 20, true), size: list.getUint32(at + 24, true), offset: list.getUint32(at + 42, true), name: nameOf(new Uint8Array(list.buffer, at + 46, Math.min(length, size - at - 46))) });
    at += 46 + length + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
  }
  return found;
};
/** One file's bytes. The output is counted, so a false size cannot run away. */
const extract = async (zip: File, entry: Entry): Promise<BlobPart[]> => {
  const header = await view(zip, entry.offset, 30);
  if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) stop("zipBroken");
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  if (start + entry.packed > zip.size) stop("zipBroken");
  const data = zip.slice(start, start + entry.packed);
  if (entry.method === 0) return data.size === entry.size ? [data] : stop("zipBroken");
  if (entry.method !== 8) stop("zipMethod");
  let inflater: DecompressionStream;
  try { inflater = new DecompressionStream("deflate-raw"); } catch { return stop("zipBrowser"); }
  const reader = data.stream().pipeThrough(inflater).getReader();
  const chunks: BlobPart[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => stop("zipBroken"));
    if (done) break;
    total += value.byteLength;
    if (total > entry.size) { reader.cancel().catch(() => {}); stop("zipBroken"); }
    chunks.push(value as BlobPart);
  }
  return total === entry.size ? chunks : stop("zipBroken");
};
/** Each name is isolated, so that Latin names do not reorder the Arabic around them. */
const some = (names: string[], t: T) => names.slice(0, 5).map((name) => `\u2068${name}\u2069`).join("، ") + (names.length > 5 ? ` ${fill(t.others, { n: names.length - 5 })}` : "");
const unzip = async (zip: File, rules: Rules, t: T) => {
  const entries = (await directoryOf(zip)).filter((e) => !/[/\\]$/.test(e.name) && !JUNK.test(e.name));
  if (entries.some((e) => e.encrypted)) stop("zipSecret");
  const [usable, unsupported, large]: [Entry[], string[], string[]] = [[], [], []];
  for (const entry of entries) {
    const name = entry.name.split(/[/\\]/).pop()!; // folders are dropped: only the file's own name is kept
    if (!rules.extensions.includes(extension(name))) unsupported.push(name);
    else if (!entry.size || entry.size > rules.maxBytes) large.push(name);
    else usable.push({ ...entry, name });
  }
  const skipped = [...(unsupported.length ? [fill(t.zipSkippedType, { names: some(unsupported, t) })] : []), ...(large.length ? [fill(t.zipSkippedSize, { names: some(large, t) })] : [])];
  if (!usable.length) stop("zipNothing");
  if (usable.length > LIMITS.files || usable.reduce((sum, e) => sum + e.size, 0) > LIMITS.totalBytes) stop("zipBig");
  const files: File[] = [];
  for (const entry of usable) files.push(new File(await extract(zip, entry), entry.name));
  return { files, skipped };
};
export interface Batch { from: string | null; files: File[]; skipped: string[] }
/** The chosen files, with each archive replaced by what is inside it, in the chosen order. */
export const expand = async (chosen: File[], rules: Rules, t: T): Promise<Batch[]> => {
  const batches: Batch[] = [];
  for (const file of chosen) {
    if (isZip(file, rules)) {
      try { batches.push({ from: file.name, ...(await unzip(file, rules, t)) }); } catch (error) { batches.push({ from: file.name, files: [], skipped: [t[error instanceof Stop ? error.why : "zipBroken"] as string] }); }
    } else if (batches.at(-1)?.from === null) batches.at(-1)!.files.push(file);
    else batches.push({ from: null, files: [file], skipped: [] });
  }
  return batches;
};
