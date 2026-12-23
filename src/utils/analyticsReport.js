/**
 * Reads the numbers for the admin analytics pages.
 *
 * The sums are done here rather than in the database: the data is small (one line per
 * person, day and course) and it keeps the queries simple and indexed.
 */
const ActivityDay = require("../models/activityDay.js");
const LectureProgress = require("../models/lectureProgress.js");
const FileDownload = require("../models/fileDownload.js");
const SignIn = require("../models/signIn.js");
const AdminAction = require("../models/adminAction.js");
const User = require("../models/user.js");
const Course = require("../models/course.js");
const CourseDocument = require("../models/courseDocument.js");
const SupportTicket = require("../models/supportTicket.js");
const Notification = require("../models/notification.js");
const PushSubscription = require("../models/pushSubscription.js");
const sessionManager = require("./sessionManager.js");
const { PARTS, SEEN, dayOf, coverage, partLength } = require("./analytics.js");

const SHOWN_DAYS = 90;
const RANGES = [7, 30, 90];
const DAY_MS = 24 * 60 * 60 * 1000;
const COURSE_FIELDS = "title documentsLocked chapters._id chapters.chapTitle chapters.videos._id chapters.videos.title chapters.videos.durationSeconds";

/** The last `count` days, oldest first. */
const lastDays = (count) => Array.from({ length: count }, (_, i) => dayOf(new Date(Date.now() - (count - 1 - i) * DAY_MS)));
const lecturesOf = (course) =>
  (course.chapters || []).flatMap((chapter) => (chapter.videos || []).map((video) => ({ id: String(video._id), title: video.title, chapter: chapter.chapTitle, duration: video.durationSeconds || 0 })));
const activityRows = (days, extra = {}) =>
  ActivityDay.find({ ...extra, day: { $gte: days[0] } }, "day userId courseId watchSeconds lectureViews courseViews downloads").lean();
const percentOf = (progress) => (!progress ? 0 : progress.completedAt ? 1 : coverage(progress));
const started = (progress) => !!progress && ((progress.views || 0) > 0 || (progress.watchSeconds || 0) > 0);
const studentIds = async () => new Set((await User.find({ admin: true }, "_id").lean()).map((u) => String(u._id)));

/** Day-by-day sums. `active` counts people, so it is a set per day, not a sum. */
const byDay = (rows, days) => {
  const index = new Map(days.map((d, i) => [d, i]));
  const zero = () => days.map(() => 0);
  const series = { active: zero(), watchMinutes: zero(), lectureViews: zero(), courseViews: zero(), downloads: zero() };
  const people = days.map(() => new Set());
  const seconds = zero();
  for (const row of rows) {
    const i = index.get(row.day);
    if (i === undefined) continue;
    if (row.userId) people[i].add(String(row.userId));
    seconds[i] += row.watchSeconds || 0;
    series.lectureViews[i] += row.lectureViews || 0;
    series.courseViews[i] += row.courseViews || 0;
    series.downloads[i] += row.downloads || 0;
  }
  series.active = people.map((p) => p.size);
  series.watchMinutes = seconds.map((s) => Math.round(s / 60));
  return series;
};

/** Totals over the days in `days` (a set), people counted once. */
const totalsFor = (rows, days, signups) => {
  const people = new Set();
  const out = { active: 0, watchSeconds: 0, lectureViews: 0, courseViews: 0, downloads: 0, signups: 0 };
  for (const row of rows) {
    if (!days.has(row.day)) continue;
    if (row.userId) people.add(String(row.userId));
    for (const key of ["watchSeconds", "lectureViews", "courseViews", "downloads"]) out[key] += row[key] || 0;
  }
  out.active = people.size;
  out.signups = signups.filter((d) => days.has(d)).length;
  return out;
};

