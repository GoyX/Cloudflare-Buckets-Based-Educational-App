const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { validationResult } = require("express-validator");
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const sessionManager = require("../utils/sessionManager.js");
const appStatus = require("../utils/appStatus.js");
const SupportTicket = require("../models/supportTicket.js");
const logger = require("../utils/logger.js");
const { deleteThumbnail } = require("../utils/storageEngine.js");
const notifications = require("../utils/notifications.js");
const analytics = require("../utils/analytics.js");
const documents = require("../utils/documentStore.js");
const { renderError } = require("../utils/respond.js");
const roles = require("../utils/roles.js");
const actor = (req) => (req.user && req.user.data) || "unknown";

/** Admins may look at other admins, but only change students and themselves. */
const refuseManage = (req, res, target) => {
  logger.audit("authz.denied", { requestId: req.id, path: req.path, outcome: "denied", reason: "protected_account" });
  return renderError(req, res, { status: 403, message: "لا يمكنك تعديل حساب مشرف", back: `/admin/manage/${target.userId}` });
};

// One place renders the dashboard so every state (search result, errors,
// status notice) also carries the current app status.
const renderDashboard = async (req, res, extra = {}) => {
  const [courses, status, openTickets] = await Promise.all([
    Course.find({}, "title students"),
    appStatus.getRaw(),
    SupportTicket.countDocuments({ status: "open" }).catch(() => 0),
  ]);
  return res.render("dashboard", {
    css: "dashboard.css",
    courses,
    user: req.user,
    foundUser: null,
    error: null,
    appStatus: status,
    openTickets,
    statusNote: null,
    statusError: null,
    statusDraft: null,
    ...extra,
  });
};

const dashboardGET = async (req, res) => {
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

    const notes = {
      published: "تم نشر الحالة على الصفحة الرئيسية",
      cleared: "تم إخفاء الحالة من الصفحة الرئيسية",
    };
    return await renderDashboard(req, res, {
      statusNote: notes[req.query.status] || null,
      pageNote: req.query.done === "erased" ? "تم حذف حساب الطالب وبياناته نهائياً" : null,
    });
  } catch (error) {
    console.error("dashboardGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل لوحة التحكم",
      back: "/",
      user: req.user,
    });
  }
};

const dashboardPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const { userId } = req.body;
    if (!userId || isNaN(Number(userId))) {
      return await renderDashboard(req, res, { error: "رقم المستخدم غير صالح" });
    }

    const foundUser = await User.findOne(
      { userId: Number(userId) },
      "userName email userId admin verified courses",
    );

    return await renderDashboard(req, res, {
      foundUser: foundUser || null,
      error: foundUser ? null : "لا يوجد مستخدم بهذا الرقم",
    });
  } catch (error) {
    console.error("dashboardPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل البحث",
      back: "/dashboard",
      user: req.user,
    });
  }
};

// Publish, update or hide the notice shown on the home page.
const appStatusPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const { action } = req.body;
    const level = String(req.body.level || "");
    const message = String(req.body.message || "").trim();

    if (action === "clear") {
      await appStatus.save({ active: false });
      analytics.adminDid(req.user.data, "status_cleared");
      return res.redirect("/dashboard?status=cleared#app-status");
    }

    const problems = [];
    if (!appStatus.LEVELS.includes(level)) problems.push("اختر نوع الحالة");
    if (!message) problems.push("اكتب نص الحالة");
    if (message.length > appStatus.MAX_MESSAGE) {
      problems.push(`نص الحالة يجب ألا يتجاوز ${appStatus.MAX_MESSAGE} حرفاً`);
    }
    if (problems.length > 0) {
      return await renderDashboard(req, res, {
        statusError: problems,
        statusDraft: { level, message },
      });
    }

    const before = await appStatus.getRaw();
    const saved = await appStatus.save({ active: true, level, message });
    if (!before.active || before.message !== saved.message || before.level !== saved.level) {
      notifications.statusPublished({ message: saved.message, actorEmail: req.user.data });
      analytics.adminDid(req.user.data, "status_published", { target: saved.message });
    }
    return res.redirect("/dashboard?status=published#app-status");
  } catch (error) {
    console.error("appStatusPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر حفظ حالة التطبيق",
      back: "/dashboard",
      user: req.user,
    });
  }
};

