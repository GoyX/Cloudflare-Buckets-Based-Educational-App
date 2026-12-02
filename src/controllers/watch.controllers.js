const mongoose = require("mongoose");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const { renderError } = require("../utils/respond.js");

const watchGET = async (req, res) => {
  const { courseId, videoId } = req.params;
  if (!mongoose.isObjectIdOrHexString(courseId)) {
    return renderError(req, res, { status: 404, message: "الكورس غير موجود", back: "/courses" });
  }

  const userDoc = await User.findOne({ email: req.user.data }, "courses").lean();
  if (!userDoc) return renderError(req, res, { status: 404, message: "المستخدم غير موجود", back: "/courses" });
  if (!userDoc.courses.some((id) => id.toString() === courseId)) return res.redirect(`/course/${courseId}`);

  // keyHex is `select: false` in the schema, so the AES key never reaches the template.
  const course = await Course.findById(courseId).lean();
  if (!course) return renderError(req, res, { status: 404, message: "الكورس غير موجود", back: "/courses" });

  let currentVideo = null;
  let currentChapter = null;

  if (videoId) {
    if (!mongoose.isObjectIdOrHexString(videoId)) {
      return renderError(req, res, { status: 404, message: "الفيديو غير موجود", back: `/watch/${courseId}` });
    }
    for (const chapter of course.chapters) {
      const found = chapter.videos.find((v) => v._id.toString() === videoId);
      if (found) {
        currentVideo = found;
        currentChapter = chapter;
        break;
      }
    }
    if (!currentVideo) {
      return renderError(req, res, { status: 404, message: "الفيديو غير موجود في هذا الكورس", back: `/watch/${courseId}` });
    }
  } else if (course.chapters.length > 0 && course.chapters[0].videos.length > 0) {
    currentChapter = course.chapters[0];
    currentVideo = course.chapters[0].videos[0];
  }

  return res.render("watch", { course, currentVideo, currentChapter, user: req.user });
};

module.exports = { watchGET };
