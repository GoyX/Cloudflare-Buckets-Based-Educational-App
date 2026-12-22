const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const appStatus = require("../utils/appStatus.js");
const User = require("../models/user.js");

const homeGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/",
        user: req.user,
      });
    }

    // The home page only features the newest course, so fetch just that one
    // (it used to load the whole catalogue) and skip the visitor counter,
    // which the page never displayed.
    const [courses, status] = await Promise.all([
      Course.find({}, "_id title description price thumbnail lang hours students")
        .sort({ _id: -1 })
        .limit(1)
        .lean(),
      appStatus.getPublic(),
    ]);

    return res.render("home", {
      css: "home.css",
      courses,
      appStatus: status,
      user: req.user,
    });
  } catch (error) {
    console.error("homeGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الصفحة الرئيسية",
      back: "/",
      user: req.user,
    });
  }
};

const offlineGET = async (req, res) => {
  try {
    return res.render("offline", {
      css: "home.css",
      user: req.user || null,
    });
  } catch (error) {
    console.error("offlineGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الصفحة ",
      back: "/",
      user: req.user,
    });
  }
};

const userProfileGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/",
        user: req.user,
      });
    }

    const userDoc = await User.findOne({ email: req.user.data }).lean();
    if (!userDoc) {
      return res.render("error", {
        css: "error.css",
        error: "المستخدم غير موجود",
        back: "/",
        user: req.user,
      });
    }

    const tab = req.query.tab === "settings" ? "settings" : "account";
    const ownedCourses =
      tab === "account" ? await Course.find({ _id: { $in: userDoc.courses } }, "title thumbnail chapters.videos._id").lean() : [];
    const validCourses = ownedCourses.filter(Boolean);

    return res.render("userProfile", {
      css: "userProfile.css",
      userM: userDoc,
      courses: validCourses,
      tab,
      user: req.user,
    });
  } catch (error) {
    console.error("userProfileGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الملف الشخصي",
      back: "/",
      user: req.user,
    });
  }
};

module.exports = { homeGET, userProfileGET, offlineGET };
