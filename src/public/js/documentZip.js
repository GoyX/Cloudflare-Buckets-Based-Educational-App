/*
 * ZIP files are unpacked here, in the admin's browser: the server spends nothing on
 * them and never accepts an archive. Each file inside is then uploaded and checked
 * like any other, so nothing here is relied on for security.
 */
(function (root) {
  "use strict";

  const LIMITS = { entries: 1000, files: 100, totalBytes: 500 * 1024 * 1024, directoryBytes: 4 * 1024 * 1024 };
  const JUNK = /(^|\/)(__MACOSX\/|\.|~\$|Thumbs\.db$|desktop\.ini$)/i;

  const stop = (message) => {
    throw Object.assign(new Error(message), { zip: true });
  };
  const BROKEN = "الملف المضغوط تالف";

  const isZip = (file, rules) => !!rules.zip && /\.zip$/i.test(file.name);

  const view = async (blob, start, length) => {
    const buffer = await blob.slice(start, start + length).arrayBuffer();
    return new DataView(buffer);
  };

  /** UTF-8 where the bytes are UTF-8; otherwise the Arabic Windows code page. */
  const decodeName = (bytes) => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (e) {
      return new TextDecoder("windows-1256").decode(bytes);
    }
  };

  /** The list of entries from the directory at the end of the archive. */
  const directoryOf = async (zip) => {
    const tailLength = Math.min(zip.size, 65557);
    const tail = await view(zip, zip.size - tailLength, tailLength);
    let end = -1;
    for (let at = tail.byteLength - 22; at >= 0; at--) {
      if (tail.getUint32(at, true) === 0x06054b50) {
        end = at;
        break;
      }
    }
    if (end < 0) stop(BROKEN);
    const count = tail.getUint16(end + 10, true);
    const size = tail.getUint32(end + 12, true);
    const offset = tail.getUint32(end + 16, true);
    if (count > LIMITS.entries || size > LIMITS.directoryBytes || offset === 0xffffffff) stop("الملف المضغوط يحوي أكثر مما يمكن فكّه");
    if (offset + size > zip.size) stop(BROKEN);

    const directory = await view(zip, offset, size);
    const entries = [];
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (at + 46 > size || directory.getUint32(at, true) !== 0x02014b50) stop(BROKEN);
      const nameLength = directory.getUint16(at + 28, true);
      const entry = {
        encrypted: (directory.getUint16(at + 8, true) & 1) === 1,
        method: directory.getUint16(at + 10, true),
        packed: directory.getUint32(at + 20, true),
        size: directory.getUint32(at + 24, true),
        offset: directory.getUint32(at + 42, true),
        name: decodeName(new Uint8Array(directory.buffer, at + 46, Math.min(nameLength, size - at - 46))),
      };
      entries.push(entry);
      at += 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
    }
    return entries;
  };

  /** One entry's bytes. The output is counted, so a lying size cannot run away. */
  const extract = async (zip, entry) => {
    const header = await view(zip, entry.offset, 30);
    if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) stop(BROKEN);
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    if (start + entry.packed > zip.size) stop(BROKEN);
    const data = zip.slice(start, start + entry.packed);
    if (entry.method === 0) {
      if (data.size !== entry.size) stop(BROKEN);
      return [data];
    }
    if (entry.method !== 8) stop("طريقة الضغط غير مدعومة");

    let inflater;
    try {
      inflater = new DecompressionStream("deflate-raw");
    } catch (e) {
      stop("متصفحك لا يستطيع فك الضغط. فكّ الملف على جهازك ثم ارفع ما بداخله");
    }
    const reader = data.stream().pipeThrough(inflater).getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > entry.size) {
          reader.cancel().catch(() => {});
          stop(BROKEN);
        }
        chunks.push(value);
      }
    } catch (e) {
      if (e.zip) throw e;
      stop(BROKEN);
    }
    if (total !== entry.size) stop(BROKEN);
    return chunks;
  };

  const some = (names) => {
    // each name is isolated so that Latin names do not reorder the Arabic around them
    const shown = names.slice(0, 5).map((name) => "\u2068" + name + "\u2069").join("، ");
    return names.length > 5 ? shown + " و" + (names.length - 5) + " غيرها" : shown;
  };

  /** @returns {Promise<{files: File[], skipped: string[]}>} */
  const unzip = async (zip, rules) => {
    const entries = (await directoryOf(zip)).filter((e) => !/[\/\\]$/.test(e.name) && !JUNK.test(e.name));
    if (entries.some((e) => e.encrypted)) stop("الملف المضغوط محمي بكلمة مرور");

    const usable = [];
    const unsupported = [];
    const large = [];
    for (const entry of entries) {
      // Folders are dropped: only the file's own name is kept.
      const name = entry.name.split(/[\/\\]/).pop();
      const match = /\.([A-Za-z0-9]{1,8})$/.exec(name);
      if (!match || !rules.extensions.includes(match[1].toLowerCase())) unsupported.push(name);
      else if (!entry.size || entry.size > rules.maxBytes) large.push(name);
      else usable.push(Object.assign({ base: name }, entry));
    }
    const skipped = [];
    if (unsupported.length) skipped.push("تُجوهلت أنواع غير مدعومة: " + some(unsupported));
    if (large.length) skipped.push("تُجوهلت ملفات فارغة أو أكبر من الحد: " + some(large));
    if (!usable.length) stop("لا يوجد بداخله ملف يمكن رفعه");
    if (usable.length > LIMITS.files || usable.reduce((sum, e) => sum + e.size, 0) > LIMITS.totalBytes) {
      stop("محتواه أكبر من أن يُفك دفعة واحدة. قسّمه ثم ارفع");
    }

    const files = [];
    for (const entry of usable) files.push(new File(await extract(zip, entry), entry.base));
    return { files, skipped };
  };

  /**
   * Chosen files, with each archive replaced by what is inside it. Returned as
   * batches in the chosen order: {from: archive name or null, files, skipped, error}.
   */
  const expand = async (chosen, rules) => {
    const batches = [];
    let plain = null;
    for (const file of chosen) {
      if (!isZip(file, rules)) {
        if (!plain) batches.push((plain = { from: null, files: [], skipped: [], error: "" }));
        plain.files.push(file);
        continue;
      }
      plain = null;
      try {
        batches.push(Object.assign({ from: file.name, error: "" }, await unzip(file, rules)));
      } catch (e) {
        batches.push({ from: file.name, files: [], skipped: [], error: e.zip ? e.message : BROKEN });
      }
    }
    return batches;
  };

  root.OHS = root.OHS || {};
  root.OHS.docZip = { isZip, expand };
})(typeof window === "undefined" ? globalThis : window);
