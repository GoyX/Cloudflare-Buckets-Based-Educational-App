const mongoose = require("mongoose");
const { MAX_PER_LECTURE } = require("../utils/documentTypes.js");

/**
 * A downloadable file attached to a course, a chapter (section) or a video (lecture).
 *
 *   course level   chapterId = null, videoId = null
 *   section level  chapterId set,    videoId = null
 *   lecture level  chapterId set,    videoId set (the chapters.videos._id)
 *
 * Lifecycle: pending -> processing -> ready -> deleting -> (record removed).
 * Students only ever see "ready" documents. No URL is stored: every download is
 * authorised and served by the application.
 */
const courseDocumentSchema = new mongoose.Schema(
  {
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true },
    chapterId: { type: mongoose.Schema.Types.ObjectId, default: null },
    videoId: { type: mongoose.Schema.Types.ObjectId, default: null },

    title: { type: String, required: true, trim: true, maxLength: 160 },
    description: { type: String, trim: true, maxLength: 500, default: "" },
    originalName: { type: String, maxLength: 255 },
    ext: { type: String, required: true, maxLength: 8 },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
    checksum: { type: String }, // SHA-256 (hex) of the stored bytes; also the download ETag

    // R2 keys are random. `stagingKey` is the only one a browser ever gets a write URL for;
    // `objectKey` is written by the server, so validated bytes cannot be swapped afterwards.
    objectKey: { type: String, required: true },
    stagingKey: { type: String },

    status: { type: String, enum: ["pending", "processing", "ready", "deleting"], default: "pending" },
    published: { type: Boolean, default: true },
    locked: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
    // Lecture documents hold one of 10 numbered slots; the unique index below makes the
    // limit hold even when uploads are started at the same instant.
    slot: { type: Number, min: 0, max: MAX_PER_LECTURE - 1 },
    revision: { type: Number, default: 0 }, // optimistic concurrency for edits
    scan: { type: String, enum: ["clean", "not_scanned"] },
    // Students have not been told about this file yet. Removed once they have, which
    // happens when it is finished, published and not locked.
    announce: { type: String, enum: ["new", "updated"] },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    // Set on a pending upload that will replace the file of an existing document.
    replaces: { type: mongoose.Schema.Types.ObjectId },
    replacesRevision: { type: Number },
  },
  { timestamps: true },
);

courseDocumentSchema.index({ courseId: 1, status: 1, sortOrder: 1 });
courseDocumentSchema.index({ status: 1, updatedAt: 1 });
courseDocumentSchema.index({ objectKey: 1 });
courseDocumentSchema.index({ courseId: 1, announce: 1 }, { partialFilterExpression: { announce: { $exists: true } } });
courseDocumentSchema.index(
  { videoId: 1, slot: 1 },
  { unique: true, partialFilterExpression: { slot: { $exists: true } } },
);

module.exports = mongoose.model("CourseDocument", courseDocumentSchema);
