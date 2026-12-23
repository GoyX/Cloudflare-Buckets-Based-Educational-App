const mongoose = require("mongoose");
const { validationResult } = require("express-validator");
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const documents = require("../utils/documentStore.js");
const notifications = require("../utils/notifications.js");
const analytics = require("../utils/analytics.js");

const validateObjectId = (id) => mongoose.isValidObjectId(id);

const courseShopGET = async (req, res) => {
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

    const courses = await Course.find(
      {},
      "title description price thumbnail lang hours lecturesNumber students",
    ).lean();
    return res.render("courseShop", {
      css: "courseShop.css",
      courses,
      user: req.user,
    });
  } catch (error) {
    console.error("courseShopGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الكورسات",
      back: "/",
      user: req.user,
    });
  }
};

const courseGET = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/courses",
        user: req.user,
      });
    }

    const { courseId } = req.params;
    if (!validateObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    // The public page shows the course outline (chapter and lesson titles and
    // durations) but never the stream keys. Use an INCLUSION projection:
    // `.select("-chapters")` made Mongoose also send `-chapters.videos.keyHex`
    // (keyHex is `select: false` in the schema), and MongoDB rejects the two
    // overlapping exclusions with "Path collision at chapters.videos.keyHex".
    // The course and the viewer's purchases are looked up at the same time.
    const [course, userDoc] = await Promise.all([
      Course.findById(
        courseId,
        "title description price learnPoint thumbnail students lang hours lecturesNumber " +
          "chapters._id chapters.chapTitle chapters.videos._id chapters.videos.title chapters.videos.durationSeconds " +
          "documentsLocked chapters.documentsLocked chapters.videos.documentsLocked",
      ).lean(),
      req.user
        ? User.findOne({ email: req.user.data }, "courses").lean()
        : Promise.resolve(null),
    ]);
    if (!course) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    analytics.courseViewed(req.user, course._id);

    const userOwns = userDoc
      ? userDoc.courses.some((id) => id.toString() === courseId)
      : false;

    // Files are listed for enrolled students only, and never break the page.
    const files = userOwns
      ? await documents.listForStudent(course).catch((error) => {
          console.error("courseGET files error:", error);
          return null;
        })
      : null;

    return res.render("course", {
      css: "course.css",
      files,
      course,
      user: req.user,
      userOwns,
    });
  } catch (error) {
    console.error("courseGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الكورس",
      back: "/courses",
      user: req.user,
    });
  }
};

const coursePayment = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: "/courses",
        user: req.user,
      });
    }

    const { courseId } = req.params;
    if (!validateObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    const [course, userDoc] = await Promise.all([
      Course.findById(courseId, "title price thumbnail").lean(),
      req.user
        ? User.findOne({ email: req.user.data }, "courses userId").lean()
        : Promise.resolve(null),
    ]);
    if (!course) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    const alreadyOwns = userDoc
      ? userDoc.courses.some((id) => id.toString() === courseId)
      : false;
    if (alreadyOwns) {
      return res.redirect(`/watch/${courseId}`);
    }

    return res.render("payment", {
      css: "payment.css",
      course,
      user: req.user,
      // The number admins search by (same one shown on the profile page).
      // The payment page used to show the e-mail address instead.
      studentId: userDoc ? userDoc.userId : null,
    });
  } catch (error) {
    console.error("coursePayment error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل صفحة الدفع",
      back: "/courses",
      user: req.user,
    });
  }
};

const courseManageGET = async (req, res) => {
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
    if (!validateObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/admin/courses",
        user: req.user,
      });
    }

    const course = await Course.findById(courseId);
    if (!course) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/admin/courses",
        user: req.user,
      });
    }

    return res.render("courseManage", {
      css: "courseManage.css",
      course,
      user: req.user,
    });
  } catch (error) {
    console.error("courseManageGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل إدارة الكورس",
      back: "/admin/courses",
      user: req.user,
    });
  }
};

