/**
 * Course documents over real HTTP: the real app, fake database, in-memory R2.
 * (tests/documents.live.test.js repeats the storage and race guarantees against
 * real MongoDB and an S3 server.)
 */
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const net = require("net");
const path = require("path");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");
const { createFakeR2 } = require("./helpers/fakeR2.js");
const files = require("./helpers/files.js");

// The admin used here is a super admin: diagnostics and course deletion are theirs alone.
const env = setup({ R2_DOCUMENTS_BUCKET: "docs-private", DOCUMENT_MAX_MB: "8", SUPER_ADMIN_EMAILS: "admin@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));

const r2 = createFakeR2();
S("utils/videoDelivery.js").__setSend(r2.send);
const store = S("utils/documentStore.js");
const downloads = S("controllers/documentDownload.controllers.js");
const { ObjectId } = require("mongoose").Types;

const PASSWORD = "Correct-Horse-Battery-9";
let ids;
const open = [];
const client = async () => {
  const c = await start(app);
  open.push(c);
  return c;
};
after(async () => Promise.all(open.map((c) => c.close())));

beforeEach(async () => {
  Object.values(models).forEach((m) => m.reset());
  r2.reset();
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();
  downloads._setRevalidationForTests({ bytes: 4 * 1024 * 1024, ms: 5000 });

  ids = {
    course: new ObjectId(), chapter: new ObjectId(), lecture: new ObjectId(), lecture2: new ObjectId(), chapter2: new ObjectId(),
    other: new ObjectId(), otherChapter: new ObjectId(), otherLecture: new ObjectId(),
  };
  const lecture = (_id, n) => ({ _id, title: `Lecture ${n}`, videoId: `${n}1111111-1111-4111-8111-111111111111`, keyHex: "0".repeat(32), documentsLocked: false, qualities: [] });
  models.Course.docs.push(
    { _id: ids.course, title: "Anatomy", description: "d", price: 1, lang: "AR", students: 0, documentsLocked: false, learnPoint: [],
      chapters: [
        { _id: ids.chapter, chapTitle: "Chapter 1", documentsLocked: false, videos: [lecture(ids.lecture, 1), lecture(ids.lecture2, 2)] },
        { _id: ids.chapter2, chapTitle: "Chapter 2", documentsLocked: false, videos: [] },
      ] },
    { _id: ids.other, title: "Surgery", description: "d", price: 1, lang: "AR", students: 0, documentsLocked: false, learnPoint: [],
      chapters: [{ _id: ids.otherChapter, chapTitle: "O", documentsLocked: false, videos: [lecture(ids.otherLecture, 3)] }] },
  );
  const password = await bcrypt.hash(PASSWORD, 4);
  const user = (email, extra) => models.User.create({ userName: email.split("@")[0], email, verified: true, password, userId: Math.floor(1e5 + models.User.docs.length), ...extra });
  await user("admin@example.com", { admin: true });
  await user("student@example.com", { courses: [ids.course] });
  await user("outsider@example.com", { courses: [ids.other] });
});

const login = async (email) => {
  const c = await client();
  assert.equal((await c.post("/login", { form: { email, password: PASSWORD } })).status, 302);
  return c;
};
const admin = () => login("admin@example.com");
const student = () => login("student@example.com");
const outsider = () => login("outsider@example.com");

const api = async (c, url, json) => {
  const res = await c.post(url, { json });
  let body = null;
  try { body = JSON.parse(res.text); } catch { /* HTML or empty */ }
  return { status: res.status, body };
};

/** What the browser does with the presigned URL. */
const putToR2 = (documentId, bytes) => {
  const record = models.CourseDocument.docs.find((d) => String(d._id) === documentId);
  r2.put(record.stagingKey, bytes, "docs-private");
};
const reserve = (c, over = {}) =>
  api(c, "/admin/documents/uploads", { courseId: String(ids.course), filename: "notes.pdf", size: files.pdf().length, ...over });
const complete = (c, id) => api(c, `/admin/documents/${id}/complete`, {});

/** Full upload; returns the finished document. `target` is "course" | "chapter" | "lecture". */
const upload = async (c, { bytes = files.pdf(), filename = "notes.pdf", target = "course", ...over } = {}) => {
  const where = target === "course" ? {} : target === "chapter" ? { chapterId: String(ids.chapter) } : { chapterId: String(ids.chapter), videoId: String(ids.lecture) };
  const r = await reserve(c, { filename, size: bytes.length, ...where, ...over });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  putToR2(r.body.document.id, bytes);
  const done = await complete(c, r.body.document.id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body.document;
};
const lock = (c, locked, where = {}) => api(c, "/admin/documents/locks", { courseId: String(ids.course), locked, ...where });
const record = (id) => models.CourseDocument.docs.find((d) => String(d._id) === id);
const rawGet = (c, url, headers = {}) => fetch(c.base + url, { headers: { cookie: c.cookieHeader(), ...headers }, redirect: "manual" });
const download = async (c, id, headers) => {
  const res = await rawGet(c, `/documents/${id}/content`, headers);
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
};

// ------------------------------------------------------------------ upload and authorisation
test("admin uploads a PDF: validated, finalised, served with safe headers and no keys exposed", async () => {
  const a = await admin();
  const s = await student();
  const bytes = files.pdf("lecture three");
  const r = await reserve(a, { filename: "محاضرة ٣ \"ملاحظات\".pdf", size: bytes.length, chapterId: String(ids.chapter), videoId: String(ids.lecture) });
  assert.equal(r.status, 201);
  const url = new URL(r.body.upload.url);
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host", "size and type are signed");
  assert.equal([...url.searchParams.keys()].some((k) => /checksum/i.test(k)), false);
  assert.ok(Number(url.searchParams.get("X-Amz-Expires")) <= 900);
  assert.match(url.pathname, /^\/docs-private\/documents\/staging\/[0-9a-f]{48}$/, "random key in the private bucket, no file name");
  assert.doesNotMatch(JSON.stringify(r.body.document), /staging|documents\/files|objectKey|stagingKey/);

  // nothing is visible to students before the server has verified the object
  assert.equal((await s.get(`/documents/${r.body.document.id}`)).status, 404);
  putToR2(r.body.document.id, bytes);
  assert.equal((await s.get(`/documents/${r.body.document.id}`)).status, 404);
  const done = await complete(a, r.body.document.id);
  assert.equal(done.status, 200);
  const stored = record(done.body.document.id);
  assert.match(stored.checksum, /^[0-9a-f]{64}$/);
  assert.deepEqual(r2.keys(), [`docs-private/${stored.objectKey}`], "staging object removed");

  const res = await download(s, done.body.document.id);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, bytes);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(res.headers.get("content-length"), String(bytes.length));
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="[^"]*"; filename\*=UTF-8''%D9%85/);
  assert.equal(res.headers.get("cache-control"), "private, no-store, no-transform");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
  assert.equal(res.headers.get("content-encoding"), null);
  assert.equal(res.headers.get("etag"), `"${stored.checksum}"`);

  // completing again (lost response) is harmless
  assert.equal((await complete(a, done.body.document.id)).status, 200);
});

test("only admins can manage: students and strangers are refused on every operation", async () => {
  const a = await admin();
  const doc = await upload(a);
  const s = await student();
  const anon = await client();
  const calls = [
    ["/admin/documents/uploads", { courseId: String(ids.course), filename: "x.pdf", size: 10 }],
    [`/admin/documents/${doc.id}/complete`, {}],
    [`/admin/documents/${doc.id}/update`, { title: "hacked", revision: 0 }],
    [`/admin/documents/${doc.id}/delete`, {}],
    ["/admin/documents/reorder", { courseId: String(ids.course), ids: [doc.id] }],
    ["/admin/documents/locks", { courseId: String(ids.course), locked: true }],
  ];
  for (const [url, json] of calls) {
    assert.equal((await api(s, url, json)).status, 403, `student ${url}`);
    assert.equal((await api(anon, url, json)).status, 401, `anonymous ${url}`);
    assert.equal((await a.post(url, { json, csrf: false })).status, 403, `no CSRF token ${url}`);
  }
  assert.equal((await s.get(`/admin/documents/course/${ids.course}`)).status, 403);
  assert.equal(models.CourseDocument.docs.length, 1);
  assert.equal(record(doc.id).title, "notes");
});

// ------------------------------------------------------------------ locks
test("policy: every lock level blocks, and a child can never override a parent", () => {
  const { evaluate } = S("utils/documentPolicy.js");
  const make = (locks) => ({
    course: { _id: "c", documentsLocked: locks.course, chapters: [{ _id: "h", documentsLocked: locks.chapter, videos: [{ _id: "v", documentsLocked: locks.lecture }] }] },
    doc: { courseId: "c", chapterId: "h", videoId: "v", status: "ready", published: true, locked: locks.doc },
  });
  for (let mask = 0; mask < 16; mask++) {
    const locks = { course: !!(mask & 1), chapter: !!(mask & 2), lecture: !!(mask & 4), doc: !!(mask & 8) };
    const result = evaluate({ ...make(locks), isEnrolled: true });
    assert.equal(result.downloadable, mask === 0, JSON.stringify(locks));
    const expected = locks.course ? "course_locked" : locks.chapter ? "section_locked" : locks.lecture ? "lecture_locked" : locks.doc ? "document_locked" : null;
    assert.equal(result.reason, expected);
    assert.equal(evaluate({ ...make(locks), isAdmin: true }).downloadable, true);
    assert.equal(evaluate({ ...make(locks), isEnrolled: false }).downloadable, false);
  }
  const base = make({});
  assert.equal(evaluate({ ...base, doc: { ...base.doc, published: false }, isEnrolled: true }).visible, false);
  assert.equal(evaluate({ ...base, doc: { ...base.doc, status: "pending" }, isAdmin: true }).downloadable, false);
  assert.equal(evaluate({ ...base, doc: { ...base.doc, videoId: "gone" }, isEnrolled: true }).reason, "not_found");
  assert.equal(evaluate({ ...base, course: { ...base.course, _id: "d" }, isEnrolled: true }).reason, "not_found");
});

test("locked course, chapter, lecture or document cannot be downloaded", async () => {
  const a = await admin();
  const s = await student();
  const doc = await upload(a, { target: "lecture" });
  const status = async () => (await s.get(`/documents/${doc.id}/content`)).status;
  assert.equal(await status(), 200);

  const where = { course: {}, chapter: { chapterId: String(ids.chapter) }, lecture: { chapterId: String(ids.chapter), videoId: String(ids.lecture) } };
  for (const [level, target] of Object.entries(where)) {
    assert.equal((await lock(a, true, target)).status, 200);
    const meta = await s.get(`/documents/${doc.id}`);
    assert.equal(meta.status, 403, level);
    assert.equal(JSON.parse(meta.text).reason, level === "chapter" ? "section_locked" : `${level}_locked`);
    assert.equal(await status(), 403, level);
    // unlocking the document itself does not get around the parent
    const current = record(doc.id).revision;
    assert.equal((await api(a, `/admin/documents/${doc.id}/update`, { locked: false, revision: current })).status, 200);
    assert.equal(await status(), 403, `${level}: child unlock`);
    assert.equal((await a.get(`/documents/${doc.id}/content`)).status, 200, "admins still preview");
    assert.equal((await lock(a, false, target)).status, 200);
    assert.equal(await status(), 200);
  }
  await api(a, `/admin/documents/${doc.id}/update`, { locked: true, revision: record(doc.id).revision });
  assert.equal(await status(), 403);

  // a lock on a sibling lecture changes nothing here
  await api(a, `/admin/documents/${doc.id}/update`, { locked: false, revision: record(doc.id).revision });
  await lock(a, true, { chapterId: String(ids.chapter), videoId: String(ids.lecture2) });
  assert.equal(await status(), 200);
  assert.equal(models.Course.docs[0].chapters[0].videos[0].documentsLocked, false);
});

test("unpublished documents are invisible to students", async () => {
  const a = await admin();
  const s = await student();
  const doc = await upload(a, { published: false, title: "Secret draft" });
  assert.equal((await s.get(`/documents/${doc.id}`)).status, 404);
  assert.equal((await s.get(`/documents/${doc.id}/content`)).status, 404);
  assert.doesNotMatch((await s.get(`/course/${ids.course}`)).text, /Secret draft/);
  assert.equal((await a.get(`/documents/${doc.id}/content`)).status, 200);
  await api(a, `/admin/documents/${doc.id}/update`, { published: true, revision: 0 });
  assert.equal((await s.get(`/documents/${doc.id}/content`)).status, 200);
});

test("changing ids does not cross courses or bypass authentication", async () => {
  const a = await admin();
  const mine = await upload(a, { title: "Mine" });
  const theirs = await upload(a, { title: "Theirs", courseId: String(ids.other), bytes: files.pdf("other") });
  const s = await student();
  const o = await outsider();
  const anon = await client();
  for (const url of [`/documents/${theirs.id}`, `/documents/${theirs.id}/content`]) assert.equal((await s.get(url)).status, 403, url);
  for (const url of [`/documents/${mine.id}`, `/documents/${mine.id}/content`]) {
    assert.equal((await o.get(url)).status, 403, url);
    assert.equal((await anon.get(url)).status, 401, url);
  }
  assert.equal((await s.get(`/documents/${new ObjectId()}`)).status, 404);
  assert.equal((await s.get("/documents/not-an-id/content")).status, 404);
  assert.equal((await s.get("/documents/..%2F..%2Fetc%2Fpasswd")).status, 404);

  // a lecture of another course cannot be named as the destination
  const crossed = await reserve(a, { chapterId: String(ids.otherChapter), videoId: String(ids.otherLecture) });
  assert.equal(crossed.status, 404);
  const crossedReplace = await reserve(a, { courseId: String(ids.other), replaceId: mine.id });
  assert.equal(crossedReplace.status, 404, "cannot replace a document through another course");
});

test("the admin can publish a flagged PDF, but not overrule macros or a wrong file", async () => {
  const a = await admin();
  const send = async (bytes, filename, body = {}) => {
    const r = await reserve(a, { filename, size: bytes.length });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    putToR2(r.body.document.id, bytes);
    return api(a, `/admin/documents/${r.body.document.id}/complete`, body);
  };
  const scripted = files.pdfWith("1 0 obj << /S /JavaScript /JS (this.print\\(\\)) >> endobj");

  const refused = await send(scripted, "form.pdf");
  assert.equal(refused.status, 422);
  assert.equal(refused.body.waivable, true);
  assert.match(refused.body.error, /\(JavaScript\)/);
  assert.equal((await send(scripted, "form.pdf", { trusted: "yes" })).status, 422, "only a real true counts");
  assert.deepEqual(r2.keys(), [], "nothing is kept from a refusal");

  const accepted = await send(scripted, "form.pdf", { trusted: true });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.document.status, "ready");

  const macros = files.docx([{ name: "word/vbaProject.bin", data: "x" }]);
  const still = await send(macros, "macros.docx", { trusted: true });
  assert.equal(still.status, 422);
  assert.equal(still.body.waivable, undefined);
  const fake = await send(Buffer.from("MZ not a pdf"), "fake.pdf", { trusted: true });
  assert.equal(fake.status, 422);
});

