const { pipeline } = require("stream");
const ownership = require("../utils/ownership.js");
const logger = require("../utils/logger.js");
const { UUID_RE } = require("../utils/validator.js");
const { videoObjectKey, getPlaylistBuffer, getObjectStream, isNotFoundError, isTransientError, isTimeoutError } = require("../utils/videoDelivery.js");

const QUALITY_LABEL_RE = /^[a-zA-Z0-9_-]+$/;
const SEGMENT_NAME_RE = /^[a-zA-Z0-9_.-]+\.ts$/;
// Segments are AES-128 encrypted and the key is served no-store, so letting the
// viewer's own browser cache segments is safe and makes seeking/replay free.
const SEGMENT_CACHE_CONTROL = "private, max-age=600";

const stripConditionalHeaders = (req) => {
  delete req.headers["if-none-match"];
  delete req.headers["if-modified-since"];
};

const isDatabaseError = (error) =>
  !!error && (error.code === "DB_UNAVAILABLE" || (typeof error.name === "string" && error.name.startsWith("Mongo")));

/** Maps what actually went wrong to an honest status code. */
const failStream = (req, res, label, error) => {
  let status = 500;
  let reason = "internal_error";
  if (isDatabaseError(error)) {
    status = 503;
    reason = "database_unavailable";
  } else if (isNotFoundError(error)) {
    status = 404;
    reason = "object_not_found";
  } else if (isTransientError(error)) {
    status = isTimeoutError(error) ? 504 : 502;
    reason = "r2_unavailable";
  }
  logger[status === 500 ? "error" : "warn"]("stream.failed", { requestId: req.id, label, status, reason, err: status === 500 ? error : undefined, errName: error && (error.name || error.code) });
  if (res.headersSent) return res.end();
  if (status >= 502) res.set("Retry-After", "2");
  return res.sendStatus(status);
};

const noStore = (res) => res.set("Cache-Control", "no-store, private");

/** Resolves ownership or sends the failure response. Returns the owned video or null. */
const authorize = async (req, res) => {
  const { videoId } = req.params;
  if (!UUID_RE.test(videoId)) {
    res.sendStatus(400);
    return null;
  }
  const owned = req.user ? await ownership.loadOwnedVideo(req.user.data, videoId.toLowerCase()) : null;
  if (!owned) {
    logger.audit("stream.denied", { requestId: req.id, outcome: "denied", reason: "not_owner" });
    res.sendStatus(403);
    return null;
  }
  return owned;
};

const rewritePlaylist = (buf, prefix) =>
  buf.toString("utf8").split("\n").map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    return `${prefix}${trimmed}`;
  }).join("\n");

const masterPlaylistGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    if (!(await authorize(req, res))) return undefined;
    const videoId = req.params.videoId.toLowerCase();
    const buf = await getPlaylistBuffer(videoObjectKey(videoId, "master.m3u8"));
    return noStore(res).type("application/vnd.apple.mpegurl").send(rewritePlaylist(buf, `/stream/${videoId}/`));
  } catch (error) {
    return failStream(req, res, "masterPlaylist", error);
  }
};

const qualityPlaylistGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    const { quality } = req.params;
    if (!QUALITY_LABEL_RE.test(quality)) return res.sendStatus(400);
    const owned = await authorize(req, res);
    if (!owned) return undefined;
    if (!owned.qualities.includes(quality)) return res.sendStatus(404);
    const videoId = req.params.videoId.toLowerCase();
    const buf = await getPlaylistBuffer(videoObjectKey(videoId, `${quality}/playlist.m3u8`));
    return noStore(res).type("application/vnd.apple.mpegurl").send(rewritePlaylist(buf, `/stream/${videoId}/${quality}/`));
  } catch (error) {
    return failStream(req, res, "qualityPlaylist", error);
  }
};

const segmentGET = async (req, res) => {
  try {
    const { quality, segment } = req.params;
    if (!QUALITY_LABEL_RE.test(quality) || !SEGMENT_NAME_RE.test(segment)) return res.sendStatus(400);
    const owned = await authorize(req, res);
    if (!owned) return undefined;
    if (!owned.qualities.includes(quality)) return res.sendStatus(404);
    const { stream, contentLength } = await getObjectStream(videoObjectKey(req.params.videoId.toLowerCase(), `${quality}/${segment}`));
    res.set("Cache-Control", SEGMENT_CACHE_CONTROL).type("video/mp2t");
    if (contentLength != null) res.set("Content-Length", String(contentLength));
    pipeline(stream, res, (err) => {
      if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") logger.warn("stream.segment_pipe_error", { requestId: req.id, err });
    });
    return undefined;
  } catch (error) {
    return failStream(req, res, "segment", error);
  }
};

const keyGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    const owned = await authorize(req, res);
    if (!owned) return undefined;
    return noStore(res).type("application/octet-stream").send(Buffer.from(owned.keyHex, "hex"));
  } catch (error) {
    return failStream(req, res, "key", error);
  }
};

module.exports = { masterPlaylistGET, qualityPlaylistGET, segmentGET, keyGET };