/** Where the enrolled students of one course are: started, half way, finished. */
const courseStanding = (course, students, progress) => {
  const lectures = lecturesOf(course);
  const mine = new Map();
  for (const p of progress) mine.set(`${p.userId}:${p.lectureId}`, p);
  const funnel = { enrolled: students.length, started: 0, halfway: 0, finished: 0 };
  let sum = 0;
  for (const student of students) {
    const rows = lectures.map((l) => mine.get(`${student._id}:${l.id}`));
    const percent = lectures.length ? rows.reduce((n, p) => n + percentOf(p), 0) / lectures.length : 0;
    sum += percent;
    if (rows.some(started)) funnel.started++;
    if (percent >= 0.5) funnel.halfway++;
    if (lectures.length && rows.every((p) => p && p.completedAt)) funnel.finished++;
  }
  return { funnel, avgPercent: students.length ? Math.round((sum / students.length) * 100) : 0, lectures: lectures.length };
};

const enrolledIn = (users, courseId) => users.filter((u) => (u.courses || []).some((c) => String(c) === String(courseId)));

const overview = async () => {
  const days = lastDays(SHOWN_DAYS * 2); // twice as far back, to compare with the period before
  const [rows, courses, users, progress] = await Promise.all([
    activityRows(days),
    Course.find({}, COURSE_FIELDS).lean(),
    User.find({}, "admin courses createdAt").lean(),
    LectureProgress.find({}, "userId courseId lectureId b duration views watchSeconds completedAt").lean(),
  ]);
  const students = users.filter((u) => !u.admin);
  const signups = students.filter((u) => u.createdAt).map((u) => dayOf(new Date(u.createdAt)));
  const shown = days.slice(-SHOWN_DAYS);

  const totals = {};
  for (const range of RANGES) {
    totals[range] = {
      ...totalsFor(rows, new Set(days.slice(-range)), signups),
      before: totalsFor(rows, new Set(days.slice(-range * 2, -range)), signups),
    };
  }
  const month = new Set(days.slice(-30));
  return {
    days: shown,
    series: { ...byDay(rows, shown), signups: shown.map((d) => signups.filter((s) => s === d).length) },
    totals,
    students: students.length,
    courses: courses.map((course) => {
      const own = rows.filter((r) => String(r.courseId) === String(course._id) && month.has(r.day));
      const standing = courseStanding(course, enrolledIn(students, course._id), progress.filter((p) => String(p.courseId) === String(course._id)));
      return {
        id: String(course._id),
        title: course.title,
        ...standing.funnel,
        avgPercent: standing.avgPercent,
        active: new Set(own.filter((r) => r.userId).map((r) => String(r.userId))).size,
        watchSeconds: own.reduce((n, r) => n + (r.watchSeconds || 0), 0),
      };
    }),
  };
};

const courseReport = async (courseId) => {
  const course = await Course.findById(courseId, COURSE_FIELDS).lean();
  if (!course) return null;
  const days = lastDays(SHOWN_DAYS);
  const [rows, users, progress, documents, downloads] = await Promise.all([
    activityRows(days, { courseId }),
    User.find({}, "admin courses userName").lean(),
    LectureProgress.find({ courseId }, "userId lectureId b duration views watchSeconds completedAt").lean(),
    CourseDocument.find({ courseId, status: "ready" }, "title uploadedBy createdAt videoId").lean(),
    FileDownload.find({ courseId }, "userId documentId count").lean(),
  ]);
  const students = users.filter((u) => !u.admin);
  const names = new Map(users.map((u) => [String(u._id), u.userName]));
  const standing = courseStanding(course, enrolledIn(students, courseId), progress);
  const lectures = lecturesOf(course).map((lecture) => {
    const seen = progress.filter((p) => String(p.lectureId) === lecture.id && started(p));
    return {
      ...lecture,
      viewers: seen.length,
      completed: seen.filter((p) => p.completedAt).length,
      avgPercent: seen.length ? Math.round((seen.reduce((n, p) => n + coverage(p), 0) / seen.length) * 100) : 0,
      watchSeconds: seen.reduce((n, p) => n + (p.watchSeconds || 0), 0),
    };
  });
  return {
    course: { id: String(course._id), title: course.title },
    days,
    series: byDay(rows, days),
    funnel: standing.funnel,
    avgPercent: standing.avgPercent,
    lectures,
    files: documents
      .map((doc) => {
        const of = downloads.filter((d) => String(d.documentId) === String(doc._id));
        return {
          title: doc.title,
          downloads: of.reduce((n, d) => n + (d.count || 0), 0),
          students: of.length,
          uploadedBy: names.get(String(doc.uploadedBy)) || "—",
          at: doc.createdAt,
        };
      })
      .sort((a, b) => b.downloads - a.downloads),
  };
};

