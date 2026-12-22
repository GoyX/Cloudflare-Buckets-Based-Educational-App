/** The browser-side ZIP reader (it runs in Node too: same streams, same File). */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const files = require("./helpers/files.js");

require("../src/public/js/documentZip.js");
const { expand, isZip } = globalThis.OHS.docZip;

const rules = { zip: true, extensions: ["pdf", "docx", "txt"], maxBytes: 1024 * 1024 };
const zipFile = (entries, name = "pack.zip") => new File([files.makeZip(entries)], name);
const open = async (entries) => (await expand([zipFile(entries)], rules))[0];
const names = (batch) => batch.files.map((f) => f.name);

test("a ZIP is replaced by the files inside it, in the chosen order", async () => {
  const pdf = files.pdf();
  const batches = await expand(
    [new File(["a"], "first.txt"), zipFile([{ name: "folder/deep/notes.pdf", data: pdf }, { name: "ملاحظات.txt", data: "hello" }]), new File(["b"], "last.txt")],
    rules,
  );
  assert.deepEqual(batches.map((b) => [b.from, names(b)]), [[null, ["first.txt"]], ["pack.zip", ["notes.pdf", "ملاحظات.txt"]], [null, ["last.txt"]]]);
  assert.deepEqual(Buffer.from(await batches[1].files[0].arrayBuffer()), pdf);
  assert.equal(await batches[1].files[1].text(), "hello");
});

test("folders, system clutter, other types and oversized files are left out and reported", async () => {
  const batch = await open([
    { name: "folder/", data: "" },
    { name: "__MACOSX/._notes.pdf", data: "x" },
    { name: ".DS_Store", data: "x" },
    { name: "~$draft.docx", data: "x" },
    { name: "keep.txt", data: "k" },
    { name: "setup.exe", data: "MZ" },
    { name: "inner.zip", data: "PK" },
    { name: "huge.txt", data: Buffer.alloc(rules.maxBytes + 1) },
    { name: "empty.txt", data: "" },
  ]);
  assert.deepEqual(names(batch), ["keep.txt"]);
  assert.equal(batch.error, "");
  assert.match(batch.skipped.join(" "), /setup\.exe.*inner\.zip/);
  assert.match(batch.skipped.join(" "), /huge\.txt.*empty\.txt/);
  assert.doesNotMatch(batch.skipped.join(" "), /DS_Store|MACOSX|draft/);
});

test("password, damage, lying sizes and nothing usable stop the whole archive", async () => {
  const good = files.makeZip([{ name: "a.txt", data: "a".repeat(5000) }]);
  const lying = Buffer.from(good);
  // the directory claims 10 bytes; inflating gives 5000
  lying.writeUInt32LE(10, lying.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
  const cases = {
    locked: zipFile([{ name: "a.txt", data: "a", encrypted: true }]),
    lying: new File([lying], "l.zip"),
    truncated: new File([good.subarray(0, good.length - 30)], "t.zip"),
    nonsense: new File(["not a zip"], "n.zip"),
    useless: zipFile([{ name: "a.exe", data: "a" }]),
    crowded: zipFile(Array.from({ length: 101 }, (_, i) => ({ name: `${i}.txt`, data: "a" }))),
  };
  for (const [label, file] of Object.entries(cases)) {
    const [batch] = await expand([file], rules);
    assert.ok(batch.error, label);
    assert.equal(batch.files.length, 0, label);
  }
});

test("ZIP can be switched off", () => {
  assert.equal(isZip({ name: "A.ZIP" }, rules), true);
  assert.equal(isZip({ name: "a.zip" }, { ...rules, zip: false }), false);
});

test("stored (uncompressed) entries work", async () => {
  // the helper deflates; rebuild one entry as "stored" by hand
  const data = Buffer.from("plain");
  const name = Buffer.from("s.txt");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  const [batch] = await expand([new File([Buffer.concat([local, name, data, central, name, end])], "s.zip")], rules);
  assert.equal(await batch.files[0].text(), "plain");
});