test("course and watch pages list files for enrolled students only; locked rows carry no id or link", async () => {
  const a = await admin();
  const open_ = await upload(a, { title: "Syllabus" });
  const chapterDoc = await upload(a, { title: "Chapter reading", target: "chapter", bytes: files.pdf("c") });
  const lectureDoc = await upload(a, { title: "Slides", target: "lecture", bytes: files.pdf("l") });
  await api(a, `/admin/documents/${lectureDoc.id}/update`, { locked: true, revision: 0 });

  const s = await student();
  const watch = (await s.get(`/watch/${ids.course}/${ids.lecture}`)).text;
  for (const title of ["Syllabus", "Chapter reading", "Slides"]) assert.match(watch, new RegExp(title));
  assert.match(watch, new RegExp(`/documents/${open_.id}/content`));
  assert.match(watch, new RegExp(`/documents/${chapterDoc.id}/content`));
  assert.doesNotMatch(watch, new RegExp(lectureDoc.id), "locked: no id anywhere in the page");
  // one collapsible section holds them all
  const box = /<details class="chapter attachments">[\s\S]*?<\/details>/.exec(watch);
  assert.ok(box, "attachments are collapsible");
  assert.match(box[0], /<summary>\s*<span>المرفقات /);
  for (const title of ["Syllabus", "Chapter reading", "Slides"]) assert.match(box[0], new RegExp(title));
  assert.doesNotMatch(watch, /مراجع الدورة/);
  assert.doesNotMatch(watch, /documents\/(files|staging)\//);
  assert.match((await s.get(`/course/${ids.course}`)).text, /Syllabus/);

  for (const c of [await outsider(), await client()]) {
    assert.doesNotMatch((await c.get(`/course/${ids.course}`)).text, /Syllabus|Chapter reading/);
  }
});

// ------------------------------------------------------------------ upload validation
test("file types: allowed formats pass; wrong, disguised or active content is refused", async () => {
  const a = await admin();
  const good = {
    "a.pdf": files.pdf(),
    "b.docx": files.docx(),
    "links.docx": files.docx([{ name: "word/_rels/document.xml.rels", data: '<Relationships><Relationship Id="h" Type="http://x/hyperlink" Target="https://example.org/a" TargetMode="External"/><Relationship Id="i" Type="http://x/oleObject" Target="embeddings/o.bin"/></Relationships>' }]),
    "c.pptx": files.pptx(),
    "d.xlsx": files.xlsx(),
    "e.odt": files.odt(),
    "f.doc": files.doc(),
    "g.ppt": files.ppt(),
    "h.xls": files.xls(),
    "i.txt": Buffer.from("ملاحظات المحاضرة\nline two\n"),
    "j.csv": Buffer.from("name,score\nA,1\n"),
    "k.rtf": Buffer.from("{\\rtf1\\ansi Hello}"),
  };
  for (const [filename, bytes] of Object.entries(good)) {
    const r = await reserve(a, { filename, size: bytes.length });
    assert.equal(r.status, 201, filename);
    putToR2(r.body.document.id, bytes);
    const done = await complete(a, r.body.document.id);
    assert.equal(done.status, 200, `${filename}: ${done.body && done.body.error}`);
  }

  for (const filename of ["x.exe", "x.html", "x.svg", "x.js", "x.sh", "x.docm", "x.pptm", "noextension", "x.pdf.exe"]) {
    assert.equal((await reserve(a, { filename, size: 10 })).status, 400, filename);
  }

  const bad = {
    "mime-spoofed program.pdf": Buffer.from("MZ\x90\0\x03\0\0\0this is an exe"),
    "truncated.pdf": Buffer.from("%PDF-1.7 no end marker"),
    "html.txt": Buffer.from("  <!DOCTYPE html><script>alert(1)</script>"),
    "svg.csv": Buffer.from("<svg onload=alert(1)>"),
    "binary.txt": Buffer.from([65, 0, 66, 0, 0, 1]),
    "not-office.docx": files.pdf(),
    "plain-zip.docx": files.makeZip([{ name: "a.txt", data: "a" }]),
    "traversal.docx": files.docx([{ name: "../../etc/evil.xml", data: "x" }]),
    "locked.docx": files.docx([{ name: "secret.xml", data: "x", encrypted: true }]),
    "bomb.docx": files.docx([{ name: "word/big.xml", data: Buffer.alloc(60 * 1024 * 1024) }]),
    "polyglot.docx": Buffer.concat([Buffer.from("MZ....."), files.docx()]),
    "script.pdf": files.pdfWith("1 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj"),
    "formula.csv": Buffer.from("name,score\nA,=1+1\n"),
    "renamed-docm.docx": files.docx([{ name: "word/vbaProject.bin", data: "v" }]),
    "declared-macro.docx": files.docx([], '<Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>'),
    "remote-template.docx": files.docx([{ name: "word/_rels/settings.xml.rels", data: '<Relationship Type="http://x/attachedTemplate" Target="http://evil/t.dotm" TargetMode="External"/>' }]),
    "quoted-template.docx": files.docx([{ name: "word/_rels/Settings2.XML.rels", data: "<Relationship Type='http://x/attachedTemplate' Target='http://evil/t.dotm' TargetMode='External'/>" }]),
    "encoded-template.docx": files.docx([{ name: "word/_rels/settings.xml.rels", data: '<r:Relationship Id="a>b" Type="http://x/attachedTemplat&#101;" Target="t" TargetMode="Extern&#x61;l"/>' }]),
    "utf16-template.docx": files.docx([{ name: "word/_rels/settings.xml.rels", data: Buffer.from('\ufeff<Relationship Type="http://x/attachedTemplate" Target="http://evil/t" TargetMode="External"/>', "utf16le") }]),
    "remote-object.docx": files.docx([{ name: "word/_rels/document.xml.rels", data: '<Relationships><Relationship Type="http://x/oleObject" Target="mhtml:http://evil/a.html" TargetMode="External"/></Relationships>' }]),
    "odt-macros.odt": files.odt([{ name: "Basic/script.xml", data: "x" }]),
    "macro.doc": files.doc({ "Macros/VBA/_VBA_PROJECT": "v" }),
    "installer.doc": files.compound({ SomeMsiStream: "x" }),
    "object.rtf": Buffer.from("{\\rtf1 {\\object\\objemb{\\*\\objdata 0105}}}"),
    "program-action.ppt": files.ppt([files.clickAction(2)]),
  };
  const before = models.CourseDocument.docs.length;
  const objectsBefore = r2.keys().length;
  for (const [name, bytes] of Object.entries(bad)) {
    const r = await reserve(a, { filename: name, size: bytes.length });
    assert.equal(r.status, 201, name);
    putToR2(r.body.document.id, bytes);
    const done = await complete(a, r.body.document.id);
    assert.equal(done.status, 422, `${name} -> ${done.status} ${done.body && done.body.error}`);
  }
  assert.equal(models.CourseDocument.docs.length, before, "rejected uploads leave no records");
  assert.equal(r2.keys().length, objectsBefore, "and no objects");
});

test("size limits, size mismatches and duplicate files", async () => {
  const a = await admin();
  assert.equal((await reserve(a, { size: 8 * 1024 * 1024 + 1 })).status, 413);
  for (const size of [0, -1, 1.5, "100", null]) assert.equal((await reserve(a, { size })).status, 400, String(size));

  const r = await reserve(a, { size: 20 });
  putToR2(r.body.document.id, files.pdf("longer than twenty bytes"));
  assert.equal((await complete(a, r.body.document.id)).status, 422);
  assert.equal(r2.keys().length, 0);

  await upload(a, { bytes: files.pdf("same") });
  const again = await reserve(a, { size: files.pdf("same").length, filename: "copy.pdf" });
  putToR2(again.body.document.id, files.pdf("same"));
  const done = await complete(a, again.body.document.id);
  assert.equal(done.status, 409);
  assert.equal(models.CourseDocument.docs.length, 1);
});

test("a lecture holds at most 10 documents, even with 25 simultaneous uploads", async () => {
  const a = await admin();
  const where = { chapterId: String(ids.chapter), videoId: String(ids.lecture) };
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => reserve(a, { ...where, filename: `f${i}.pdf` })));
  assert.equal(results.filter((r) => r.status === 201).length, 10);
  assert.equal(results.filter((r) => r.status === 409).length, 15);
  assert.equal((await reserve(a, where)).status, 409);

  // course and chapter level are not limited, and another lecture has its own 10
  for (let i = 0; i < 12; i++) assert.equal((await reserve(a, { filename: `c${i}.pdf` })).status, 201);
  assert.equal((await reserve(a, { chapterId: String(ids.chapter), videoId: String(ids.lecture2) })).status, 201);

  // deleting frees a slot; replacing an existing file does not need one
  const first = results.find((r) => r.status === 201).body.document.id;
  putToR2(first, files.pdf());
  assert.equal((await complete(a, first)).status, 200);
  assert.equal((await reserve(a, { replaceId: first })).status, 201);
  assert.equal((await api(a, `/admin/documents/${first}/delete`, {})).status, 200);
  assert.equal((await reserve(a, where)).status, 201);
  assert.equal((await reserve(a, where)).status, 409);
});

