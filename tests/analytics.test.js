/**
 * Analytics over real HTTP: what is recorded, what is refused, and what the admin
 * pages say. Real app, fake database, in-memory R2.
 */
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const bcrypt = require("bcrypt");
const { setup, start } = require("./helpers/harness.js");
const { createFakeR2 } = require("./helpers/fakeR2.js");

// "admin" is a super admin here: export and course deletion are theirs alone.
const env = setup({ R2_DOCUMENTS_BUCKET: "docs-private", SUPER_ADMIN_EMAILS: "admin@example.com" });
const { models, app } = env;
const S = (p) => require(path.join(env.src, p));

const r2 = createFakeR2();
S("utils/videoDelivery.js").__setSend(r2.send);
const analytics = S("utils/analytics.js");
const { ObjectId } = require("mongoose").Types;

const PASSWORD = "Correct-Horse-Battery-9";
let ids;
let users;
const open = [];
const client = async () => {
  const c = await start(app);
  open.push(c);
  return c;
};
after(async () => Promise.all(open.map((c) => c.close())));

beforeEach(async () => {
  await analytics.idle();
  Object.values(models).forEach((m) => m.reset());
  analytics._reset();
  r2.reset();
  S("utils/rateLimit.js")._reset();
  S("utils/sessionManager.js").invalidateAllSessions();

  ids = { course: new ObjectId(), chapter: new ObjectId(), lecture: new ObjectId(), lecture2: new ObjectId(), other: new ObjectId(), file: new ObjectId() };
  const lecture = (_id, n) => ({ _id, title: `Lecture ${n}`, videoId: `${n}1111111-1111-4111-8111-111111111111`, keyHex: "0".repeat(32), durationSeconds: 1000, documentsLocked: false, qualities: [] });
  models.Course.docs.push(
    { _id: ids.course, title: "Anatomy basics", description: "d", price: 1, lang: "AR", students: 2, documentsLocked: false, learnPoint: [],
      chapters: [{ _id: ids.chapter, chapTitle: "Chapter 1", documentsLocked: false, videos: [lecture(ids.lecture, 1), lecture(ids.lecture2, 2)] }] },
    { _id: ids.other, title: "Surgery basics", description: "d", price: 1, lang: "AR", students: 0, documentsLocked: false, learnPoint: [], chapters: [] },
  );
  const password = await bcrypt.hash(PASSWORD, 4);
  const make = (name, extra) => models.User.create({ userName: name, email: `${name}@example.com`, verified: true, password, userId: 100000 + models.User.docs.length, createdAt: new Date(), ...extra });
  users = {
    admin: await make("admin", { admin: true, courses: [ids.course] }),
    student: await make("student", { courses: [ids.course] }),
    second: await make("second", { courses: [ids.course] }),
    outsider: await make("outsider", { courses: [] }),
  };
});

