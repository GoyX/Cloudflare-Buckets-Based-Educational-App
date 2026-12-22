const { pipeline } = require("stream");
const { getConfig } = require("../config");
const { getObjectStream, isNotFoundError, isTransientError } = require("../utils/videoDelivery.js");
const { FILE_RE, STORED_NAME_RE, DEFAULT_COVER_FILE, THUMB_CACHE_CONTROL, thumbKey } = require("../utils/storageEngine.js");

/** A cover that no longer exists anywhere: show the built-in one instead of a broken image. */
const sendDefaultCover = (res) => {
  res.set("Cache-Control", "public, max-age=300");
  res.sendFile(DEFAULT_COVER_FILE, { cacheControl: false });
};

/**
 * GET /uploads/:name  (files express.static did not find on the local disk)
 *
 * Mounted right after express.static, so a file that still exists on the local
 * disk (legacy thumbnails, development) is served by static as before and only
 * the rest reaches R2. Public by design, like the static folder it replaces:
 * names are 128-bit random and only course cards reference them.
 */
const thumbnailGET = async (req, res, next) => {
  const { name } = req.params;
  if (!STORED_NAME_RE.test(name)) return next();
  // Only webp covers were ever written to R2.
  if (getConfig().thumbnailStorage !== "r2" || !FILE_RE.test(name)) return sendDefaultCover(res);

  try {
    const { stream, contentLength } = await getObjectStream(thumbKey(name));
    res.set("Content-Type", "image/webp");
    res.set("Cache-Control", THUMB_CACHE_CONTROL);
    if (contentLength != null) res.set("Content-Length", String(contentLength));
    pipeline(stream, res, (err) => {
      if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error("thumbnail stream error:", err);
    });
  } catch (error) {
    if (isNotFoundError(error)) return sendDefaultCover(res);
    console.error(`thumbnailGET: ${(error && (error.name || error.code)) || "unknown"}`);
    if (res.headersSent) return res.end();
    // Short, explicit no-cache: a transient R2 failure must not be remembered by the browser.
    if (isTransientError(error)) res.set("Retry-After", "2");
    res.set("Cache-Control", "no-store");
    return res.sendStatus(isTransientError(error) ? 502 : 500);
  }
};

module.exports = { thumbnailGET };
