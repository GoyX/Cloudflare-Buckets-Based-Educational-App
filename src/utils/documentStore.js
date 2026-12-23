/**
 * Lifecycle of course documents across the database and R2. The two cannot share
 * a transaction, so every step is ordered to leave something the cleanup job can
 * finish: a record is written before its object, and marked "deleting" before the
 * object is removed.
 */
const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { Transform } = require("stream");
const { pipeline } = require("stream/promises");

const Course = require("../models/course.js");
const CourseDocument = require("../models/courseDocument.js");
const r2 = require("./videoDelivery.js");
const scanner = require("./documentScanner.js");
const settings = require("./settings.js");
const logger = require("./logger.js");
const notifications = require("./notifications.js");
const { inspectFile } = require("./documentInspector.js");
const { HttpError } = require("./httpError.js");
const { getConfig } = require("../config");
const { evaluate, findTarget, COURSE_POLICY_FIELDS, REASON_TEXT } = require("./documentPolicy.js");
const types = require("./documentTypes.js");

const STAGING_PREFIX = "documents/staging/";
const FILES_PREFIX = "documents/files/";
const { MAX_PER_LECTURE } = types;
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

const config = () => getConfig().documents;
const newKey = (prefix) => `${prefix}${crypto.randomBytes(24).toString("hex")}`;
const isId = (value) => typeof value === "string" && OBJECT_ID_RE.test(value);

/** A failure that retrying cannot fix: the upload is thrown away. */
const permanent = (status, message) => Object.assign(new HttpError(status, message), { permanent: true });
const notFound = () => new HttpError(404, "الملف أو الوجهة غير موجودة");

const requireId = (value) => {
  if (!isId(value)) throw new HttpError(400, "معرّف غير صالح");
  return value;
};
const optionalId = (value) => (value === undefined || value === null || value === "" ? null : requireId(value));

const loadCourse = async (courseId) => Course.findById(courseId, COURSE_POLICY_FIELDS).lean();

/** Why uploads are currently refused, or null. */
const uploadsDisabledReason = () => {
  if (!config().bucketIsPrivate) {
    return "رفع الملفات معطّل: حاوية التخزين متاحة للعامة. اضبط R2_DOCUMENTS_BUCKET على حاوية خاصة.";
  }
  if (config().scanRequired && !scanner.isConfigured()) {
    return "رفع الملفات معطّل: فحص البرمجيات الخبيثة مطلوب لكنه غير مهيّأ.";
  }
  return null;
};

/** Upload rules as the admin pages need them. */
const maxBytes = () => settings.current().maxUploadMb * 1024 * 1024;

const limits = () => {
  const extensions = types.enabledExtensions();
  const zip = !settings.current().disabledFileTypes.includes("zip");
  return {
    extensions,
    // A ZIP is never uploaded: the page unpacks it and uploads the files inside.
    zip,
    accept: [...extensions, ...(zip ? ["zip"] : [])].map((ext) => `.${ext}`).join(","),
    maxBytes: maxBytes(),
    maxLabel: types.formatBytes(maxBytes()),
    maxPerLecture: types.MAX_PER_LECTURE,
    disabledReason: uploadsDisabledReason(),
  };
};

// ---------------------------------------------------------------- views (never include keys)
const kindOf = (ext) => (types.TYPES[ext] ? types.TYPES[ext].kind : "file");

// The 10-per-lecture limit rests on a unique index. Mongoose's automatic build runs
// once and is not retried, so make sure of it here and try again if it failed.
let indexes = null;
const ensureIndexes = () => {
  indexes =
    indexes ||
    CourseDocument.createIndexes().catch((error) => {
      indexes = null;
      throw error;
    });
  return indexes;
};

const adminView = (doc) => ({
  id: String(doc._id),
  chapterId: doc.chapterId ? String(doc.chapterId) : null,
  videoId: doc.videoId ? String(doc.videoId) : null,
  title: doc.title,
  description: doc.description || "",
  originalName: doc.originalName || "",
  ext: doc.ext,
  kind: kindOf(doc.ext),
  size: doc.size,
  sizeLabel: types.formatBytes(doc.size),
  published: doc.published !== false,
  locked: !!doc.locked,
  status: doc.status,
  revision: doc.revision || 0,
  scan: doc.scan || null,
});

