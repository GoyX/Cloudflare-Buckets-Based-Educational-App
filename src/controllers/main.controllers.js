const mongoose = require("mongoose");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const catalog = require("../utils/catalog.js");
const { renderError } = require("../utils/respond.js");

const homeGET = async (req, res) => {
  const latest = await catalog.latestCourse();
  return res.render("home", { latest, user: req.user });
};

// Public, user-independent page: it is precached by the service worker as the offline fallback.
const offlineGET = (req, res) => res.render("offline", { user: null });

const userProfileGET = async (req, res) => {
  const userDoc = await User.findOne({ email: req.user.data }, "userName email userId courses").lean();
  if (!userDoc) return renderError(req, res, { status: 404, message: "المستخدم غير موجود" });

  // The view only needs the first video of the first chapter, so slice instead of
  // loading every chapter/video/quality of every owned course.
  const courses = await Course.find(
    { _id: { $in: userDoc.courses } },
    { title: 1, thumbnail: 1, chapters: { $slice: 1 } },
  ).lean();

  return res.render("userProfile", { userM: userDoc, courses, user: req.user });
};

module.exports = { homeGET, userProfileGET, offlineGET };