const addCourseGET = (req, res) => {
  return res.render("addCourse", {
    css: "addCourse.css",
    user: req.user,
    errors: null,
    error: null,
  });
};

const addCoursePOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.render("addCourse", {
      css: "addCourse.css",
      user: req.user,
      errors: errors.array(),
      error: null,
    });
  }

  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/admin/add-course",
        user: req.user,
      });
    }

    const { title, description, price, lang, hours, learnPoint } = req.body;

    let chapterTitle = req.body.chapterTitle || [];
    let videoTitle = req.body.videoTitle || [];
    let videoIdList = req.body.videoId || [];
    let keyHexList = req.body.keyHex || [];
    let durationList = req.body.durationSeconds || [];
    let qualitiesJsonList = req.body.qualitiesJson || [];
    let videoChapter = req.body.videoChapter || [];

    if (!Array.isArray(chapterTitle)) chapterTitle = [chapterTitle];
    if (!Array.isArray(videoTitle)) videoTitle = [videoTitle];
    if (!Array.isArray(videoIdList)) videoIdList = [videoIdList];
    if (!Array.isArray(keyHexList)) keyHexList = [keyHexList];
    if (!Array.isArray(durationList)) durationList = [durationList];
    if (!Array.isArray(qualitiesJsonList))
      qualitiesJsonList = [qualitiesJsonList];
    if (!Array.isArray(videoChapter)) videoChapter = [videoChapter];

    if (chapterTitle.length === 0) {
      return res.render("addCourse", {
        css: "addCourse.css",
        user: req.user,
        errors: null,
        error: "يجب إضافة فصل واحد على الأقل",
      });
    }

    if (
      videoTitle.length !== videoIdList.length ||
      videoTitle.length !== keyHexList.length ||
      videoTitle.length !== durationList.length ||
      videoTitle.length !== qualitiesJsonList.length
    ) {
      return res.render("addCourse", {
        css: "addCourse.css",
        user: req.user,
        errors: null,
        error:
          "بيانات الفيديوهات غير مكتملة — تأكد من اكتمال رفع جميع الفيديوهات قبل الحفظ",
      });
    }

    const chapters = chapterTitle.map((title, i) => ({
      _id: new mongoose.Types.ObjectId(),
      chapTitle: title,
      videos: [],
    }));

    for (let i = 0; i < videoTitle.length; i++) {
      const chIdx = parseInt(videoChapter[i], 10);
      if (isNaN(chIdx) || chIdx < 0 || chIdx >= chapters.length) {
        continue;
      }

      let qualities;
      try {
        qualities = JSON.parse(qualitiesJsonList[i]);
      } catch {
        return res.render("addCourse", {
          css: "addCourse.css",
          user: req.user,
          errors: null,
          error: `بيانات الجودة غير صالحة للفيديو: ${videoTitle[i]}`,
        });
      }

      chapters[chIdx].videos.push({
        _id: new mongoose.Types.ObjectId(),
        title: videoTitle[i],
        videoId: videoIdList[i],
        keyHex: (keyHexList[i] || "").toLowerCase(),
        durationSeconds: parseFloat(durationList[i]) || 0,
        qualities,
      });
    }

    let learnPoints = learnPoint || [];
    if (!Array.isArray(learnPoints)) learnPoints = [learnPoints];

    const newCourse = ({
      _id: new mongoose.Types.ObjectId(),
      title,
      description,
      price: parseFloat(price),
      lang,
      hours: parseFloat(hours),
      learnPoint: learnPoints,
      lecturesNumber: videoTitle.length,
      chapters,
    });

    await Course.create(newCourse);
    analytics.adminDid(req.user.data, "course_created", { target: title, courseId: newCourse._id });
    logger.audit("admin.course_created", { requestId: req.id, admin: actor(req), videos: videoTitle.length, outcome: "success" });
    res.locals.created = {
      courseId: String(newCourse._id),
      chapters: chapters.map((c) => ({ id: String(c._id), videos: c.videos.map((v) => String(v._id)) })),
    };
    return res.redirect("/admin/courses");
  } catch (error) {
    console.error("addCoursePOST error:", error);
    return res.render("addCourse", {
      css: "addCourse.css",
      user: req.user,
      errors: null,
      error: error && error.expose ? error.message : "فشل إضافة الكورس، أعد المحاولة",
    });
  }
};

const manageCoursesGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const courses = await Course.find({}, "title thumbnail students price");
    return res.render("manageCourses", {
      css: "manageCourses.css",
      courses,
      user: req.user,
    });
  } catch (error) {
    console.error("manageCoursesGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الكورسات",
      back: "/dashboard",
      user: req.user,
    });
  }
};

const deleteCoursePOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/admin/courses",
        user: req.user,
      });
    }

    const { courseId } = req.params;
    if (!mongoose.isValidObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/admin/courses",
        user: req.user,
      });
    }

    const deleted = await Course.findByIdAndDelete(courseId, { projection: "thumbnail title" }).lean();
    await User.updateMany(
      { courses: courseId },
      { $pull: { courses: new mongoose.Types.ObjectId(courseId) } },
    );
    if (deleted) {
      await deleteThumbnail(deleted.thumbnail);
      // A failure here must not fail the deletion: the hourly cleanup finds orphaned documents.
      await documents.purge({ courseId }).catch((err) => logger.warn("documents.purge_failed", { courseId, err }));
      notifications.courseDeleted(courseId);
      analytics.adminDid(req.user.data, "course_deleted", { target: deleted.title });
      analytics.purgeCourse(courseId);
    }
    logger.audit("admin.course_deleted", { requestId: req.id, admin: actor(req), courseId, outcome: deleted ? "success" : "not_found" });

    return res.redirect("/admin/courses");
  } catch (error) {
    console.error("deleteCoursePOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل حذف الكورس",
      back: "/admin/courses",
      user: req.user,
    });
  }
};

const userManageGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const { userId } = req.params;

    const targetUser = await User.findOne({ userId: Number(userId) });
    if (!targetUser) {
      return res.render("error", {
        css: "error.css",
        error: "المستخدم غير موجود",
        back: "/dashboard",
        user: req.user,
      });
    }

    const allCourses = await Course.find({}, "title thumbnail");

    const ownedCourseIds = new Set(
      targetUser.courses.map((id) => id.toString()),
    );

    const activeSessions = await sessionManager.getActiveSessions(targetUser._id);

    return res.render("userManage", {
      css: "userManage.css",
      userM: targetUser,
      targetIsSuper: roles.isSuper(targetUser),
      canEndAccount: !!req.user.superAdmin && roles.isStudent(targetUser),
      canManage: roles.mayManage(req.user, targetUser),
      courses: allCourses,
      ownedCourseIds,
      activeSessions,
      user: req.user,
      error: null,
      note: { deactivated: "تم إيقاف الحساب وإنهاء جلساته", reactivated: "تمت إعادة تفعيل الحساب" }[req.query.done] || null,
    });
  } catch (error) {
    console.error("userManageGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل بيانات المستخدم",
      back: "/dashboard",
      user: req.user,
      userOwns: null,
    });
  }
};

const userManagePOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
        userOwns: null,
      });
    }

    const { userId } = req.params;
    const { courseId, action } = req.body;

    if (!mongoose.isValidObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: `/admin/manage/${userId}`,
        user: req.user,
      });
    }

    const targetUser = await User.findOne({ userId: Number(userId) });
    if (!targetUser) {
      return res.render("error", {
        css: "error.css",
        error: "المستخدم غير موجود",
        back: "/dashboard",
        user: req.user,
      });
    }

    if (!roles.mayManage(req.user, targetUser)) return refuseManage(req, res, targetUser);

    const courseObjectId = new mongoose.Types.ObjectId(courseId);

    if (action === "add") {
      if (!(await Course.exists({ _id: courseObjectId }))) {
        return res.status(404).render("error", { error: "الكورس غير موجود", back: `/admin/manage/${userId}`, user: req.user });
      }
      // count a student only when enrolment really changed
      const r = await User.updateOne({ _id: targetUser._id, courses: { $ne: courseObjectId } }, { $addToSet: { courses: courseObjectId } });
      if (r.modifiedCount === 1) {
        await Course.updateOne({ _id: courseObjectId }, { $inc: { students: 1 } });
        analytics.adminDid(req.user.data, "enrolled", { targetId: targetUser._id, target: targetUser.userName, courseId: courseObjectId });
      }
    } else if (action === "remove") {
      const r = await User.updateOne({ _id: targetUser._id, courses: courseObjectId }, { $pull: { courses: courseObjectId } });
      if (r.modifiedCount === 1) {
        await Course.updateOne({ _id: courseObjectId, students: { $gt: 0 } }, { $inc: { students: -1 } });
        analytics.adminDid(req.user.data, "unenrolled", { targetId: targetUser._id, target: targetUser.userName, courseId: courseObjectId });
      }
    }
    logger.audit("admin.enrolment_changed", { requestId: req.id, admin: actor(req), action, targetRef: String(targetUser._id), courseId, outcome: "success" });

    return res.redirect(`/admin/manage/${userId}`);
  } catch (error) {
    console.error("userManagePOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل تحديث بيانات المستخدم",
      back: `/admin/manage/${req.params.userId}`,
      user: req.user,
      userOwns: null,
    });
  }
};

const toggleSessionExemptPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const { userId } = req.params;
    const targetUser = await User.findOne({ userId: Number(userId) });
    if (!targetUser) {
      return res.render("error", {
        css: "error.css",
        error: "المستخدم غير موجود",
        back: "/dashboard",
        user: req.user,
      });
    }

    if (!roles.mayManage(req.user, targetUser)) return refuseManage(req, res, targetUser);

    await User.updateOne({ _id: targetUser._id }, { $set: { sessionLimitExempt: !targetUser.sessionLimitExempt } });
    analytics.adminDid(req.user.data, targetUser.sessionLimitExempt ? "device_limit_on" : "device_limit_off", { targetId: targetUser._id, target: targetUser.userName });
    logger.audit("admin.session_exempt_toggled", { requestId: req.id, admin: actor(req), targetRef: String(targetUser._id), outcome: "success" });

    return res.redirect(`/admin/manage/${userId}`);
  } catch (error) {
    console.error("toggleSessionExemptPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل تحديث إعدادات الجلسة",
      back: `/admin/manage/${req.params.userId}`,
      user: req.user,
    });
  }
};

const revokeSessionPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/dashboard",
        user: req.user,
      });
    }

    const { userId, sessionId } = req.params;
    const target = await User.findOne({ userId: Number(userId) }, `_id userId userName ${roles.ROLE_FIELDS}`).lean();
    if (target && !roles.mayManage(req.user, target)) return refuseManage(req, res, target);
    const owned = target ? await sessionManager.getActiveSessions(target._id) : [];
    if (!owned.some((s) => s.sessionId === sessionId)) {
      return res.status(404).render("error", { error: "الجلسة غير موجودة", back: `/admin/manage/${userId}`, user: req.user });
    }
    await sessionManager.revokeSession(sessionId);
    analytics.adminDid(req.user.data, "session_ended", { targetId: target._id, target: target.userName });
    logger.audit("admin.session_revoked", { requestId: req.id, admin: actor(req), targetRef: String(target._id), outcome: "success" });

    return res.redirect(`/admin/manage/${userId}`);
  } catch (error) {
    console.error("revokeSessionPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل إنهاء الجلسة",
      back: `/admin/manage/${req.params.userId}`,
      user: req.user,
    });
  }
};

module.exports = {
  dashboardGET,
  dashboardPOST,
  appStatusPOST,
  addCourseGET,
  addCoursePOST,
  manageCoursesGET,
  deleteCoursePOST,
  userManageGET,
  userManagePOST,
  toggleSessionExemptPOST,
  revokeSessionPOST,
};