const sorted = (query) => query.sort({ sortOrder: 1, createdAt: 1 });

/** Every document of a course for the management screen (including unfinished uploads). */
const listForAdmin = async (courseId) => {
  const docs = await sorted(CourseDocument.find({ courseId, status: { $ne: "deleting" }, replaces: null })).lean();
  return docs.map(adminView);
};

/**
 * What an ENROLLED student may see, grouped for rendering. Locked documents keep
 * their name and size but carry no id, so there is nothing to request.
 */
const listForStudent = async (course) => {
  const docs = await sorted(CourseDocument.find({ courseId: course._id, status: "ready", published: true })).lean();
  const groups = { course: [], chapters: {}, lectures: {}, total: 0 };
  for (const doc of docs) {
    const access = evaluate({ doc, course, isEnrolled: true });
    if (!access.visible) continue;
    const item = {
      title: doc.title,
      description: doc.description || "",
      ext: doc.ext,
      kind: kindOf(doc.ext),
      size: doc.size,
      sizeLabel: types.formatBytes(doc.size),
      locked: !access.downloadable,
      reasonText: access.reason ? REASON_TEXT[access.reason] : "",
    };
    if (access.downloadable) item.id = String(doc._id);
    if (doc.videoId) (groups.lectures[String(doc.videoId)] ||= []).push(item);
    else if (doc.chapterId) (groups.chapters[String(doc.chapterId)] ||= []).push(item);
    else groups.course.push(item);
    groups.total += 1;
  }
  return groups;
};

// ---------------------------------------------------------------- deletion
const deleteKey = async (key, recordId) => {
  // Never remove an object another live record still points at.
  const inUse = await CourseDocument.exists({ objectKey: key, status: { $ne: "deleting" }, _id: { $ne: recordId } });
  if (!inUse) await r2.deleteObject(key, config().bucket);
};

/** Objects first, then the record: a failure keeps the record so cleanup retries. */
const destroy = async (record) => {
  if (record.stagingKey) await deleteKey(record.stagingKey, record._id);
  if (record.objectKey) await deleteKey(record.objectKey, record._id);
  await CourseDocument.deleteOne({ _id: record._id });
};

const drain = async (filter) => {
  const records = await CourseDocument.find(filter).lean();
  for (const record of records) {
    try {
      await destroy(record);
    } catch (err) {
      logger.warn("documents.delete_retry_later", { documentId: String(record._id), err });
    }
  }
  return records.length;
};

const markDeleting = (filter) =>
  CourseDocument.updateMany(
    { ...filter, status: filter.status || { $ne: "deleting" } },
    { $set: { status: "deleting" }, $unset: { slot: 1 } },
  );

/** Students lose access at the first step; storage is emptied right after. */
const purge = async (filter) => {
  await markDeleting(filter);
  await drain({ ...filter, status: "deleting" });
};

const remove = async (documentId) => {
  requireId(documentId);
  const doc = await CourseDocument.findById(documentId).lean();
  if (!doc || doc.status === "deleting") throw notFound();
  await purge({ $or: [{ _id: doc._id }, { replaces: doc._id }] });
  return doc;
};

// ---------------------------------------------------------------- upload
const nextSortOrder = async ({ courseId, chapterId, videoId }) => {
  const [last] = await CourseDocument.find({ courseId, chapterId, videoId }, "sortOrder").sort({ sortOrder: -1 }).limit(1).lean();
  return last ? (last.sortOrder || 0) + 1 : 0;
};

/**
 * A lecture has 10 numbered slots and the database refuses two records in one slot,
 * so simultaneous uploads cannot exceed the limit however they are timed.
 */