test("failed or interrupted uploads can be retried, then are cleaned up", async () => {
  const a = await admin();
  const r = await reserve(a);
  const id = r.body.document.id;
  // the PUT never happened
  assert.equal((await complete(a, id)).status, 409);
  assert.equal(record(id).status, "pending");

  // storage hiccup while finalising: state returns to pending, retry succeeds
  putToR2(id, files.pdf());
  r2.state.fail.CopyObjectCommand = Object.assign(new Error("boom"), { $metadata: { httpStatusCode: 503 } });
  assert.equal((await complete(a, id)).status, 503);
  assert.equal(record(id).status, "pending");
  r2.state.fail = {};

  // database failure after the object was stored
  const original = models.CourseDocument.findOneAndUpdate;
  let calls = 0;
  models.CourseDocument.findOneAndUpdate = function (filter, update, opts) {
    if (update.$set.status === "ready" && calls++ === 0) throw new Error("db write failed");
    return original.call(this, filter, update, opts);
  };
  try {
    assert.equal((await complete(a, id)).status, 500);
    assert.equal(record(id).status, "pending");
    assert.equal((await complete(a, id)).status, 200);
  } finally {
    models.CourseDocument.findOneAndUpdate = original;
  }

  // abandoned upload: removed after the TTL, together with its object; its slot is freed
  const abandoned = await reserve(a, { filename: "left.pdf", chapterId: String(ids.chapter), videoId: String(ids.lecture) });
  putToR2(abandoned.body.document.id, files.pdf("left behind"));
  await store.cleanup();
  assert.ok(record(abandoned.body.document.id), "recent uploads are left alone");
  await store.cleanup({ now: Date.now() + 7 * 60 * 60 * 1000 });
  assert.equal(record(abandoned.body.document.id), undefined);
  assert.equal(r2.keys().length, 1);
  assert.ok(record(id), "finished documents stay");
});

