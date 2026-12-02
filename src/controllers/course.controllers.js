const mongoose = require("mongoose");
const { validationResult } = require("express-validator");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const catalog = require("../utils/catalog.js");
const ownership = require("../utils/ownership.js");
const logger = require("../utils/logger.js");
const { parseQualities } = require("../utils/validator.js");
const { renderError } = require("../utils/respond.js");

const isId = (id) => mongoose.isObjectIdOrHexString(id);
const notFound = (req, res, back) => renderError(req, res, { status: 404, message: "الكورس غير موجود", back });

const userOwnsCourse = async (req, courseId) => {
  if (!req.user) return false;
  const userDoc = await User.findOne({ email: req.user.data }, "courses").lean();
  return !!userDoc && userDoc.courses.some((id) => id.toString() === courseId);
};

const courseShopGET = async (req, res) => {
  const courses = await catalog.allCourses();
  return res.render("courseShop", { courses, user: req.user });
};

const courseGET = async (req, res) => {
  const { courseId } = req.params;
  if (!isId(courseId)) return notFound(req, res, "/courses");
  const course = await Course.findById(courseId).lean();
  if (!course) return notFound(req, res, "/courses");
  return res.render("course", { course, user: req.user, userOwns: await userOwnsCourse(req, courseId) });
};

const coursePayment = async (req, res) => {
  const { courseId } = req.params;
  if (!isId(courseId)) return notFound(req, res, "/courses");
  const course = await Course.findById(courseId, "title price thumbnail").lean();
  if (!course) return notFound(req, res, "/courses");
  if (await userOwnsCourse(req, courseId)) return res.redirect(`/watch/${courseId}`);
  return res.render("payment", { course, user: req.user });
};

const courseManageGET = async (req, res) => {
  const { courseId } = req.params;
  if (!isId(courseId)) return notFound(req, res, "/admin/courses");
  const course = await Course.findById(courseId).lean();
  if (!course) return notFound(req, res, "/admin/courses");
  return res.render("courseManage", { course, user: req.user, errors: null, error: null });
};

const courseManagePOST = async (req, res) => {
  const { courseId } = req.params;
  const back = `/manage/${courseId}`;
  if (!isId(courseId)) return notFound(req, res, "/admin/courses");

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const course = await Course.findById(courseId).lean();
    if (!course) return notFound(req, res, "/admin/courses");
    return res.status(400).render("courseManage", { course, user: req.user, errors: errors.array(), error: null });
  }

  const { chapterId, videoTitle, videoId, keyHex, durationSeconds, qualitiesJson } = req.body;
  if (!isId(chapterId)) return renderError(req, res, { status: 400, message: "معرّف غير صالح", back });

  const updated = await Course.findOneAndUpdate(
    { _id: courseId, "chapters._id": chapterId },
    {
      $push: {
        "chapters.$.videos": {
          title: videoTitle,
          videoId: videoId.toLowerCase(),
          keyHex: keyHex.toLowerCase(),
          durationSeconds: parseFloat(durationSeconds) || 0,
          qualities: parseQualities(qualitiesJson),
        },
      },
    },
    { new: true, runValidators: true, projection: "_id" },
  ).lean();
  if (!updated) return renderError(req, res, { status: 404, message: "الفصل أو الكورس غير موجود", back });

  logger.audit("admin.video_added", { requestId: req.id, courseId, outcome: "success" });
  return res.redirect(back);
};

const addChapterPOST = async (req, res) => {
  const { courseId } = req.params;
  if (!isId(courseId)) return notFound(req, res, "/admin/courses");
  const title = typeof req.body.chapTitle === "string" ? req.body.chapTitle.trim().slice(0, 256) : "";
  if (!title) return res.redirect(`/manage/${courseId}`);

  await Course.findByIdAndUpdate(courseId, { $push: { chapters: { chapTitle: title, videos: [] } } });
  logger.audit("admin.chapter_added", { requestId: req.id, courseId, outcome: "success" });
  return res.redirect(`/manage/${courseId}`);
};

const deleteVideoPOST = async (req, res) => {
  const { courseId, chapterId, videoId } = req.params;
  if (![courseId, chapterId, videoId].every(isId)) {
    return renderError(req, res, { status: 400, message: "معرّف غير صالح", back: `/manage/${courseId}` });
  }
  await Course.findOneAndUpdate({ _id: courseId, "chapters._id": chapterId }, { $pull: { "chapters.$.videos": { _id: videoId } } });
  ownership.invalidate();
  // The encrypted HLS objects intentionally stay in R2 (deletion is irreversible); prune them out of band.
  logger.audit("admin.video_deleted", { requestId: req.id, courseId, videoRef: videoId, outcome: "success" });
  return res.redirect(`/manage/${courseId}`);
};

module.exports = { courseShopGET, courseGET, coursePayment, courseManageGET, courseManagePOST, addChapterPOST, deleteVideoPOST };