const createInLectureSlot = async (record) => {
  await ensureIndexes(); // never insert before the unique slot index exists
  const taken = await CourseDocument.find({ videoId: record.videoId, slot: { $exists: true } }, "slot").lean();
  const used = new Set(taken.map((d) => d.slot));
  for (let slot = 0; slot < MAX_PER_LECTURE; slot++) {
    if (used.has(slot)) continue;
    try {
      return await CourseDocument.create({ ...record, slot });
    } catch (err) {
      if (!(err.code === 11000 && err.keyPattern && err.keyPattern.slot !== undefined)) throw err;
    }
  }
  throw new HttpError(409, `الحد الأقصى ${MAX_PER_LECTURE} ملفات لكل محاضرة`);
};

/** Checks everything that can be checked before bytes move, then signs one PUT. */
const reserveUpload = async (input, userId) => {
  const disabled = uploadsDisabledReason();
  if (disabled) throw new HttpError(503, disabled);

  const courseId = requireId(input.courseId);
  let chapterId = optionalId(input.chapterId);
  let videoId = optionalId(input.videoId);
  const replaceId = optionalId(input.replaceId);

  if (typeof input.filename !== "string" || !input.filename || input.filename.length > 255) {
    throw new HttpError(400, "اسم الملف غير صالح");
  }
  const ext = types.extensionOf(input.filename);
  const type = types.getType(ext);
  if (!type) throw new HttpError(400, "نوع الملف غير مدعوم");
  const { size } = input;
  if (!Number.isSafeInteger(size) || size <= 0) throw new HttpError(400, "الملف فارغ أو حجمه غير صالح");
  if (size > maxBytes()) {
    throw new HttpError(413, `الحد الأقصى لحجم الملف \u2066${types.formatBytes(maxBytes())}\u2069`);
  }

  const course = await loadCourse(courseId);
  if (!course) throw notFound();

  let replaced = null;
  if (replaceId) {
    replaced = await CourseDocument.findOne({ _id: replaceId, courseId, status: "ready" }).lean();
    if (!replaced) throw notFound();
    chapterId = replaced.chapterId || null;
    videoId = replaced.videoId || null;
  }
  if (!findTarget(course, { chapterId, videoId })) throw notFound();

  const fileName = types.safeFileName(input.filename, 255);
  const title = types.cleanText(input.title, 160) || types.cleanText(fileName.replace(/\.[A-Za-z0-9]{1,8}$/, ""), 160) || "file";
  const record = {
    courseId,
    chapterId,
    videoId,
    title: replaced ? replaced.title : title,
    description: replaced ? replaced.description : types.cleanText(input.description, 500),
    originalName: fileName,
    ext,
    mimeType: type.mime,
    size,
    objectKey: newKey(FILES_PREFIX),
    stagingKey: newKey(STAGING_PREFIX),
    status: "pending",
    published: input.published !== false,
    locked: false,
    announce: "new",
    revision: 0,
    uploadedBy: userId,
  };

  let doc;
  if (replaced) {
    doc = await CourseDocument.create({ ...record, replaces: replaced._id, replacesRevision: replaced.revision || 0 });
  } else {
    record.sortOrder = await nextSortOrder(record);
    doc = videoId ? await createInLectureSlot(record) : await CourseDocument.create(record);
  }

  let url;
  try {
    url = await r2.getPresignedPutUrl(record.stagingKey, {
      bucket: config().bucket,
      contentType: type.mime,
      contentLength: size,
      expiresIn: config().uploadUrlTtlSeconds,
    });
  } catch (error) {
    await purge({ _id: doc._id });
    throw error;
  }
  return {
    document: adminView(doc),
    upload: { url, method: "PUT", headers: { "Content-Type": type.mime }, expiresIn: config().uploadUrlTtlSeconds },
  };
};

/** Streams an object to a private temp file, hashing it on the way. */
const downloadToTemp = async (key, expectedSize) => {
  const file = path.join(os.tmpdir(), `ohs-document-${crypto.randomBytes(12).toString("hex")}`);
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > expectedSize) return done(permanent(422, "حجم الملف المرفوع لا يطابق المعلن"));
      hash.update(chunk);
      return done(null, chunk);
    },
  });
  try {
    const { stream } = await r2.getObjectStream(key, { bucket: config().bucket });
    await pipeline(stream, meter, fs.createWriteStream(file, { flags: "wx", mode: 0o600 }));
    if (bytes !== expectedSize) throw permanent(422, "حجم الملف المرفوع لا يطابق المعلن");
  } catch (error) {
    await fsp.rm(file, { force: true });
    throw error;
  }
  return { file, checksum: hash.digest("hex") };
};

