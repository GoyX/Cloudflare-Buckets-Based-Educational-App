/** Admin JSON API for course documents. Authentication, admin check and CSRF run before these. */
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const documents = require("../utils/documentStore.js");
const logger = require("../utils/logger.js");
const analytics = require("../utils/analytics.js");
const { isTransientError } = require("../utils/videoDelivery.js");
const { HttpError } = require("../utils/httpError.js");

const actor = (req) => (req.user && req.user.data) || "unknown";
const audit = (req, event, fields) => logger.audit(event, { requestId: req.id, admin: actor(req), outcome: "success", ...fields });

/** JSON errors with the real message (the global handler hides it for API paths). */
const api = (fn) => async (req, res) => {
  try {
    if (!(await connectDB())) throw new HttpError(503, "فشل الاتصال بالخدمة");
    res.set("Cache-Control", "no-store");
    await fn(req, res);
  } catch (error) {
    if (error.expose) return res.status(error.status).json({ error: error.message, code: error.code, waivable: error.waivable });
    console.error("documents admin:", error);
    const transient = isTransientError(error);
    return res.status(transient ? 503 : 500).json({ error: transient ? "التخزين غير متاح مؤقتاً، أعد المحاولة" : "حدث خطأ داخلي" });
  }
};

const body = (req) => (req.body && typeof req.body === "object" ? req.body : {});

const listGET = api(async (req, res) => {
  const { courseId } = req.params;
  if (!/^[0-9a-f]{24}$/i.test(courseId)) throw new HttpError(404, "الكورس غير موجود");
  const course = await Course.findById(
    courseId,
    "documentsLocked chapters._id chapters.documentsLocked chapters.videos._id chapters.videos.documentsLocked",
  ).lean();
  if (!course) throw new HttpError(404, "الكورس غير موجود");

  const locks = { course: !!course.documentsLocked, chapters: {}, lectures: {} };
  for (const chapter of course.chapters || []) {
    locks.chapters[String(chapter._id)] = !!chapter.documentsLocked;
    for (const video of chapter.videos || []) locks.lectures[String(video._id)] = !!video.documentsLocked;
  }
  const { disabledReason, ...rules } = documents.limits();
  res.json({
    documents: await documents.listForAdmin(courseId),
    locks,
    limits: rules,
    uploadsDisabledReason: disabledReason,
  });
});

const uploadsPOST = api(async (req, res) => {
  const user = await User.findOne({ email: req.user.data }, "_id").lean();
  const result = await documents.reserveUpload(body(req), user && user._id);
  audit(req, "admin.document_upload_started", {
    documentId: result.document.id,
    courseId: body(req).courseId,
    replaces: body(req).replaceId || undefined,
  });
  res.status(201).json(result);
});

const completePOST = api(async (req, res) => {
  const document = await documents.completeUpload(req.params.documentId, actor(req), {
    // The admin vouches for a file a content check flagged.
    trusted: body(req).trusted === true,
    onWaived: (reason) => audit(req, "admin.document_check_overruled", { documentId: req.params.documentId, reason }),
  });
  audit(req, "admin.document_published", { documentId: document.id });
  analytics.adminDid(req.user.data, "file_published", { target: document.title, courseId: document.courseId });
  res.json({ document });
});

const updatePOST = api(async (req, res) => {
  const doc = await documents.updateDocument(req.params.documentId, body(req), actor(req));
  const changed = ["title", "description", "locked", "published"].filter((k) => body(req)[k] !== undefined);
  audit(req, "admin.document_updated", { documentId: String(doc._id), changed, locked: doc.locked, published: doc.published });
  analytics.adminDid(req.user.data, "file_updated", { target: doc.title, courseId: doc.courseId });
  res.json({ document: documents.adminView(doc) });
});

const deletePOST = api(async (req, res) => {
  const doc = await documents.remove(req.params.documentId);
  audit(req, "admin.document_deleted", { documentId: String(doc._id), courseId: String(doc.courseId) });
  analytics.adminDid(req.user.data, "file_deleted", { target: doc.title, courseId: doc.courseId });
  res.json({ ok: true });
});

const reorderPOST = api(async (req, res) => {
  await documents.reorder(body(req));
  audit(req, "admin.document_reordered", { courseId: body(req).courseId });
  res.json({ ok: true });
});

const locksPOST = api(async (req, res) => {
  await documents.setLock(body(req), actor(req));
  const { courseId, chapterId, videoId, locked } = body(req);
  audit(req, "admin.document_lock_changed", { courseId, chapterId, videoId, locked });
  analytics.adminDid(req.user.data, locked ? "files_locked" : "files_unlocked", { courseId });
  res.json({ ok: true });
});

module.exports = { listGET, uploadsPOST, completePOST, updatePOST, deletePOST, reorderPOST, locksPOST };
