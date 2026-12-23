/**
 * Document downloads for students (and admin previews).
 *
 * Files are streamed through the application, like video segments, rather than
 * handed out as presigned URLs: a presigned URL keeps working after logout, a
 * lock or a removed enrolment. Here every request is authorised, and a running
 * stream is re-authorised as it goes, so access stops within a few megabytes.
 * Bytes already delivered to a device cannot be taken back.
 */
const { Transform } = require("stream");
const connectDB = require("../utils/db.js");
const Course = require("../models/course.js");
const CourseDocument = require("../models/courseDocument.js");
const User = require("../models/user.js");
const sessionManager = require("../utils/sessionManager.js");
const logger = require("../utils/logger.js");
const analytics = require("../utils/analytics.js");
const { sha256Hex } = require("../utils/tokens.js");
const { evaluate, REASON_TEXT, COURSE_POLICY_FIELDS } = require("../utils/documentPolicy.js");
const { downloadName, contentDisposition } = require("../utils/documentTypes.js");
const { getObjectStream, isNotFoundError } = require("../utils/videoDelivery.js");
const { streamToViewer } = require("../utils/streamToViewer.js");
const { getConfig } = require("../config");

const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
const MAX_ACTIVE_PER_USER = 6;
// Larger than one client piece, so a piece is not re-checked right after its own check.
const revalidation = { bytes: 8 * 1024 * 1024, ms: 5000 };
const activeStreams = new Map(); // email -> count

/** Ties a download to the login it started in, without exposing the session id. */
const sessionTag = (user) => sha256Hex(`download:${user.sessionId}`).slice(0, 16);

const authorize = async (req, documentId) => {
  if (!OBJECT_ID_RE.test(documentId)) return { status: 404, reason: "not_found" };
  if (!(await connectDB())) return { status: 503, reason: "unavailable" };
  const [doc, viewer] = await Promise.all([
    CourseDocument.findById(documentId).lean(),
    User.findOne({ email: req.user.data }, "admin courses").lean(),
  ]);
  if (!viewer) return { status: 401, reason: "revoked" };
  if (!doc) return { status: 404, reason: "not_found" };
  const course = await Course.findById(doc.courseId, COURSE_POLICY_FIELDS).lean();
  const result = evaluate({
    doc,
    course,
    isAdmin: viewer.admin === true,
    isEnrolled: (viewer.courses || []).some((id) => String(id) === String(doc.courseId)),
  });
  if (!result.downloadable) return { status: result.reason === "not_found" ? 404 : 403, reason: result.reason };
  return { status: 200, doc };
};

const refuse = (req, res, status, reason) => {
  if (status === 403) {
    logger.audit("authz.denied", { requestId: req.id, path: "/documents", outcome: "denied", reason });
  }
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ error: REASON_TEXT[reason] || "تعذّر تنزيل الملف", reason });
};

/** null = serve everything, "unsatisfiable" = 416, otherwise one inclusive byte range. */
const parseRange = (header, size) => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!match || (!match[1] && !match[2])) return null; // absent, malformed or multi-range: full file
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix === 0 ? "unsatisfiable" : { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  if (end !== null && end < start) return null; // malformed
  if (start >= size) return "unsatisfiable";
  return { start, end: end === null ? size - 1 : Math.min(end, size - 1) };
};

/** Passes bytes through, asking `stillAllowed` again every few megabytes or seconds. */
const revalidating = (stillAllowed) => {
  let since = 0;
  let checkedAt = Date.now();
  return new Transform({
    transform(chunk, _encoding, done) {
      since += chunk.length;
      if (since < revalidation.bytes && Date.now() - checkedAt < revalidation.ms) return done(null, chunk);
      stillAllowed().then(
        (allowed) => {
          if (!allowed) return done(Object.assign(new Error("access revoked"), { code: "ACCESS_REVOKED" }));
          since = 0;
          checkedAt = Date.now();
          return done(null, chunk);
        },
        (error) => done(error), // cannot verify => stop (fail closed)
      );
    },
  });
};

/** GET /documents/:documentId  -- "may I download this, and what is it?" */
const metaGET = async (req, res) => {
  const { status, reason, doc } = await authorize(req, req.params.documentId);
  if (status !== 200) return refuse(req, res, status, reason);
  res.set("Cache-Control", "no-store");
  return res.json({
    id: String(doc._id),
    name: downloadName(doc),
    size: doc.size,
    type: doc.mimeType,
    etag: `"${doc.checksum}"`,
    session: sessionTag(req.user),
  });
};

/** GET /documents/:documentId/content  -- the bytes, with single-range support. */
const contentGET = async (req, res) => {
  const { documentId } = req.params;
  const claimed = req.get("x-download-session") || req.query.s;
  if (claimed && claimed !== sessionTag(req.user)) return refuse(req, res, 401, "session_changed");

  const { status, reason, doc } = await authorize(req, documentId);
  if (status !== 200) return refuse(req, res, status, reason);

  const etag = `"${doc.checksum}"`;
  const ifRange = req.get("if-range");
  const range = ifRange && ifRange !== etag ? null : parseRange(req.get("range"), doc.size);
  if (range === "unsatisfiable") {
    res.set({ "Content-Range": `bytes */${doc.size}`, "Cache-Control": "no-store" });
    return res.sendStatus(416);
  }
  const length = range ? range.end - range.start + 1 : doc.size;

  const headers = () => {
    res.status(range ? 206 : 200);
    // setHeader (not res.set): Express would append a charset we cannot vouch for.
    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader("Content-Length", String(length));
    res.setHeader("Content-Disposition", contentDisposition(downloadName(doc)));
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, no-store, no-transform");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    if (range) res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${doc.size}`);
  };
  if (req.method === "HEAD") {
    headers();
    return res.end();
  }

  const user = req.user.data;
  if ((activeStreams.get(user) || 0) >= MAX_ACTIVE_PER_USER) {
    res.set("Retry-After", "3");
    return refuse(req, res, 429, "busy");
  }
  activeStreams.set(user, (activeStreams.get(user) || 0) + 1);
  const release = () => {
    const left = (activeStreams.get(user) || 1) - 1;
    if (left > 0) activeStreams.set(user, left);
    else activeStreams.delete(user);
  };

  let source;
  try {
    ({ stream: source } = await getObjectStream(doc.objectKey, {
      bucket: getConfig().documents.bucket,
      range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }));
  } catch (error) {
    release();
    console.error(`document storage: ${(error && (error.name || error.code)) || "unknown"}`);
    return isNotFoundError(error)
      ? refuse(req, res, 404, "storage_missing")
      : refuse(req, res, 503, "storage_unavailable");
  }
  if (res.destroyed || req.socket.destroyed) {
    source.destroy();
    return release();
  }

  headers();
  // The first piece of a file is one download; later pieces and resumes are not.
  if (!range || range.start === 0) analytics.downloaded(req.user, doc);
  const stillAllowed = async () => {
    const session = await sessionManager.validateSession(req.user.sessionId, sessionManager.getClientIp(req));
    return !!session && (await authorize(req, documentId)).status === 200;
  };
  const failed = (err) => {
    if (err.code === "ACCESS_REVOKED") logger.audit("documents.stream_revoked", { requestId: req.id, documentId, outcome: "denied" });
    else console.error("document stream error:", err.message);
  };
  return streamToViewer(source, res, failed, { through: [revalidating(stillAllowed)], onDone: release });
};

module.exports = {
  metaGET,
  contentGET,
  parseRange,
  sessionTag,
  MAX_ACTIVE_PER_USER,
  _setRevalidationForTests: (settings) => Object.assign(revalidation, settings),
};