const scanOrFail = async (file) => {
  let result;
  try {
    result = await scanner.scanFile(file);
  } catch (err) {
    logger.error("documents.scan_failed", { err });
    throw new HttpError(503, "تعذّر فحص الملف الآن، أعد المحاولة بعد قليل");
  }
  if (result.status === "infected") {
    logger.audit("documents.malware_rejected", { signature: result.signature, outcome: "denied" });
    throw permanent(422, "رُفض الملف: اكتشف فاحص الحماية محتوى ضاراً");
  }
  return result.status;
};

const publishNew = async (claim, fields) => {
  const doc = await CourseDocument.findOneAndUpdate(
    { _id: claim._id, status: "processing" },
    { $set: { status: "ready", ...fields } },
    { new: true },
  ).lean();
  if (!doc) {
    await destroy(claim); // deleted while it was being checked
    throw new HttpError(409, "حُذف الملف أثناء معالجته");
  }
  await r2.deleteObject(claim.stagingKey, config().bucket).catch((err) => logger.warn("documents.staging_left", { err }));
  return doc;
};

/** Swap the file under an existing document, keeping its identity, order and locks. */
const publishReplacement = async (claim, fields) => {
  const previous = await CourseDocument.findById(claim.replaces).lean();
  const doc =
    previous &&
    (await CourseDocument.findOneAndUpdate(
      { _id: claim.replaces, status: "ready", revision: claim.replacesRevision },
      {
        $set: {
          objectKey: claim.objectKey,
          ext: claim.ext,
          mimeType: claim.mimeType,
          size: claim.size,
          originalName: claim.originalName,
          uploadedBy: claim.uploadedBy,
          announce: previous.announce || "updated", // never told about it: it is still new to them
          ...fields,
        },
        $inc: { revision: 1 },
      },
      { new: true },
    ).lean());
  if (!doc) throw permanent(409, "عُدّل الملف الأصلي أثناء الرفع. حدّث الصفحة وأعد الاستبدال.");

  // Only after the new file is recorded does the upload record retire the old object.
  const tombstone = { _id: claim._id, stagingKey: claim.stagingKey, objectKey: previous.objectKey };
  await CourseDocument.updateOne(
    { _id: claim._id },
    { $set: { status: "deleting", objectKey: previous.objectKey }, $unset: { replaces: 1 } },
  );
  await destroy(tombstone).catch((err) => logger.warn("documents.delete_retry_later", { err }));
  return doc;
};