test("cleanup removes orphaned objects and retries failed deletions without touching live files", async () => {
  const a = await admin();
  const doc = await upload(a);
  r2.put("documents/files/orphan", "x", "docs-private");
  r2.put("documents/staging/orphan", "x", "docs-private");
  r2.put("hls/video/segment.ts", "x", "docs-private");
  await store.cleanup();
  assert.equal(r2.keys().length, 4, "objects younger than a day are kept");
  const nextDay = Date.now() + 25 * 60 * 60 * 1000;
  await store.cleanup({ now: nextDay });
  // by default a finished file this database does not know is left alone (shared bucket)
  const kept = [`docs-private/${record(doc.id).objectKey}`, "docs-private/hls/video/segment.ts"];
  assert.deepEqual(r2.keys(), [...kept, "docs-private/documents/files/orphan"].sort());
  const { resetConfig } = S("config");
  process.env.DOCUMENT_SWEEP_ORPHANS = "true";
  resetConfig();
  try {
    await store.cleanup({ now: nextDay });
  } finally {
    delete process.env.DOCUMENT_SWEEP_ORPHANS;
    resetConfig();
  }
  assert.deepEqual(r2.keys(), kept.sort());

  r2.state.fail.DeleteObjectCommand = Object.assign(new Error("denied"), { $metadata: { httpStatusCode: 403 } });
  assert.equal((await api(a, `/admin/documents/${doc.id}/delete`, {})).status, 200);
  assert.equal(record(doc.id).status, "deleting");
  const s = await student();
  assert.equal((await s.get(`/documents/${doc.id}`)).status, 404, "gone for students at once");
  r2.state.fail = {};
  await store.cleanup();
  assert.equal(record(doc.id), undefined);
  assert.deepEqual(r2.keys(), ["docs-private/hls/video/segment.ts"]);
});