/** How far into one lecture people stay, and which parts they play again. */
const lectureReport = async (courseId, lectureId) => {
  const course = await Course.findById(courseId, COURSE_FIELDS).lean();
  const lecture = course && lecturesOf(course).find((l) => l.id === String(lectureId));
  if (!lecture) return null;
  const progress = (await LectureProgress.find({ courseId, lectureId }, "b duration views watchSeconds completedAt").lean()).filter(started);
  const duration = lecture.duration || Math.max(0, ...progress.map((p) => p.duration || 0));
  const viewers = progress.length;
  const retention = [];
  const plays = [];
  for (let i = 0; i < PARTS; i++) {
    let reached = 0;
    let times = 0;
    for (const p of progress) {
      const length = partLength(p.duration || duration);
      const seconds = (p.b && p.b[i]) || 0;
      if (length && seconds >= length * SEEN) {
        reached++;
        times += seconds / length;
      }
    }
    retention.push(viewers ? Math.round((reached / viewers) * 100) : 0);
    plays.push(reached ? Math.round((times / reached) * 100) / 100 : 0);
  }
  let drop = 0;
  let dropAt = null;
  for (let i = 1; i < PARTS; i++) {
    if (retention[i - 1] - retention[i] > drop) {
      drop = retention[i - 1] - retention[i];
      dropAt = Math.round(i * partLength(duration));
    }
  }
  const top = Math.max(0, ...plays);
  return {
    course: { id: String(course._id), title: course.title },
    lecture: { ...lecture, duration },
    viewers,
    views: progress.reduce((n, p) => n + (p.views || 0), 0),
    completed: progress.filter((p) => p.completedAt).length,
    avgPercent: viewers ? Math.round((progress.reduce((n, p) => n + coverage(p), 0) / viewers) * 100) : 0,
    watchSeconds: progress.reduce((n, p) => n + (p.watchSeconds || 0), 0),
    retention,
    plays,
    dropAt,
    drop,
    // Only worth pointing at when a fair share actually went back to it.
    rewatchAt: top >= 1.3 ? Math.round(plays.indexOf(top) * partLength(duration)) : null,
  };
};

const studentList = async () => {
  const days = lastDays(SHOWN_DAYS * 2);
  const [users, rows] = await Promise.all([User.find({}, "userName email userId admin verified courses createdAt").lean(), activityRows(days)]);
  const month = new Set(days.slice(-30));
  const seen = new Map();
  for (const row of rows) {
    if (!row.userId) continue;
    const entry = seen.get(String(row.userId)) || { last: "", watch: 0, active: new Set() };
    if (row.day > entry.last) entry.last = row.day;
    if (month.has(row.day)) {
      entry.watch += row.watchSeconds || 0;
      entry.active.add(row.day);
    }
    seen.set(String(row.userId), entry);
  }
  return users
    .filter((u) => !u.admin)
    .map((u) => {
      const entry = seen.get(String(u._id));
      return {
        number: u.userId,
        name: u.userName,
        email: u.email,
        verified: !!u.verified,
        courses: (u.courses || []).length,
        lastActive: entry ? entry.last : "",
        activeDays: entry ? entry.active.size : 0,
        watchSeconds: entry ? entry.watch : 0,
      };
    })
    .sort((a, b) => b.lastActive.localeCompare(a.lastActive) || b.watchSeconds - a.watchSeconds);
};