const login = async (name) => {
  const c = await client();
  const res = await c.post("/login", { form: { email: `${name}@example.com`, password: PASSWORD } });
  assert.equal(res.status, 302);
  return c;
};
const beat = async (c, body) => {
  const res = await c.post("/analytics/watch", { json: { courseId: String(ids.course), lectureId: String(ids.lecture), duration: 1000, ...body } });
  await analytics.idle();
  return res;
};
const progressOf = (user, lecture = ids.lecture) => models.LectureProgress.docs.find((d) => String(d.userId) === String(user._id) && String(d.lectureId) === String(lecture));
const json = (html, id) => JSON.parse(html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`))[1]);

test("watching is recorded: views, seconds, and which parts", async () => {
  const c = await login("student");
  assert.equal((await beat(c, { start: true, ranges: [[0, 30]] })).status, 204);
  await beat(c, { ranges: [[30, 60], [0, 30]] });
  const p = progressOf(users.student);
  assert.equal(p.views, 1);
  assert.equal(p.watchSeconds, 90);
  // 50 parts of 20 s: the first was watched twice, the second once and a half
  assert.equal(p.b["0"], 40);
  assert.equal(p.b["1"], 30);
  assert.equal(p.completedAt, undefined);
  const day = models.ActivityDay.docs.find((d) => String(d.courseId) === String(ids.course) && String(d.userId) === String(users.student._id));
  assert.equal(day.watchSeconds, 90);
  assert.equal(day.lectureViews, 1);
});

test("a lecture counts as completed once nine tenths of it were seen", async () => {
  const c = await login("student");
  for (let from = 0; from < 900; from += 150) await beat(c, { ranges: [[from, from + 150]] });
  assert.ok(progressOf(users.student).completedAt instanceof Date);
});

test("reports are checked: the course, the lecture, the numbers", async () => {
  const student = await login("student");
  const outsider = await login("outsider");
  assert.equal((await beat(outsider, { ranges: [[0, 30]] })).status, 403);
  assert.equal((await beat(student, { lectureId: String(new ObjectId()), ranges: [[0, 30]] })).status, 404);
  assert.equal((await beat(student, { courseId: "nope", ranges: [[0, 30]] })).status, 400);
  assert.equal((await beat(student, { ranges: "all" })).status, 400);
  assert.equal(models.LectureProgress.docs.length, 0);
  // the server's own length wins, ranges are clamped to it, and one report is capped
  await beat(student, { duration: 999999, ranges: [[-50, 20], [990, 5000], [40, 10], ["a", 9], [100, 900]] });
  assert.equal(progressOf(users.student).watchSeconds, 150);
  assert.equal(progressOf(users.student).duration, 1000);
  // no CSRF header, no record
  assert.equal((await student.post("/analytics/watch", { json: {}, csrf: false })).status, 403);
});

test("admins' own viewing is not recorded", async () => {
  const c = await login("admin");
  assert.equal((await beat(c, { start: true, ranges: [[0, 30]] })).status, 204);
  await c.get(`/course/${ids.course}`);
  await analytics.idle();
  assert.equal(models.LectureProgress.docs.length, 0);
  assert.equal(models.ActivityDay.docs.length, 0);
});

test("course views, active days and sign-ins", async () => {
  const c = await login("student");
  await c.get(`/course/${ids.course}`);
  await c.get(`/course/${ids.course}`);
  await c.get("/courses");
  const guest = await client();
  await guest.get(`/course/${ids.course}`);
  await analytics.idle();
  const rows = models.ActivityDay.docs;
  assert.equal(rows.filter((d) => d.userId && d.courseId === null).length, 1, "one active-day row");
  assert.equal(rows.find((d) => d.userId && d.courseId).courseViews, 2);
  assert.equal(rows.find((d) => d.userId === null).courseViews, 1);
  assert.equal(models.SignIn.docs.length, 1);
  assert.equal(String(models.SignIn.docs[0].userId), String(users.student._id));
});

const addFile = () => {
  const key = "documents/k1";
  r2.put(key, "%PDF-1.7 hello", "docs-private");
  models.CourseDocument.docs.push({ _id: ids.file, courseId: ids.course, chapterId: null, videoId: null, title: "Syllabus", ext: "pdf", mimeType: "application/pdf", size: 14, checksum: "a".repeat(64), objectKey: key, status: "ready", published: true, locked: false, sortOrder: 0, uploadedBy: users.admin._id, createdAt: new Date() });
};

test("a download is counted once: not per piece, not for a locked file", async () => {
  addFile();
  const c = await login("student");
  const get = (range) => c.get(`/documents/${ids.file}/content`, range ? { headers: { range } } : undefined);
  assert.equal((await get("bytes=0-4")).status, 206);
  assert.equal((await get("bytes=5-13")).status, 206);
  assert.equal((await get("bytes=0-4")).status, 206);
  await analytics.idle();
  assert.equal(models.FileDownload.docs.length, 1);
  assert.equal(models.FileDownload.docs[0].count, 1);
  models.CourseDocument.docs[0].locked = true;
  assert.equal((await get()).status, 403);
  await analytics.idle();
  assert.equal(models.FileDownload.docs[0].count, 1);
});

test("a database fault in analytics never breaks the app", async () => {
  addFile();
  const c = await login("student");
  for (const name of ["ActivityDay", "LectureProgress", "FileDownload", "SignIn"]) models[name].failWith = new Error("database down");
  assert.equal((await c.get(`/course/${ids.course}`)).status, 200);
  assert.equal((await c.get(`/documents/${ids.file}/content`)).status, 200);
  const again = await client();
  assert.equal((await again.post("/login", { form: { email: "second@example.com", password: PASSWORD } })).status, 302);
  await analytics.idle();
});

const PAGES = () => [
  "/admin/analytics",
  `/admin/analytics/courses/${ids.course}`,
  `/admin/analytics/courses/${ids.course}/lectures/${ids.lecture}`,
  "/admin/analytics/users",
  `/admin/analytics/users/${users.student.userId}`,
  `/admin/analytics/users/${users.student.userId}/export`,
  "/admin/analytics/history",
];

test("analytics pages are for admins only", async () => {
  const student = await login("student");
  const guest = await client();
  for (const url of PAGES()) {
    for (const c of [student, guest]) {
      const res = await c.get(url);
      assert.notEqual(res.status, 200, url);
      assert.ok(!res.text.includes("second@example.com"), url);
    }
  }
  const admin = await login("admin");
  for (const url of PAGES()) assert.equal((await admin.get(url)).status, 200, url);
});

test("the reports add up", async () => {
  addFile();
  const a = await login("student");
  for (let from = 0; from < 1000; from += 150) await beat(a, { start: from === 0, ranges: [[from, Math.min(1000, from + 150)]] });
  await beat(a, { ranges: [[40, 140]] }); // watched that part again
  await a.get(`/documents/${ids.file}/content`);
  const b = await login("second");
  await beat(b, { start: true, ranges: [[0, 150]] });
  await beat(b, { ranges: [[150, 250]] }); // left at a quarter
  await analytics.idle();

  const admin = await login("admin");
  const overview = json((await admin.get("/admin/analytics")).text, "analytics-data");
  assert.equal(overview.totals["7"].active, 2);
  assert.equal(overview.totals["7"].lectureViews, 2);
  assert.equal(overview.totals["7"].downloads, 1);
  assert.equal(overview.totals["7"].watchSeconds, 1350);
  assert.equal(overview.totals["7"].signups, 3);
  assert.equal(overview.series.active.at(-1), 2);
  assert.equal(overview.days.length, 90);
  const course = overview.courses.find((c) => c.id === String(ids.course));
  assert.deepEqual([course.enrolled, course.started, course.finished], [2, 2, 0]);

  const page = (await admin.get(`/admin/analytics/courses/${ids.course}`)).text;
  const data = json(page, "analytics-data");
  assert.deepEqual(data.funnel, { enrolled: 2, started: 2, halfway: 1, finished: 0 });
  const first = data.lectures[0];
  assert.deepEqual([first.viewers, first.completed, first.avgPercent], [2, 1, 63]);
  assert.deepEqual([data.files[0].downloads, data.files[0].students, data.files[0].uploadedBy], [1, 1, "admin"]);

  const lecture = json((await admin.get(`/admin/analytics/courses/${ids.course}/lectures/${ids.lecture}`)).text, "analytics-data");
  assert.equal(lecture.viewers, 2);
  assert.equal(lecture.retention.length, 50);
  assert.equal(lecture.retention[0], 100);
  assert.equal(lecture.retention[25], 50);
  assert.equal(lecture.dropAt, 260, "the point where half of them had left");
  assert.equal(lecture.rewatchAt, 40);
});

test("the full record of one student, and its export", async () => {
  addFile();
  const s = await login("student");
  await beat(s, { start: true, ranges: [[0, 100]] });
  await s.get(`/documents/${ids.file}/content`);
  models.SupportTicket.docs.push({ _id: new ObjectId(), sender: users.student._id, issueLabel: "الفيديو لا يعمل", message: "m", status: "open", createdAt: new Date() });
  await analytics.idle();

  const admin = await login("admin");
  const page = await admin.get(`/admin/analytics/users/${users.student.userId}`);
  for (const text of ["student@example.com", "Anatomy basics", "Lecture 1", "Syllabus", "الفيديو لا يعمل"]) assert.ok(page.text.includes(text), text);
  assert.ok(!page.text.includes("$2"), "no password hash");

  const res = await admin.get(`/admin/analytics/users/${users.student.userId}/export`);
  assert.match(res.headers.get("content-disposition"), /attachment; filename="student-100001\.json"/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = JSON.parse(res.text);
  assert.equal(data.account.email, "student@example.com");
  assert.equal(data.account.password, undefined);
  assert.equal(data.courses[0].lectures[0].percent, 10);
  assert.equal(data.downloads[0].title, "Syllabus");
  assert.equal(data.signIns.length, 1);
  assert.ok(!res.text.includes("keyHex") && !res.text.includes("objectKey") && !res.text.includes("sessionId"));
  assert.equal((await admin.get("/admin/analytics/users/999999")).status, 404);
});

test("the history says who did what, and deleting removes the numbers", async () => {
  const s = await login("student");
  await beat(s, { start: true, ranges: [[0, 100]] });
  const admin = await login("admin");
  await admin.post(`/manage/${ids.course}/add-chapter`, { form: { chapTitle: "Chapter two" } });
  await admin.post(`/admin/manage/${users.outsider.userId}`, { form: { courseId: String(ids.course), action: "add" } });
  await admin.post(`/manage/${ids.course}/delete-video/${ids.chapter}/${ids.lecture}`, { form: {} });
  await analytics.idle();
  assert.equal(models.LectureProgress.docs.length, 0, "deleted lecture's progress removed");

  await admin.post(`/admin/courses/${ids.course}/delete`, { form: {} });
  await analytics.idle();
  assert.equal(models.ActivityDay.docs.filter((d) => d.courseId).length, 0);

  const history = (await admin.get("/admin/analytics/history")).text;
  for (const text of ["أضاف فصلاً", "Chapter two", "فعّل دورة لطالب", "حذف محاضرة", "Lecture 1", "حذف دورة", "Anatomy basics", "admin"]) {
    assert.ok(history.includes(text), text);
  }
});