test("a file deleted during a slow storage copy leaves nothing behind", async () => {
  const a = await admin();
  const delivery = S("utils/videoDelivery.js");
  const first = await upload(a);
  const bytes = files.pdf("race");
  for (const replaceId of [undefined, first.id]) {
    const r = await reserve(a, { size: bytes.length, replaceId });
    putToR2(r.body.document.id, bytes);
    const { stagingKey } = record(r.body.document.id);
    delivery.__setSend(async (command, options) => {
      if (command.constructor.name !== "CopyObjectCommand") return r2.send(command, options);
      // The deletion runs while the copy is still in flight: it finds no copy to
      // remove yet, and the copy (which already read its source) lands afterwards.
      await store.remove(replaceId || r.body.document.id);
      r2.put(stagingKey, bytes, "docs-private");
      const result = await r2.send(command, options);
      r2.objects.delete(`docs-private/${stagingKey}`);
      return result;
    });
    try {
      assert.notEqual((await complete(a, r.body.document.id)).status, 200);
    } finally {
      delivery.__setSend(r2.send);
    }
  }
  assert.equal(models.CourseDocument.docs.length, 0);
  assert.deepEqual(r2.keys(), []);
});

test("replace keeps identity, order and lock; a concurrent edit wins over a stale replacement", async () => {
  const a = await admin();
  const s = await student();
  const doc = await upload(a, { title: "Handout", bytes: files.pdf("v1") });
  const oldKey = record(doc.id).objectKey;
  const v2 = files.docx();
  const r = await reserve(a, { filename: "v2.docx", size: v2.length, replaceId: doc.id });
  assert.equal((await download(s, doc.id)).body.toString(), files.pdf("v1").toString(), "old file served until the new one is verified");
  putToR2(r.body.document.id, v2);
  const done = await complete(a, r.body.document.id);
  assert.equal(done.status, 200);
  assert.equal(done.body.document.id, doc.id);
  assert.equal(done.body.document.title, "Handout");
  assert.equal(done.body.document.ext, "docx");
  assert.deepEqual((await download(s, doc.id)).body, v2);
  assert.equal(models.CourseDocument.docs.length, 1);
  assert.deepEqual(r2.keys(), [`docs-private/${record(doc.id).objectKey}`]);
  assert.notEqual(record(doc.id).objectKey, oldKey);

  const stale = await reserve(a, { replaceId: doc.id });
  putToR2(stale.body.document.id, files.pdf());
  await api(a, `/admin/documents/${doc.id}/update`, { title: "Renamed", revision: record(doc.id).revision });
  assert.equal((await complete(a, stale.body.document.id)).status, 409);
  assert.equal(record(doc.id).ext, "docx");
  assert.equal(models.CourseDocument.docs.length, 1);

  // optimistic concurrency between two administrators
  assert.equal((await api(a, `/admin/documents/${doc.id}/update`, { title: "Stale", revision: 0 })).status, 409);
});