/** Everything the platform holds about one account, except secrets. */
const userRecord = async (number) => {
  if (!Number.isInteger(number)) return null;
  const user = await User.findOne({ userId: number }, "userName email userId admin verified courses createdAt sessionLimitExempt").lean();
  if (!user) return null;
  const userId = user._id;
  const days = lastDays(SHOWN_DAYS);
  const [rows, courses, progress, downloads, signIns, sessions, tickets, notes, devices] = await Promise.all([
    activityRows(days, { userId }),
    Course.find({}, COURSE_FIELDS).lean(),
    LectureProgress.find({ userId }, "courseId lectureId b duration views watchSeconds completedAt firstAt lastAt").lean(),
    FileDownload.find({ userId }).sort({ lastAt: -1 }).lean(),
    SignIn.find({ userId }).sort({ at: -1 }).limit(50).lean(),
    sessionManager.getActiveSessions(userId),
    SupportTicket.find({ sender: userId }, "issueLabel pageLabel status createdAt").sort({ createdAt: -1 }).limit(50).lean(),
    Notification.find({ userId }, "kind subject detail at unread readAt").sort({ at: -1 }).limit(30).lean(),
    PushSubscription.countDocuments({ userId }),
  ]);
  const titles = new Map(courses.map((c) => [String(c._id), c.title]));
  const enrolled = new Set((user.courses || []).map(String));
  const series = byDay(rows, days);
  const activeDays = [...new Set(rows.map((r) => r.day))].sort();

  return {
    account: {
      name: user.userName,
      number: user.userId,
      email: user.email,
      verified: !!user.verified,
      admin: !!user.admin,
      joinedAt: user.createdAt || null,
      moreThanOneDevice: !!(user.admin || user.sessionLimitExempt),
      pushDevices: devices,
    },
    activity: {
      lastActiveDay: activeDays.at(-1) || null,
      activeDaysLast30: activeDays.filter((d) => d >= days.at(-30)).length,
      watchSeconds: progress.reduce((n, p) => n + (p.watchSeconds || 0), 0),
      days,
      watchMinutes: series.watchMinutes,
      lectureViews: series.lectureViews,
      downloads: series.downloads,
    },
    courses: courses
      .filter((c) => enrolled.has(String(c._id)) || progress.some((p) => String(p.courseId) === String(c._id)))
      .map((course) => {
        const lectures = lecturesOf(course).map((lecture) => {
          const p = progress.find((x) => String(x.lectureId) === lecture.id);
          return {
            title: lecture.title,
            chapter: lecture.chapter,
            percent: Math.round(percentOf(p) * 100),
            views: (p && p.views) || 0,
            watchSeconds: (p && p.watchSeconds) || 0,
            completedAt: (p && p.completedAt) || null,
            lastAt: (p && p.lastAt) || null,
          };
        });
        return {
          title: course.title,
          enrolled: enrolled.has(String(course._id)),
          percent: lectures.length ? Math.round(lectures.reduce((n, l) => n + l.percent, 0) / lectures.length) : 0,
          lectures,
        };
      }),
    downloads: downloads.map((d) => ({ title: d.title, course: titles.get(String(d.courseId)) || "—", count: d.count, firstAt: d.firstAt, lastAt: d.lastAt })),
    signIns: signIns.map((s) => ({ at: s.at, ip: s.ip, userAgent: s.userAgent })),
    sessions: (sessions || []).map((s) => ({ ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt })),
    supportReports: tickets.map((t) => ({ id: String(t._id), issue: t.issueLabel, page: t.pageLabel, status: t.status, at: t.createdAt })),
    notifications: notes.map((n) => ({ kind: n.kind, about: n.subject, detail: n.detail, at: n.at, readAt: n.unread ? null : n.readAt || null })),
  };
};

const history = async () => {
  const [actions, courses] = await Promise.all([AdminAction.find({}).sort({ at: -1 }).limit(200).lean(), Course.find({}, "title").lean()]);
  const titles = new Map(courses.map((c) => [String(c._id), c.title]));
  return actions.map((a) => ({
    admin: a.adminName,
    action: a.action,
    target: a.target,
    course: a.courseId ? titles.get(String(a.courseId)) || "" : "",
    at: a.at,
  }));
};

module.exports = { overview, courseReport, lectureReport, studentList, userRecord, history, RANGES };
