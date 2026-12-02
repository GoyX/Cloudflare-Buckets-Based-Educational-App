const mongoose = require("mongoose");
const { validationResult } = require("express-validator");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const catalog = require("../utils/catalog.js");
const ownership = require("../utils/ownership.js");
const sessionManager = require("../utils/sessionManager.js");
const logger = require("../utils/logger.js");
const { saveThumbnail, deleteThumbnail } = require("../utils/storageEngine.js");
const { parseQualities, UUID_RE } = require("../utils/validator.js");
const { renderError } = require("../utils/respond.js");

const isId = (id) => mongoose.isObjectIdOrHexString(id);
const parseUserId = (value) => (typeof value === "string" && /^\d{1,12}$/.test(value) ? Number(value) : null);
const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const actor = (req) => (req.user && req.user.data) || "unknown";
const MAX_CHAPTERS = 100;
const MAX_VIDEOS = 500;

const renderDashboard = async (req, res, { foundUser = null, error = null, status = 200 } = {}) => {
  const courses = await Course.find({}, "title students").lean();
  return res.status(status).render("dashboard", { courses, user: req.user, foundUser, error });
};

const dashboardGET = (req, res) => renderDashboard(req, res);

const dashboardPOST = async (req, res) => {
  const userId = parseUserId(req.body.userId);
  if (userId === null) return renderDashboard(req, res, { error: "رقم المستخدم غير صالح", status: 400 });
  const foundUser = await User.findOne({ userId }, "userName email userId admin verified courses").lean();
  return renderDashboard(req, res, { foundUser, error: foundUser ? null : "لا يوجد مستخدم بهذا الرقم", status: foundUser ? 200 : 404 });
};

const renderAddCourse = (req, res, { errors = null, error = null, status = 200 } = {}) =>
  res.status(status).render("addCourse", { user: req.user, errors, error });

const addCourseGET = (req, res) => renderAddCourse(req, res);

const addCoursePOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return renderAddCourse(req, res, { errors: errors.array(), status: 400 });
  if (!req.file) return renderAddCourse(req, res, { error: "يرجى رفع صورة مصغرة للكورس", status: 400 });

  const { title, description, price, lang, hours } = req.body;
  const chapterTitle = asList(req.body.chapterTitle);
  const videoTitle = asList(req.body.videoTitle);
  const videoIdList = asList(req.body.videoId);
  const keyHexList = asList(req.body.keyHex);
  const durationList = asList(req.body.durationSeconds);
  const qualitiesJsonList = asList(req.body.qualitiesJson);
  const videoChapter = asList(req.body.videoChapter);
  const learnPoints = asList(req.body.learnPoint);

  const allStrings = [chapterTitle, videoTitle, videoIdList, keyHexList, durationList, qualitiesJsonList, videoChapter, learnPoints].every((l) => l.every((x) => typeof x === "string"));
  if (!allStrings) return renderAddCourse(req, res, { error: "بيانات غير صالحة", status: 400 });
  if (chapterTitle.length === 0) return renderAddCourse(req, res, { error: "يجب إضافة فصل واحد على الأقل", status: 400 });
  if (chapterTitle.length > MAX_CHAPTERS || videoTitle.length > MAX_VIDEOS || learnPoints.length > 30) {
    return renderAddCourse(req, res, { error: "عدد الفصول أو الفيديوهات يتجاوز الحد المسموح", status: 400 });
  }
  const n = videoTitle.length;
  if ([videoIdList, keyHexList, durationList, qualitiesJsonList].some((l) => l.length !== n)) {
    return renderAddCourse(req, res, { error: "بيانات الفيديوهات غير مكتملة — تأكد من اكتمال رفع جميع الفيديوهات قبل الحفظ", status: 400 });
  }

  const chapters = chapterTitle.map((t) => ({ chapTitle: t.trim().slice(0, 256), videos: [] }));
  for (let i = 0; i < n; i++) {
    const chIdx = parseInt(videoChapter[i], 10);
    if (Number.isNaN(chIdx) || chIdx < 0 || chIdx >= chapters.length) continue;
    if (!UUID_RE.test(videoIdList[i].trim()) || !/^[0-9a-f]{32}$/i.test(keyHexList[i].trim())) {
      return renderAddCourse(req, res, { error: `معرّف أو مفتاح الفيديو غير صالح: ${videoTitle[i].slice(0, 60)}`, status: 400 });
    }
    let qualities;
    try {
      qualities = parseQualities(qualitiesJsonList[i]);
    } catch {
      return renderAddCourse(req, res, { error: `بيانات الجودة غير صالحة للفيديو: ${videoTitle[i].slice(0, 60)}`, status: 400 });
    }
    chapters[chIdx].videos.push({
      title: videoTitle[i].trim().slice(0, 256),
      videoId: videoIdList[i].trim().toLowerCase(),
      keyHex: keyHexList[i].trim().toLowerCase(),
      durationSeconds: parseFloat(durationList[i]) || 0,
      qualities,
    });
  }

  // Everything validated: only now touch the disk.
  const thumbnail = await saveThumbnail(req.file, req.id);
  try {
    await Course.create({
      title, description, price: parseFloat(price), lang, hours: parseFloat(hours),
      learnPoint: learnPoints.map((p) => p.trim().slice(0, 300)).filter(Boolean),
      thumbnail, lecturesNumber: n, chapters,
    });
  } catch (err) {
    await deleteThumbnail(thumbnail);
    throw err;
  }
  catalog.invalidate();
  logger.audit("admin.course_created", { requestId: req.id, admin: actor(req), videos: n, outcome: "success" });
  return res.redirect("/admin/courses");
};

