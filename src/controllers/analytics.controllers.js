/** Admin analytics pages, and the one report the video player sends. */
const mongoose = require("mongoose");
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const analytics = require("../utils/analytics.js");
const reports = require("../utils/analyticsReport.js");
const logger = require("../utils/logger.js");
const { renderError } = require("../utils/respond.js");

const MAX_LECTURE_SECONDS = 12 * 60 * 60;
const isId = (v) => typeof v === "string" && /^[0-9a-f]{24}$/i.test(v);

/** POST /analytics/watch — what the player played since its last report. */
const watchPOST = async (req, res) => {
  const { courseId, lectureId, ranges, duration, start } = req.body || {};
  if (!isId(courseId) || !isId(lectureId) || !Array.isArray(ranges)) return res.sendStatus(400);
  // Admins' own viewing is not part of the numbers.
  if (req.user.admin) return res.sendStatus(204);
  if (!(await connectDB())) return res.sendStatus(503);

  const [viewer, course] = await Promise.all([
    User.findOne({ email: req.user.data }, "courses").lean(),
    Course.findById(courseId, "chapters.videos._id chapters.videos.durationSeconds").lean(),
  ]);
  if (!viewer || !(viewer.courses || []).some((c) => String(c) === courseId)) return res.sendStatus(403);
  const lecture = course && course.chapters.flatMap((c) => c.videos).find((v) => String(v._id) === lectureId);
  if (!lecture) return res.sendStatus(404);
  // The stored length is trusted over the player's; old lectures may have none.
  const length = lecture.durationSeconds || (Number.isFinite(duration) ? Math.min(duration, MAX_LECTURE_SECONDS) : 0);
  if (!(length > 0)) return res.sendStatus(400);

  analytics.watched({
    userId: viewer._id,
    courseId: new mongoose.Types.ObjectId(courseId),
    lectureId: lecture._id,
    ranges,
    duration: length,
    start: start === true,
  });
  return res.sendStatus(204);
};

/* ---------- pages ---------- */
/** JSON for the charts, safe inside a <script type="application/json"> block. */
const embed = (data) => JSON.stringify(data).replace(/</g, "\\u003c");

const page = (view, load) => async (req, res) => {
  try {
    if (!(await connectDB())) return renderError(req, res, { status: 503 });
    const data = await load(req);
    if (!data) return renderError(req, res, { status: 404 });
    res.set("Cache-Control", "no-store");
    return res.render(view, { user: req.user, data, embed, fmt });
  } catch (error) {
    console.error(`${view} error:`, error);
    return res.render("error", { css: "error.css", error: "تعذّر تحميل التحليلات", back: "/dashboard", user: req.user });
  }
};

const fmt = {
  /** 5400 -> "1 س 30 د"; under a minute still says something. */
  time: (seconds) => {
    const minutes = Math.round((seconds || 0) / 60);
    if (!minutes) return seconds ? "أقل من دقيقة" : "0 د";
    const h = Math.floor(minutes / 60);
    return h ? `${h} س ${minutes % 60} د` : `${minutes} د`;
  },
  clock: (seconds) => {
    const total = Math.max(0, Math.round(seconds || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  },
  date: (value) => (value ? new Date(value).toLocaleDateString("ar-IQ-u-nu-latn", { timeZone: "Asia/Baghdad", year: "numeric", month: "short", day: "numeric" }) : "—"),
  when: (value) => (value ? new Date(value).toLocaleString("ar-IQ-u-nu-latn", { timeZone: "Asia/Baghdad", dateStyle: "medium", timeStyle: "short" }) : "—"),
  /** "Phone · Safari" is what an admin needs from a user agent. */
  device: (ua) => {
    const text = String(ua || "");
    if (!text) return "جهاز غير معروف";
    const system = /iPhone/.test(text) ? "iPhone" : /iPad/.test(text) ? "iPad" : /Android/.test(text) ? "Android" : /Windows/.test(text) ? "Windows" : /Mac OS X/.test(text) ? "Mac" : /Linux/.test(text) ? "Linux" : "جهاز آخر";
    const browser = /Edg\//.test(text) ? "Edge" : /Firefox|FxiOS/.test(text) ? "Firefox" : /OPR\//.test(text) ? "Opera" : /Chrome|CriOS/.test(text) ? "Chrome" : /Safari/.test(text) ? "Safari" : "";
    return browser ? `${system} · ${browser}` : system;
  },
};

const overviewGET = page("analytics", () => reports.overview());
const courseGET = page("analyticsCourse", (req) => (isId(req.params.courseId) ? reports.courseReport(req.params.courseId) : null));
const lectureGET = page("analyticsLecture", (req) =>
  isId(req.params.courseId) && isId(req.params.lectureId) ? reports.lectureReport(req.params.courseId, req.params.lectureId) : null,
);
const studentsGET = page("analyticsUsers", async () => ({ students: await reports.studentList() }));
const studentGET = page("analyticsUser", (req) => reports.userRecord(Number(req.params.userNumber)));
const historyGET = page("analyticsHistory", async () => ({ actions: await reports.history() }));

const studentExportGET = async (req, res) => {
  try {
    if (!(await connectDB())) return res.sendStatus(503);
    const record = await reports.userRecord(Number(req.params.userNumber));
    if (!record) return renderError(req, res, { status: 404 });
    logger.audit("admin.user_data_exported", { requestId: req.id, admin: req.user.data, userNumber: record.account.number, outcome: "success" });
    const subject = await User.findOne({ userId: record.account.number }, "_id").lean();
    await analytics.adminDid(req.user.data, "data_exported", { target: record.account.name, targetId: subject && subject._id });
    res.set("Cache-Control", "no-store");
    res.set("Content-Type", "application/json; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="student-${record.account.number}.json"`);
    return res.send(JSON.stringify({ exportedAt: new Date(), ...record }, null, 2));
  } catch (error) {
    console.error("studentExportGET error:", error);
    return res.sendStatus(500);
  }
};

module.exports = { watchPOST, overviewGET, courseGET, lectureGET, studentsGET, studentGET, studentExportGET, historyGET };