test("rename does not move the object; names cannot inject headers or disguise extensions", async () => {
  const a = await admin();
  const doc = await upload(a);
  const key = record(doc.id).objectKey;
  await api(a, `/admin/documents/${doc.id}/update`, { title: 'a"; x=1\r\nSet-Cookie: p=1 ../..\u202Efdp', revision: 0 });
  assert.equal(record(doc.id).objectKey, key);
  const res = await download(a, doc.id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("set-cookie") && /p=1/.test(res.headers.get("set-cookie")), null);
  const disposition = res.headers.get("content-disposition");
  assert.match(disposition, /^attachment; filename="[^"\\\r\n]*\.pdf"; filename\*=UTF-8''[^"'\s]*\.pdf$/);
  assert.doesNotMatch(disposition, /%2F|%5C|%E2%80%AE|%0D|%0A/);
});

test("reorder accepts only this target's documents; lecture and course deletion remove files", async () => {
  const a = await admin();
  const one = await upload(a, { bytes: files.pdf("1"), title: "one" });
  const two = await upload(a, { bytes: files.pdf("2"), title: "two" });
  const inLecture = await upload(a, { bytes: files.pdf("3"), target: "lecture" });
  assert.equal((await api(a, "/admin/documents/reorder", { courseId: String(ids.course), ids: [two.id, one.id] })).status, 200);
  assert.deepEqual((await store.listForAdmin(String(ids.course))).filter((d) => !d.videoId).map((d) => d.title), ["two", "one"]);
  assert.equal((await api(a, "/admin/documents/reorder", { courseId: String(ids.course), ids: [inLecture.id, one.id] })).status, 400);
  assert.equal((await api(a, "/admin/documents/reorder", { courseId: String(ids.other), ids: [one.id] })).status, 400);

  assert.equal((await a.post(`/manage/${ids.course}/delete-video/${ids.chapter2}/${ids.lecture}`, { form: {} })).status, 302);
  assert.ok(record(inLecture.id), "a mismatched chapter/lecture pair removes nothing");
  assert.equal((await a.post(`/manage/${ids.course}/delete-video/${ids.chapter}/${ids.lecture}`, { form: {} })).status, 302);
  assert.equal(record(inLecture.id), undefined);
  assert.equal(models.CourseDocument.docs.length, 2);

  assert.equal((await a.post(`/admin/courses/${ids.course}/delete`, { form: {} })).status, 302);
  assert.equal(models.CourseDocument.docs.length, 0);
  assert.equal(r2.keys().length, 0);
});

test("uploads are refused when the bucket would be public, or scanning is required but missing", async () => {
  const a = await admin();
  const { resetConfig, loadConfig } = S("config");
  assert.equal(loadConfig({ R2_BUCKET: "v", R2_PUBLIC_BASE_URL: "https://cdn.example" }).documents.bucketIsPrivate, false);
  assert.equal(loadConfig({ R2_BUCKET: "v", R2_DOCUMENTS_BUCKET: "v", R2_PUBLIC_BASE_URL: "https://cdn.example" }).documents.bucketIsPrivate, false);
  assert.equal(loadConfig({ R2_BUCKET: "v", R2_DOCUMENTS_BUCKET: "d", R2_PUBLIC_BASE_URL: "https://cdn.example" }).documents.bucketIsPrivate, true);
  for (const [name, value] of [["R2_PUBLIC_BASE_URL", "https://cdn.example"], ["DOCUMENT_SCAN_REQUIRED", "true"]]) {
    const saved = { [name]: process.env[name], R2_DOCUMENTS_BUCKET: process.env.R2_DOCUMENTS_BUCKET };
    process.env[name] = value;
    if (name === "R2_PUBLIC_BASE_URL") delete process.env.R2_DOCUMENTS_BUCKET;
    resetConfig();
    try {
      assert.equal((await reserve(a)).status, 503, name);
    } finally {
      for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
      resetConfig();
    }
  }
  assert.equal(models.CourseDocument.docs.length, 0);
});

