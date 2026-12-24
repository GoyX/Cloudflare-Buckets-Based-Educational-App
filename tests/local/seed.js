/**
 * Made-up data for a local copy of the app: every kind of account, course, lock and notice.
 * No real person, course or file. Writes with the plain driver, so any version of the app can use it.
 */
const crypto = require("crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { pdf } = require("../helpers/files.js");

const ObjectId = mongoose.Types.ObjectId;
/** Same name, same id, on every run: addresses in tests and screenshots stay valid. */
const idOf = (name) => new ObjectId(crypto.createHash("sha256").update(name).digest("hex").slice(0, 24));
const uuidOf = (name) => crypto.createHash("sha256").update(name).digest("hex").slice(0, 32).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, "$1-$2-4$3-8$4-$5");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PASSWORD = "Local-test-9471";

const USERS = {
  student: { userName: "سارة أحمد", email: "student@example.test", userId: 1042, courses: ["accounting", "python"] },
  fresh: { userName: "علي حسن", email: "new@example.test", userId: 1043, courses: [] },
  finished: { userName: "نور محمد", email: "finished@example.test", userId: 1044, courses: ["english"] },
  unverified: { userName: "زائر غير مؤكد", email: "unverified@example.test", userId: 1045, courses: [], verified: false },
  stopped: { userName: "حساب موقوف", email: "stopped@example.test", userId: 1046, courses: ["python"], stopped: true },
  admin: { userName: "مشرف المنصة", email: "admin@example.test", userId: 1002, courses: [], admin: true },
  super: { userName: "المدير العام", email: "super@example.test", userId: 1001, courses: [], admin: true },
};

const COURSES = {
  accounting: { title: "أساسيات المحاسبة المالية", description: "دورة عملية تشرح القيود اليومية والقوائم المالية خطوة بخطوة، مع أمثلة من شركات صغيرة وتمارين محلولة بعد كل فصل.", price: 45000, hours: 18, students: 214, chapters: [["المفاهيم الأساسية", 5], ["القيود اليومية والترحيل", 6], ["القوائم المالية", 4]], learn: ["قراءة القوائم المالية وفهمها", "تسجيل القيود اليومية بشكل صحيح", "إعداد ميزان المراجعة"] },
  python: { title: "البرمجة بلغة Python للمبتدئين", description: "ابدأ من الصفر حتى تكتب برنامجك الأول. تشمل الدورة المتغيرات والدوال والتعامل مع الملفات ومشروعاً عملياً في النهاية.", price: 60000, hours: 26, students: 389, chapters: [["البداية وتجهيز الحاسوب", 3], ["المتغيرات و الشروط", 7], ["الدوال Functions", 5], ["مشروع: تحليل ملف CSV", 4]], learn: ["كتابة برامج بسيطة", "التعامل مع الملفات", "قراءة رسائل الخطأ وإصلاحها"] },
  anatomy: { title: "تشريح الجهاز الحركي", description: "شرح مفصل للعظام والمفاصل والعضلات مع رسوم توضيحية ونماذج أسئلة امتحانية سابقة.", price: 75000, hours: 32, students: 156, chapters: [["العظام", 6], ["المفاصل", 4]], learn: ["تسمية عظام الأطراف", "فهم حركة المفاصل"] },
  english: { title: "English for Work: رسائل ومقابلات", description: "تعلّم كتابة الرسائل المهنية والتحضير لمقابلات العمل باللغة الإنجليزية مع نماذج جاهزة.", price: 30000, hours: 9, students: 97, chapters: [["Emails", 2], ["Interviews", 2]], learn: ["كتابة بريد مهني", "الإجابة عن الأسئلة الشائعة"] },
  empty: { title: "تصميم قواعد البيانات", description: "دورة قادمة قريباً عن تصميم الجداول والعلاقات والاستعلامات.", price: 0, hours: 0, students: 0, chapters: [], learn: [] },
};
const TOPICS = ["مقدمة وتعريف", "أمثلة محلولة", "أخطاء شائعة", "تطبيق عملي", "مراجعة سريعة", "أسئلة وأجوبة", "ملخص الفصل"];