/** The browser says the PUT finished. Trust nothing: verify, inspect, then publish. */
const completeUpload = async (documentId, actorEmail, { trusted = false, onWaived } = {}) => {
  requireId(documentId);
  const claim = await CourseDocument.findOneAndUpdate(
    { _id: documentId, status: "pending" },
    { $set: { status: "processing" } },
    { new: true },
  ).lean();
  if (!claim) {
    const existing = await CourseDocument.findById(documentId).lean();
    if (existing && existing.status === "ready") return adminView(existing); // retry after a lost reply
    if (existing && existing.status === "processing") throw Object.assign(new HttpError(409, "الملف قيد المعالجة"), { code: "processing" });
    throw notFound();
  }

  let temp = null;
  try {
    const course = await loadCourse(claim.courseId);
    if (!course || !findTarget(course, claim)) throw permanent(404, "حُذفت الوجهة أثناء الرفع");

    let head;
    try {
      head = await r2.headObject(claim.stagingKey, config().bucket);
    } catch (error) {
      if (r2.isNotFoundError(error)) throw Object.assign(new HttpError(409, "لم يصل الملف إلى التخزين، أعد الرفع"), { code: "missing" });
      throw error;
    }
    if (head.ContentLength !== claim.size) throw permanent(422, "حجم الملف المرفوع لا يطابق المعلن");

    // Check a copy the uploader has no write URL for, so it cannot change afterwards.
    await r2.copyObject(claim.stagingKey, claim.objectKey, config().bucket);
    temp = await downloadToTemp(claim.objectKey, claim.size);
    const waived = await inspectFile(temp.file, claim.ext, { trusted }).catch((error) => {
      // Recorded so that a file refused by mistake can be traced to the rule that did it.
      if (error.status === 422) {
        const detail = error.code === "script" ? error.detail : undefined; // never a file name
        logger.info("documents.refused", { documentId: String(claim._id), ext: claim.ext, reason: error.code, detail });
        error.permanent = true;
      }
      throw error;
    });
    if (waived && onWaived) onWaived(waived);
    const scan = await scanOrFail(temp.file);

    const duplicate = await CourseDocument.exists({
      courseId: claim.courseId,
      chapterId: claim.chapterId,
      videoId: claim.videoId,
      status: "ready",
      checksum: temp.checksum,
      _id: { $ne: claim.replaces || claim._id },
    });
    if (duplicate) throw permanent(409, "هذا الملف مرفق هنا بالفعل");

    const fields = { checksum: temp.checksum, scan };
    const doc = claim.replaces ? await publishReplacement(claim, fields) : await publishNew(claim, fields);
    notifications.documentsChanged(claim.courseId, actorEmail);
    return adminView(doc);
  } catch (error) {
    if (error.permanent) {
      await purge({ _id: claim._id });
    } else {
      // Storage or scanner hiccup: keep the upload so "complete" can be retried.
      await CourseDocument.updateOne({ _id: claim._id, status: "processing" }, { $set: { status: "pending" } });
    }
    // Deleted while this ran? Then no record is left to remember the copy made above.
    if (!(await CourseDocument.exists({ _id: claim._id }))) {
      await deleteKey(claim.objectKey, claim._id).catch((err) => logger.warn("documents.copy_left", { err }));
    }
    throw error;
  } finally {
    if (temp) await fsp.rm(temp.file, { force: true });
  }
};

// ---------------------------------------------------------------- management
const updateDocument = async (documentId, input, actorEmail) => {
  requireId(documentId);
  const { revision } = input;
  if (!Number.isInteger(revision)) throw new HttpError(400, "طلب غير صالح");
  const changes = {};
  if (input.title !== undefined) {
    changes.title = types.cleanText(input.title, 160);
    if (!changes.title) throw new HttpError(400, "العنوان مطلوب");
  }
  if (input.description !== undefined) changes.description = types.cleanText(input.description, 500);
  for (const flag of ["locked", "published"]) {
    if (input[flag] === undefined) continue;
    if (typeof input[flag] !== "boolean") throw new HttpError(400, "طلب غير صالح");
    changes[flag] = input[flag];
  }
  if (!Object.keys(changes).length) throw new HttpError(400, "لا توجد تغييرات");

  const doc = await CourseDocument.findOneAndUpdate(
    { _id: documentId, status: "ready", revision },
    { $set: changes, $inc: { revision: 1 } },
    { new: true },
  ).lean();
  if (doc) {
    if (changes.published === true || changes.locked === false) notifications.documentsChanged(doc.courseId, actorEmail);
    return doc;
  }
  if (await CourseDocument.exists({ _id: documentId, status: "ready" })) {
    throw new HttpError(409, "عدّل مشرف آخر هذا الملف. حُدّثت القائمة، أعد المحاولة.");
  }
  throw notFound();
};

const reorder = async (input) => {
  const courseId = requireId(input.courseId);
  const chapterId = optionalId(input.chapterId);
  const videoId = optionalId(input.videoId);
  const { ids } = input;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(isId) || new Set(ids).size !== ids.length) {
    throw new HttpError(400, "طلب غير صالح");
  }
  const here = await CourseDocument.find(
    { courseId, chapterId, videoId, status: { $ne: "deleting" }, replaces: null },
    "_id",
  ).lean();
  const known = new Set(here.map((d) => String(d._id)));
  if (!ids.every((id) => known.has(id))) throw new HttpError(400, "القائمة لا تطابق ملفات هذا القسم");
  await Promise.all(ids.map((id, index) => CourseDocument.updateOne({ _id: id, courseId }, { $set: { sortOrder: index } })));
};