test("malware scanner (clamd protocol): infected files are removed; a dead scanner publishes nothing", async () => {
  let verdict = "stream: OK\0";
  const received = [];
  const server = net.createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length >= 14 && data.subarray(-4).equals(Buffer.alloc(4))) {
        received.push(data);
        socket.end(verdict);
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { resetConfig } = S("config");
  process.env.CLAMAV_HOST = "127.0.0.1";
  process.env.CLAMAV_PORT = String(server.address().port);
  resetConfig();
  try {
    const a = await admin();
    const clean = await upload(a);
    assert.equal(clean.scan, "clean");
    assert.equal(received[0].subarray(0, 10).toString(), "zINSTREAM\0");
    assert.ok(received[0].includes(files.pdf()), "the file bytes were streamed to the scanner");

    verdict = "stream: Eicar-Test-Signature FOUND\0";
    const r = await reserve(a, { size: files.pdf("bad").length });
    putToR2(r.body.document.id, files.pdf("bad"));
    assert.equal((await complete(a, r.body.document.id)).status, 422);
    assert.equal(record(r.body.document.id), undefined);

    const later = await reserve(a, { size: files.pdf("later").length });
    putToR2(later.body.document.id, files.pdf("later"));
    server.close();
    assert.equal((await complete(a, later.body.document.id)).status, 503);
    assert.equal(record(later.body.document.id).status, "pending", "not published, can be retried");
  } finally {
    delete process.env.CLAMAV_HOST;
    delete process.env.CLAMAV_PORT;
    resetConfig();
    server.close();
  }
});

// ------------------------------------------------------------------ download lifecycle
test("range requests: partial, suffix, open-ended, unsatisfiable, malformed and If-Range", async () => {
  const a = await admin();
  const s = await student();
  const bytes = files.pdf("range", 1000);
  const doc = await upload(a, { bytes });
  const get = (range, extra = {}) => download(s, doc.id, { range, ...extra });

  let res = await get("bytes=10-19");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), `bytes 10-19/${bytes.length}`);
  assert.deepEqual(res.body, bytes.subarray(10, 20));
  res = await get("bytes=-7");
  assert.deepEqual(res.body, bytes.subarray(-7));
  res = await get(`bytes=${bytes.length - 5}-999999`);
  assert.deepEqual(res.body, bytes.subarray(-5));
  res = await get("bytes=100-");
  assert.deepEqual(res.body, bytes.subarray(100));
  for (const range of [`bytes=${bytes.length}-`, "bytes=-0"]) {
    res = await get(range);
    assert.equal(res.status, 416, range);
    assert.equal(res.headers.get("content-range"), `bytes */${bytes.length}`);
  }
  for (const range of ["bytes=9-2", "bytes=a-b", "items=0-1", "bytes=0-1,4-5"]) assert.equal((await get(range)).status, 200, range);

  const etag = (await get("bytes=0-0")).headers.get("etag");
  assert.equal((await get("bytes=0-9", { "if-range": etag })).status, 206);
  res = await get("bytes=0-9", { "if-range": '"something-else"' });
  assert.equal(res.status, 200, "changed file: never splice ranges of different versions");
  assert.equal(res.body.length, bytes.length);

  const head = await fetch(`${s.base}/documents/${doc.id}/content`, { method: "HEAD", headers: { cookie: s.cookieHeader() } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(bytes.length));
});

test("logout, session revocation and account switching end a download's access", async () => {
  const a = await admin();
  const doc = await upload(a);
  const s = await student();
  const meta = JSON.parse((await s.get(`/documents/${doc.id}`)).text);
  assert.match(meta.session, /^[0-9a-f]{16}$/);
  const tagged = { "x-download-session": meta.session };
  assert.equal((await download(s, doc.id, tagged)).status, 200);

  const oldCookie = s.cookieHeader();
  await s.post("/logout", { form: {} });
  const replay = await fetch(`${s.base}/documents/${doc.id}/content`, { headers: { cookie: oldCookie, ...tagged } });
  assert.equal(replay.status, 401, "the logged-out cookie is dead on the server");

  // the same browser signs in again (or as someone else): old download tasks are refused
  await s.post("/login", { form: { email: "student@example.com", password: PASSWORD } });
  const stale = await download(s, doc.id, tagged);
  assert.equal(stale.status, 401);
  assert.equal(JSON.parse(stale.body).reason, "session_changed");
  assert.equal((await s.get(`/documents/${doc.id}/content?s=${meta.session}`)).status, 401);
  assert.equal((await download(s, doc.id)).status, 200);

  // enrolment removed: the next request is refused
  models.User.docs.find((u) => u.email === "student@example.com").courses = [];
  assert.equal((await download(s, doc.id)).status, 403);
});

/** Starts a slow download, runs `change` after the first piece, reports what arrived. */
const interrupted = async (s, id, total, change) => {
  r2.state.delayMs = 5;
  downloads._setRevalidationForTests({ bytes: 128 * 1024, ms: 50 });
  const res = await rawGet(s, `/documents/${id}/content`);
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  let received = (await reader.read()).value.length;
  await change();
  let failed = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.length;
    }
  } catch {
    failed = true;
  }
  r2.state.delayMs = 0;
  return { failed, complete: received === total };
};