/** `put(key, body, headers)` stores a file; `video` is an encoded lecture { files: {name: Buffer}, keyHex } or null. */
const seed = async ({ uri, put, video, now = Date.now() }) => {
  const connection = await mongoose.createConnection(uri).asPromise();
  const db = connection.db;
  await db.dropDatabase();
  const at = (ago) => new Date(now - ago);
  const hash = await bcrypt.hash(PASSWORD, 4);

  const courses = Object.entries(COURSES).map(([key, c], index) => ({
    _id: idOf(`course-${key}`), title: c.title, description: c.description, price: c.price, learnPoint: c.learn, students: c.students, lang: key === "english" ? "العربية والإنجليزية" : "العربية",
    hours: c.hours, lecturesNumber: c.chapters.reduce((sum, [, n]) => sum + n, 0), documentsLocked: key === "english", createdAt: at((40 - index) * DAY), updatedAt: at((10 - index) * DAY), __v: 0,
    chapters: c.chapters.map(([title, count], ci) => ({
      _id: idOf(`chapter-${key}-${ci}`), chapTitle: title, documentsLocked: key === "python" && ci === 2,
      videos: Array.from({ length: count }, (_, vi) => ({
        _id: idOf(`lecture-${key}-${ci}-${vi}`), title: `${TOPICS[(vi + ci) % TOPICS.length]}: ${title}`, videoId: uuidOf(`video-${key}-${ci}-${vi}`), durationSeconds: video && key === "accounting" ? 20 : 600 + ((ci * 7 + vi * 13) % 40) * 60,
        keyHex: video ? video.keyHex : "00".repeat(16), documentsLocked: key === "accounting" && ci === 0 && vi === 1,
        qualities: [{ label: "480p", bandwidth: 1300000, playlist: "480p/playlist.m3u8", resolution: "854x480" }, { label: "original", bandwidth: 4200000, playlist: "original/playlist.m3u8", resolution: "1280x720" }],
      })),
    })),
  }));
  await db.collection("courses").insertMany(courses);
  const course = Object.fromEntries(Object.keys(COURSES).map((key, i) => [key, courses[i]]));

  if (video) {
    for (const lecture of [...course.accounting.chapters, ...course.python.chapters].flatMap((c) => c.videos)) {
      for (const [name, body] of Object.entries(video.files)) put(`hls/${lecture.videoId}/${name}`, body, { "content-type": name.endsWith(".ts") ? "video/mp2t" : "application/vnd.apple.mpegurl" });
    }
  }

  const users = Object.entries(USERS).map(([key, u]) => ({
    _id: idOf(`user-${key}`), userName: u.userName, email: u.email, password: hash, courses: u.courses.map((c) => course[c]._id), verified: u.verified !== false, userId: u.userId, admin: !!u.admin, sessionLimitExempt: false,
    ...(u.stopped ? { deactivatedAt: at(3 * DAY) } : {}), createdAt: at(30 * DAY), updatedAt: at(2 * DAY), __v: 0,
  }));
  // Enough students for the admin lists to need more than one page.
  const NAMES = ["أحمد كريم", "مريم علي", "حسين جاسم", "زينب عباس", "يوسف سالم", "هدى فاضل", "مصطفى رائد", "رنا سعد"];
  for (let i = 0; i < 60; i++) {
    users.push({ _id: idOf(`user-extra-${i}`), userName: `${NAMES[i % NAMES.length]} ${i + 1}`, email: `extra${i}@example.test`, password: hash, courses: i % 3 ? [course[i % 2 ? "accounting" : "python"]._id] : [], verified: true, userId: 2000 + i, admin: false, sessionLimitExempt: false, createdAt: at((i + 1) * 8 * 60 * MINUTE), updatedAt: at(DAY), __v: 0 });
  }
  await db.collection("users").insertMany(users);
  await db.collection("counters").insertOne({ count: 5120, __v: 0 });

  const body = pdf();
  const file = (key, courseKey, extra = {}) => {
    const objectKey = `documents/${uuidOf(`file-${key}`)}`;
    put(objectKey, body, { "content-type": "application/pdf" });
    return { _id: idOf(`file-${key}`), courseId: course[courseKey]._id, chapterId: null, videoId: null, title: key, description: "", originalName: `${key}.pdf`, ext: "pdf", mimeType: "application/pdf", size: body.length, checksum: crypto.createHash("sha256").update(body).digest("hex"), objectKey, status: "ready", published: true, locked: false, sortOrder: 0, revision: 0, scan: "not_scanned", uploadedBy: idOf("user-admin"), createdAt: at(5 * DAY), updatedAt: at(4 * DAY), __v: 0, ...extra };
  };
  const lecture = (key, ci, vi) => ({ chapterId: course[key].chapters[ci]._id, videoId: course[key].chapters[ci].videos[vi]._id });
  await db.collection("coursedocuments").insertMany([
    file("خطة الدورة", "accounting", { description: "المواضيع والمراجع" }),
    file("ملخص الفصل الأول", "accounting", { chapterId: course.accounting.chapters[0]._id }),
    file("تمارين المحاضرة 1", "accounting", { ...lecture("accounting", 0, 0), slot: 0 }),
    file("حلول التمارين", "accounting", { ...lecture("accounting", 0, 0), slot: 1, sortOrder: 1, locked: true }),
    file("مسودة غير منشورة", "accounting", { ...lecture("accounting", 0, 0), slot: 2, sortOrder: 2, published: false }),
    file("ملف المحاضرة المقفلة", "accounting", { ...lecture("accounting", 0, 1), slot: 0 }),
    file("Python cheat sheet", "python"),
    file("ملف فصل مقفل", "python", { chapterId: course.python.chapters[2]._id }),
    file("نماذج رسائل", "english"),
    file("أطلس العظام", "anatomy"),
  ]);

  const progress = (userKey, key, ci, vi, share, ago) => {
    const target = lecture(key, ci, vi);
    const duration = course[key].chapters[ci].videos[vi].durationSeconds;
    const done = share >= 0.9;
    return { userId: idOf(`user-${userKey}`), courseId: course[key]._id, lectureId: target.videoId, views: 1 + (vi % 3), watchSeconds: Math.round(duration * share), duration, b: Object.fromEntries(Array.from({ length: Math.round(50 * share) }, (_, i) => [i, 1])), firstAt: at(ago + DAY), lastAt: at(ago), ...(done ? { completedAt: at(ago) } : {}), __v: 0 };
  };
  await db.collection("lectureprogresses").insertMany([
    ...[0, 1, 2, 3].map((vi) => progress("student", "accounting", 0, vi, 1, (6 - vi) * DAY)),
    progress("student", "accounting", 0, 4, 0.45, 3 * 60 * MINUTE),
    progress("student", "python", 0, 0, 1, 9 * DAY),
    ...[[0, 0], [0, 1], [1, 0], [1, 1]].map(([ci, vi]) => progress("finished", "english", ci, vi, 1, 12 * DAY)),
  ]);

  const days = [];
  for (let d = 0; d < 28; d++) {
    const day = new Date(now - d * DAY).toLocaleDateString("en-CA", { timeZone: "Asia/Baghdad" });
    for (const [i, key] of ["accounting", "python"].entries()) days.push({ day, userId: idOf(`user-extra-${(d + i) % 20}`), courseId: course[key]._id, watchSeconds: 900 + ((d * 37 + i * 11) % 50) * 60, lectureViews: 2 + ((d + i) % 5), courseViews: 1 + (d % 4), downloads: d % 3, at: at(d * DAY), __v: 0 });
  }
  await db.collection("activitydays").insertMany(days);

  const notice = (n, extra) => ({ _id: idOf(`notice-${n}`), userId: idOf("user-student"), courseId: null, subject: "", detail: "", url: "/notifications", count: 1, updated: false, unread: true, expiresAt: at(-60 * DAY), createdAt: extra.at, updatedAt: extra.at, __v: 0, groupKey: `seed-${n}`, ...extra });
  await db.collection("notifications").insertMany([
    notice(1, { kind: "files", courseId: course.accounting._id, subject: course.accounting.title, detail: "حلول التمارين", count: 3, url: `/watch/${course.accounting._id}`, at: at(20 * MINUTE) }),
    notice(2, { kind: "lecture", courseId: course.python._id, subject: course.python.title, detail: "قراءة ملف CSV", url: `/watch/${course.python._id}`, at: at(5 * 60 * MINUTE) }),
    notice(3, { kind: "status", detail: "صيانة قصيرة الليلة الساعة 2:00", unread: false, readAt: at(DAY), at: at(2 * DAY) }),
  ]);
  const ticket = (n, extra) => ({ _id: idOf(`ticket-${n}`), pageKey: "watch", pageLabel: "صفحة المشاهدة", issueKey: "video-not-playing", issueLabel: "الفيديو لا يعمل أو تظهر شاشة سوداء", message: "الفيديو يتوقف بعد دقيقة من التشغيل على هاتفي.", status: "open", ip: "203.0.113.20", userAgent: "Mozilla/5.0 (Linux; Android 13)", createdAt: at(n * 5 * 60 * MINUTE), updatedAt: at(n * 5 * 60 * MINUTE), __v: 0, ...extra });
  await db.collection("supporttickets").insertMany([
    ticket(1, { sender: idOf("user-student"), userId: 1042, userName: USERS.student.userName, email: USERS.student.email, reportedFrom: `/watch/${course.accounting._id}` }),
    ticket(2, { guestContact: "@example_guest", pageKey: "signup", pageLabel: "إنشاء الحساب وتوثيق البريد", issueKey: "mail-not-arriving", issueLabel: "رسالة التوثيق لا تصل", message: "سجلت حساباً ولم تصل الرسالة." }),
    ticket(3, { sender: idOf("user-finished"), userId: 1044, userName: USERS.finished.userName, email: USERS.finished.email, status: "resolved", resolvedAt: at(DAY) }),
  ]);
  await db.collection("signins").insertMany([1, 3, 8].map((d) => ({ userId: idOf("user-student"), at: at(d * DAY), ip: "203.0.113.20", userAgent: "Mozilla/5.0 (Linux; Android 13)", __v: 0 })));
  // A private chat between the super admin and the admin. (Only the new app knows these collections.)
  const said = [["super", "السلام عليكم، هل اكتملت محاضرات الفصل الثاني؟"], ["admin", "وعليكم السلام. نعم، رُفعت كلها أمس."], ["super", "ممتاز، شكراً لك."], ["super", "راجع أيضاً ملفات الدورة: https://example.test/files"]];
  await db.collection("chats").insertOne({ _id: idOf("chat"), superId: idOf("user-super"), adminId: idOf("user-admin"), rev: said.length, locked: false, last: { seq: said.length, side: "super", text: said.at(-1)[1], at: at(3_600_000) }, unread: { super: 0, admin: 1 }, read: { super: 2, admin: 3 }, createdAt: at(DAY), updatedAt: at(3_600_000) });
  await db.collection("chatmessages").insertMany(said.map(([side, text], n) => ({ _id: idOf(`chat-${n}`), chatId: idOf("chat"), seq: n + 1, rev: n + 1, side, key: `seeded-message-000${n}`, text, at: at(n < 3 ? DAY - n * 60_000 : 3_600_000) })));
  await db.collection("adminactions").insertMany([["enrolled", "سارة أحمد"], ["file_published", "خطة الدورة"], ["settings_changed", ""]].map(([action, target], i) => ({ adminName: USERS.admin.userName, adminNumber: 1002, action, target, courseId: null, at: at((i + 1) * DAY), __v: 0 })));
  const design = (subject) => ({ lang: "ar", subject, teaser: "", theme: "light", colours: {}, blocks: [
    { kind: "heading", text: "مرحباً {name}", align: "start" }, { kind: "text", text: "أضفنا دورة جديدة. **التسجيل مفتوح** حتى نهاية الشهر.", align: "start", size: "normal" }, { kind: "list", text: "شرح مبسّط\nأمثلة محلولة", numbered: false },
    { kind: "button", label: "مشاهدة الدورات", url: "https://example.test/courses", align: "start", wide: false },
  ] });
  const audience = { who: "filter", people: [], enrolment: "out", courses: [String(course.python._id)], lang: "any", joinedFrom: "", joinedTo: "", activity: "active", days: 30, waiting: false };
  await db.collection("mailcampaigns").insertMany([
    { _id: idOf("letter-draft"), design: design("دورة جديدة"), audience, status: "draft", by: USERS.super.userName, createdAt: at(DAY), updatedAt: at(DAY) },
    { _id: idOf("letter-sent"), design: design("نتائج الفصل الأول"), audience, status: "done", by: USERS.super.userName, createdAt: at(4 * DAY), updatedAt: at(4 * DAY), startedAt: at(4 * DAY), finishedAt: at(4 * DAY), total: 2 },
  ]);
  const mail = (n, who, extra) => ({ _id: idOf(`mail-${n}`), kind: "verify", userId: idOf(`user-${who}`), to: USERS[who].email, domain: "example.test", via: "resend", status: "delivered", at: at(n * 5 * 60 * MINUTE), changedAt: at(n * 5 * 60 * MINUTE), ...extra });
  await db.collection("mails").insertMany([
    mail(1, "unverified", { status: "bounced", why: "refused", detail: "smtp; 550-5.7.1 Our system has detected that this message is likely unsolicited mail due to the very low reputation of the sending domain." }),
    mail(2, "student", { kind: "reset" }), mail(3, "finished", { kind: "changed", status: "bounced", why: "full", detail: "452 4.2.2 The recipient's inbox is out of storage space." }),
    mail(20, "student", { kind: "bulk", campaignId: idOf("letter-sent") }), mail(21, "fresh", { kind: "bulk", campaignId: idOf("letter-sent"), status: "sent" }),
  ]);
  await connection.close();
};

module.exports = { seed, USERS, COURSES, PASSWORD, idOf, uuidOf };