/** Lock or unlock the documents of a whole course, chapter or lecture. */
const setLock = async (input, actorEmail) => {
  const courseId = requireId(input.courseId);
  const chapterId = optionalId(input.chapterId);
  const videoId = optionalId(input.videoId);
  const { locked } = input;
  if (typeof locked !== "boolean" || (videoId && !chapterId)) throw new HttpError(400, "طلب غير صالح");
  const course = await loadCourse(courseId);
  if (!course || !findTarget(course, { chapterId, videoId })) throw notFound();

  if (videoId) {
    await Course.updateOne(
      { _id: courseId },
      { $set: { "chapters.$[chapter].videos.$[video].documentsLocked": locked } },
      { arrayFilters: [{ "chapter._id": chapterId }, { "video._id": videoId }] },
    );
  } else if (chapterId) {
    await Course.updateOne({ _id: courseId, "chapters._id": chapterId }, { $set: { "chapters.$.documentsLocked": locked } });
  } else {
    await Course.updateOne({ _id: courseId }, { $set: { documentsLocked: locked } });
  }
  if (!locked) notifications.documentsChanged(courseId, actorEmail);
};

// ---------------------------------------------------------------- cleanup
const sweepOrphanObjects = async (prefix, now) => {
  let token;
  let removed = 0;
  do {
    const page = await r2.listObjects(prefix, config().bucket, token);
    for (const object of page.Contents || []) {
      if (!object.LastModified || now - new Date(object.LastModified).getTime() < ORPHAN_GRACE_MS) continue;
      if (await CourseDocument.exists({ $or: [{ objectKey: object.Key }, { stagingKey: object.Key }] })) continue;
      await r2.deleteObject(object.Key, config().bucket);
      removed += 1;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return removed;
};

/** Idempotent; safe to run from several instances at once. */
const cleanup = async ({ now = Date.now() } = {}) => {
  // 1. uploads nobody finished
  await markDeleting({
    status: { $in: ["pending", "processing"] },
    updatedAt: { $lt: new Date(now - config().pendingTtlMs) },
  });
  // 2. documents whose course, chapter or lecture no longer exists
  const all = await CourseDocument.find({ status: { $ne: "deleting" } }, "courseId chapterId videoId").lean();
  const courses = new Map();
  const orphaned = [];
  for (const doc of all) {
    const key = String(doc.courseId);
    if (!courses.has(key)) courses.set(key, await loadCourse(doc.courseId));
    const course = courses.get(key);
    if (!course || !findTarget(course, doc)) orphaned.push(doc._id);
  }
  if (orphaned.length) await markDeleting({ _id: { $in: orphaned } });
  // 3. finish deletions, including ones that failed earlier
  const deleted = await drain({ status: "deleting" });
  // 4. objects no record mentions. Temporary upload objects only, unless asked: a finished
  // file that is unknown HERE may belong to another installation sharing the bucket (a
  // local run against the production bucket, say), and deleting it cannot be undone.
  let swept = await sweepOrphanObjects(STAGING_PREFIX, now);
  if (config().sweepOrphans) swept += await sweepOrphanObjects(FILES_PREFIX, now);
  return { deleted, swept };
};

const startCleanup = () => {
  const run = () =>
    cleanup()
      .then((result) => (result.deleted || result.swept) && logger.info("documents.cleanup", result))
      .catch((err) => logger.warn("documents.cleanup_failed", { err }));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, CLEANUP_INTERVAL_MS).unref();
};

module.exports = {
  MAX_PER_LECTURE,
  uploadsDisabledReason,
  limits,
  adminView,
  listForAdmin,
  listForStudent,
  reserveUpload,
  completeUpload,
  updateDocument,
  remove,
  purge,
  reorder,
  setLock,
  cleanup,
  startCleanup,
};