test("a running download is cut off when the lock changes, the session ends or enrolment is removed", async () => {
  const a = await admin();
  const bytes = files.pdf("large", 7 * 1024 * 1024);
  const doc = await upload(a, { bytes, target: "lecture" });
  const s = await student();

  let out = await interrupted(s, doc.id, bytes.length, () => lock(a, true));
  assert.deepEqual(out, { failed: true, complete: false }, "locked mid-stream");
  await lock(a, false);

  out = await interrupted(s, doc.id, bytes.length, async () => {
    const user = models.User.docs.find((u) => u.email === "student@example.com");
    await S("utils/sessionManager.js").revokeAllSessions(user._id);
  });
  assert.deepEqual(out, { failed: true, complete: false }, "logged out mid-stream");

  const again = await student();
  out = await interrupted(again, doc.id, bytes.length, async () => {
    models.User.docs.find((u) => u.email === "student@example.com").courses = [];
  });
  assert.deepEqual(out, { failed: true, complete: false }, "enrolment removed mid-stream");
});

test("cancelling frees the server slot; too many parallel streams are refused; storage errors are honest", async () => {
  const a = await admin();
  const doc = await upload(a, { bytes: files.pdf("big", 2 * 1024 * 1024) });
  const s = await student();
  r2.state.delayMs = 40;
  const controllers = [];
  for (let i = 0; i < downloads.MAX_ACTIVE_PER_USER; i++) {
    const controller = new AbortController();
    controllers.push(controller);
    const res = await fetch(`${s.base}/documents/${doc.id}/content`, { headers: { cookie: s.cookieHeader() }, signal: controller.signal });
    assert.equal(res.status, 200);
  }
  const extra = await rawGet(s, `/documents/${doc.id}/content`);
  assert.equal(extra.status, 429);
  assert.ok(extra.headers.get("retry-after"));
  controllers.forEach((c) => c.abort());
  await new Promise((r) => setTimeout(r, 400));
  r2.state.delayMs = 0;
  assert.equal((await download(s, doc.id)).status, 200, "aborted streams released their slots");

  r2.state.fail.GetObjectCommand = Object.assign(new Error("down"), { $metadata: { httpStatusCode: 503 } });
  const down = await download(s, doc.id);
  assert.equal(down.status, 503);
  assert.equal(JSON.parse(down.body).reason, "storage_unavailable");
  r2.state.fail = {};
  r2.objects.clear();
  assert.equal((await download(s, doc.id)).status, 404);
});

// ------------------------------------------------------------------ attaching while creating
test("create forms sent by script report the new ids; ordinary submits are unchanged", async () => {
  const a = await admin();
  const scripted = async (url, fields) => {
    const res = await a.post(url, { form: fields, headers: { accept: "application/json" } });
    return { status: res.status, body: JSON.parse(res.text) };
  };
  const video = { videoTitle: "New lecture", videoId: "99999999-9999-4999-8999-999999999999", keyHex: "a".repeat(32), durationSeconds: "5", qualitiesJson: JSON.stringify([{ label: "360p", bandwidth: 1, playlist: "p.m3u8" }]) };

  const chapter = await scripted(`/manage/${ids.course}/add-chapter`, { chapTitle: "Scripted" });
  assert.equal(chapter.status, 200);
  assert.equal(chapter.body.redirect, `/manage/${ids.course}`);
  const course = models.Course.docs.find((c) => String(c._id) === String(ids.course));
  assert.equal(String(course.chapters.at(-1)._id), chapter.body.chapterId);

  const added = await scripted(`/manage/${ids.course}/add-video`, { ...video, chapterId: String(ids.chapter) });
  assert.equal(String(course.chapters[0].videos.at(-1)._id), added.body.videoId);
  // the returned ids are valid upload destinations
  assert.equal((await reserve(a, { chapterId: added.body.chapterId, videoId: added.body.videoId })).status, 201);

  const invalid = await scripted(`/manage/${ids.course}/add-video`, { ...video, videoId: "nope", chapterId: String(ids.chapter) });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.body.error);

  const plain = await a.post(`/manage/${ids.course}/add-chapter`, { form: { chapTitle: "Plain" } });
  assert.equal(plain.status, 302);

  const s = await student();
  const refused = await s.post(`/manage/${ids.course}/add-chapter`, { form: { chapTitle: "x" }, headers: { accept: "application/json" } });
  assert.doesNotMatch(refused.text, /chapterId/);
  assert.equal(course.chapters.some((c) => c.chapTitle === "x"), false);

  const fd = new FormData();
  fd.append("_csrf", await a.csrfToken());
  for (const [k, v] of Object.entries({ title: "Physiology basics", description: "A long enough description", price: "1", lang: "AR", hours: "1", learnPoint: "one" })) fd.append(k, v);
  for (const title of ["First", "Second"]) fd.append("chapterTitle", title);
  for (const [chapterIndex, n] of [["1", 1], ["1", 2], ["0", 3]]) {
    for (const [k, v] of Object.entries({ ...video, videoId: `${n}0000000-0000-4000-8000-000000000000`, videoTitle: `V${n}`, videoChapter: chapterIndex })) fd.append(k, v);
  }
  const send = () => fetch(`${a.base}/admin/add-course`, { method: "POST", body: fd, headers: { cookie: a.cookieHeader(), accept: "application/json" }, redirect: "manual" });

  // Cover uploads are switched off: a file in the form refuses the whole request.
  const coursesBefore = models.Course.docs.length;
  fd.append("thumbnail", new Blob([Buffer.from("not wanted")], { type: "image/png" }), "t.png");
  assert.equal((await send()).status, 400);
  assert.equal(models.Course.docs.length, coursesBefore);
  fd.delete("thumbnail");

  const res = await send();
  const made = await res.json();
  assert.equal(res.status, 200, JSON.stringify(made));
  const saved = models.Course.docs.find((c) => String(c._id) === made.courseId);
  assert.equal(saved.thumbnail, undefined, "a new course has no stored cover");
  assert.deepEqual(made.chapters.map((c) => c.id), saved.chapters.map((c) => String(c._id)));
  assert.deepEqual(made.chapters.map((c) => c.videos.length), [1, 2]);
  assert.deepEqual(made.chapters[1].videos, saved.chapters[1].videos.map((v) => String(v._id)));
});