const courseManagePOST = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const course = await Course.findById(req.params.courseId);
    return res.render("courseManage", {
      css: "courseManage.css",
      course,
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
        back: `/manage/${req.params.courseId}`,
        user: req.user,
      });
    }

    const { courseId } = req.params;
    const {
      chapterId,
      videoTitle,
      videoId,
      keyHex,
      durationSeconds,
      qualitiesJson,
    } = req.body;

    if (!validateObjectId(courseId) || !validateObjectId(chapterId)) {
      return res.render("error", {
        css: "error.css",
        error: "معرّف غير صالح",
        back: `/manage/${courseId}`,
        user: req.user,
      });
    }

    let qualities;
    try {
      qualities = JSON.parse(qualitiesJson);
    } catch {
      return res.render("error", {
        css: "error.css",
        error: "بيانات جودة الفيديو غير صالحة",
        back: `/manage/${courseId}`,
        user: req.user,
      });
    }

    const newVideoId = new mongoose.Types.ObjectId();
    const updated = await Course.findOneAndUpdate(
      { _id: courseId, "chapters._id": chapterId },
      {
        $push: {
          "chapters.$.videos": {
            _id: newVideoId,
            title: videoTitle,
            videoId,
            keyHex: keyHex.toLowerCase(),
            durationSeconds: parseFloat(durationSeconds) || 0,
            qualities,
          },
        },
      },
      { new: true, runValidators: true },
    );

    if (!updated) {
      return res.render("error", {
        css: "error.css",
        error: "الفصل أو الكورس غير موجود",
        back: `/manage/${courseId}`,
        user: req.user,
      });
    }

    notifications.lectureAdded({ courseId, videoId: String(newVideoId), title: String(videoTitle), actorEmail: req.user.data });
    analytics.adminDid(req.user.data, "lecture_added", { target: videoTitle, courseId });
    res.locals.created = { courseId, chapterId, videoId: String(newVideoId) };
    return res.redirect(`/manage/${courseId}`);
  } catch (error) {
    console.error("courseManagePOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل إضافة الفيديو",
      back: `/manage/${req.params.courseId}`,
      user: req.user,
    });
  }
};

const addChapterPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: `/manage/${req.params.courseId}`,
        user: req.user,
      });
    }

    const { courseId } = req.params;
    const { chapTitle } = req.body;

    if (!validateObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/admin/courses",
        user: req.user,
      });
    }

    if (!chapTitle || !chapTitle.trim()) {
      return res.redirect(`/manage/${courseId}`);
    }

    const chapterId = new mongoose.Types.ObjectId();
    await Course.findByIdAndUpdate(courseId, {
      $push: { chapters: { _id: chapterId, chapTitle: chapTitle.trim(), videos: [] } },
    });
    analytics.adminDid(req.user.data, "chapter_added", { target: chapTitle.trim(), courseId });
    res.locals.created = { courseId, chapterId: String(chapterId) };

    return res.redirect(`/manage/${courseId}`);
  } catch (error) {
    console.error("addChapterPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل إضافة الفصل",
      back: `/manage/${req.params.courseId}`,
      user: req.user,
    });
  }
};

const deleteVideoPOST = async (req, res) => {
  try {
    const connect = await connectDB();
    if (!connect) {
      return res.render("error", {
        css: "error.css",
        error: "فشل الاتصال بالخدمة",
        back: `/manage/${req.params.courseId}`,
        user: req.user,
      });
    }

    const { courseId, chapterId, videoId } = req.params;

    if (
      !validateObjectId(courseId) ||
      !validateObjectId(chapterId) ||
      !validateObjectId(videoId)
    ) {
      return res.render("error", {
        css: "error.css",
        error: "معرّف غير صالح",
        back: `/manage/${courseId}`,
        user: req.user,
      });
    }

    const updated = await Course.findOneAndUpdate(
      { _id: courseId, "chapters._id": chapterId },
      { $pull: { "chapters.$.videos": { _id: videoId } } },
    );
    // `updated` is the course as it was, so the removed lecture's title is still in it.
    const removed = updated && updated.chapters.flatMap((c) => c.videos).find((v) => String(v._id) === videoId);
    if (removed) {
      analytics.adminDid(req.user.data, "lecture_deleted", { target: removed.title, courseId });
      analytics.purgeLecture(removed._id);
    }
    if (updated) {
      // chapterId is part of the filter: a mismatched pair must not remove another lecture's files.
      await documents
        .purge({ courseId, chapterId, videoId })
        .catch((err) => console.error("lecture documents purge failed:", err.message));
    }

    return res.redirect(`/manage/${courseId}`);
  } catch (error) {
    console.error("deleteVideoPOST error:", error);
    return res.render("error", {
      css: "error.css",
      error: "فشل حذف الفيديو",
      back: `/manage/${req.params.courseId}`,
      user: req.user,
    });
  }
};

module.exports = {
  courseShopGET,
  courseGET,
  coursePayment,
  courseManageGET,
  courseManagePOST,
  addChapterPOST,
  deleteVideoPOST,
};
