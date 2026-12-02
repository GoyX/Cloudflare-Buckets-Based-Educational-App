const { getUploadUrl, sanitizeRelativePath } = require("../utils/videoDelivery.js");
const { UUID_RE } = require("../utils/validator.js");
const logger = require("../utils/logger.js");

const MAX_FILES_PER_VIDEO = 10000;
const MAX_PATH_LENGTH = 300;

/** Admin-only: presigned PUT URLs so the browser uploads encoded video straight to R2. */
const getUploadUrlsPOST = async (req, res) => {
  const { videoId, files } = req.body || {};
  if (typeof videoId !== "string" || !UUID_RE.test(videoId)) {
    return res.status(400).json({ error: "معرّف الفيديو غير صالح" });
  }
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES_PER_VIDEO) {
    return res.status(400).json({ error: "قائمة الملفات غير صالحة" });
  }

  const id = videoId.toLowerCase();
  const urls = Object.create(null); // user-controlled keys: no prototype to pollute
  for (const relativePath of files) {
    const clean = typeof relativePath === "string" && relativePath.length <= MAX_PATH_LENGTH ? sanitizeRelativePath(relativePath) : null;
    if (!clean) return res.status(400).json({ error: "مسار ملف غير مسموح به" }); // do not echo the input back
    urls[relativePath] = await getUploadUrl(id, clean);
  }
  logger.audit("admin.upload_urls_issued", { requestId: req.id, videoRef: id, files: files.length, outcome: "success" });
  return res.json({ videoId: id, urls });
};

module.exports = { getUploadUrlsPOST };