const manageCoursesGET = async (req, res) => {
  const courses = await Course.find({}, "title thumbnail students price").lean();
  return res.render("manageCourses", { courses, user: req.user });
};

const deleteCoursePOST = async (req, res) => {
  const { courseId } = req.params;
  if (!isId(courseId)) return renderError(req, res, { status: 404, message: "الكورس غير موجود", back: "/admin/courses" });
  const deleted = await Course.findByIdAndDelete(courseId, { projection: "thumbnail" }).lean();
  await User.updateMany({ courses: courseId }, { $pull: { courses: new mongoose.Types.ObjectId(courseId) } });
  if (deleted) await deleteThumbnail(deleted.thumbnail);
  catalog.invalidate();
  ownership.invalidate();
  logger.audit("admin.course_deleted", { requestId: req.id, admin: actor(req), courseId, outcome: deleted ? "success" : "not_found" });
  return res.redirect("/admin/courses");
};

const findTarget = async (req, res, projection) => {
  const userId = parseUserId(req.params.userId);
  const target = userId === null ? null : await User.findOne({ userId }, projection).lean();
  if (!target) renderError(req, res, { status: 404, message: "المستخدم غير موجود", back: "/dashboard" });
  return target;
};

const userManageGET = async (req, res) => {
  const targetUser = await findTarget(req, res, "userName email userId admin verified courses sessionLimitExempt");
  if (!targetUser) return undefined;
  const allCourses = await Course.find({}, "title thumbnail").lean();
  const ownedCourseIds = new Set(targetUser.courses.map((id) => id.toString()));
  const activeSessions = await sessionManager.getActiveSessions(targetUser._id);
  return res.render("userManage", { userM: targetUser, courses: allCourses, ownedCourseIds, activeSessions, user: req.user, error: null, note: null });
};

const userManagePOST = async (req, res) => {
  const { courseId, action } = req.body;
  const back = `/admin/manage/${req.params.userId}`;
  if (!isId(courseId)) return renderError(req, res, { status: 404, message: "الكورس غير موجود", back });
  if (action !== "add" && action !== "remove") return renderError(req, res, { status: 400, message: "إجراء غير صالح", back });
  const target = await findTarget(req, res, "_id");
  if (!target) return undefined;

  const courseOid = new mongoose.Types.ObjectId(courseId);
  if (action === "add") {
    if (!(await Course.exists({ _id: courseOid }))) return renderError(req, res, { status: 404, message: "الكورس غير موجود", back });
    // Count a student only when enrolment actually changed (the old code drifted on repeats).
    const r = await User.updateOne({ _id: target._id, courses: { $ne: courseOid } }, { $addToSet: { courses: courseOid } });
    if (r.modifiedCount === 1) await Course.updateOne({ _id: courseOid }, { $inc: { students: 1 } });
  } else {
    const r = await User.updateOne({ _id: target._id, courses: courseOid }, { $pull: { courses: courseOid } });
    if (r.modifiedCount === 1) await Course.updateOne({ _id: courseOid, students: { $gt: 0 } }, { $inc: { students: -1 } });
  }
  catalog.invalidate();
  ownership.invalidate();
  logger.audit("admin.enrolment_changed", { requestId: req.id, admin: actor(req), action, targetRef: String(target._id), courseId, outcome: "success" });
  return res.redirect(back);
};

const toggleSessionExemptPOST = async (req, res) => {
  const target = await findTarget(req, res, "_id");
  if (!target) return undefined;
  await User.updateOne({ _id: target._id }, [{ $set: { sessionLimitExempt: { $not: [{ $ifNull: ["$sessionLimitExempt", false] }] } } }]);
  logger.audit("admin.session_exempt_toggled", { requestId: req.id, admin: actor(req), targetRef: String(target._id), outcome: "success" });
  return res.redirect(`/admin/manage/${req.params.userId}`);
};

const revokeSessionPOST = async (req, res) => {
  const { sessionId } = req.params;
  const target = await findTarget(req, res, "_id");
  if (!target) return undefined;
  // The URL says which user's session this is; refuse to revoke someone else's through it.
  const sessions = await sessionManager.getActiveSessions(target._id);
  if (!sessions.some((s) => s.sessionId === sessionId)) {
    return renderError(req, res, { status: 404, message: "الجلسة غير موجودة", back: `/admin/manage/${req.params.userId}` });
  }
  await sessionManager.revokeSession(sessionId);
  logger.audit("admin.session_revoked", { requestId: req.id, admin: actor(req), targetRef: String(target._id), outcome: "success" });
  return res.redirect(`/admin/manage/${req.params.userId}`);
};

module.exports = {
  dashboardGET, dashboardPOST, addCourseGET, addCoursePOST, manageCoursesGET, deleteCoursePOST,
  userManageGET, userManagePOST, toggleSessionExemptPOST, revokeSessionPOST,
};
