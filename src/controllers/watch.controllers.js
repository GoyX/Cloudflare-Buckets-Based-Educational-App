const mongoose = require("mongoose");
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const documents = require("../utils/documentStore.js");

const watchGET = async (req, res) => {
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

    if (!mongoose.isValidObjectId(courseId)) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    // Ownership check and course load are independent: run them together.
    // Only the fields the player page renders are loaded (no quality lists,
    // and the stream keys are never selected).
    const [userDoc, course] = await Promise.all([
      User.findOne({ email: req.user.data }, "courses").lean(),
      Course.findById(
        courseId,
        "title documentsLocked chapters._id chapters.chapTitle chapters.documentsLocked " +
          "chapters.videos._id chapters.videos.title chapters.videos.videoId chapters.videos.durationSeconds chapters.videos.documentsLocked",
      ).lean(),
    ]);

    if (!userDoc) {
      return res.render("error", {
        css: "error.css",
        error: "المستخدم غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    const ownsThisCourse = userDoc.courses.some(
      (id) => id.toString() === courseId,
    );
    if (!ownsThisCourse) {
      return res.redirect(`/course/${courseId}`);
    }

    if (!course) {
      return res.render("error", {
        css: "error.css",
        error: "الكورس غير موجود",
        back: "/courses",
        user: req.user,
      });
    }

    let currentVideo = null;
    let currentChapter = null;

    const { videoId } = req.params;

    if (videoId) {
      if (!mongoose.isValidObjectId(videoId)) {
        return res.render("error", {
          css: "error.css",
          error: "الفيديو غير موجود",
          back: `/watch/${courseId}`,
          user: req.user,
        });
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
        return res.render("error", {
          css: "error.css",
          error: "الفيديو غير موجود في هذا الكورس",
          back: `/watch/${courseId}`,
          user: req.user,
        });
      }
    } else {
      if (course.chapters.length > 0 && course.chapters[0].videos.length > 0) {
        currentChapter = course.chapters[0];
        currentVideo = course.chapters[0].videos[0];
      }
    }

    // Previous / next lesson, in course order across chapters.
    const lessons = [];
    for (const chapter of course.chapters) {
      for (const video of chapter.videos) lessons.push(video);
    }
    const currentIndex = currentVideo
      ? lessons.findIndex((v) => v._id.toString() === currentVideo._id.toString())
      : -1;
    const prevVideo = currentIndex > 0 ? lessons[currentIndex - 1] : null;
    const nextVideo =
      currentIndex >= 0 && currentIndex < lessons.length - 1
        ? lessons[currentIndex + 1]
        : null;

    // The files list must never take the player down with it.
    const files = await documents.listForStudent(course).catch((error) => {
      console.error("watchGET files error:", error);
      return null;
    });

    return res.render("watch", {
      css: "watch.css",
      files,
      course,
      currentVideo,
      currentChapter,
      prevVideo,
      nextVideo,
      lessonCount: lessons.length,
      user: req.user,
    });
  } catch (error) {
    console.error("watchGET error:", error);
    return res.render("error", {
      css: "error.css",
      error: "تعذّر تحميل الفيديو",
      back: "/courses",
      user: req.user,
    });
  }
};

module.exports = { watchGET };
