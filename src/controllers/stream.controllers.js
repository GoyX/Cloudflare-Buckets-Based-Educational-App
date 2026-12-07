const { pipeline } = require("stream");
const { getConfig } = require("../config");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const connectDB = require("../utils/db.js");
const {
  videoObjectKey,
  getPlaylistBuffer,
  getObjectStream,
  isNotFoundError,
  isTransientError,
  isTimeoutError,
} = require("../utils/videoDelivery.js");

const QUALITY_LABEL_RE = /^[a-zA-Z0-9_-]+$/;
const SEGMENT_NAME_RE = /^[a-zA-Z0-9_.-]+\.ts$/;

const QUERY_TIMEOUT_MS = 8000;

// "Does this user own this video?" is asked for every playlist, key and
// segment request. Positive answers are remembered briefly so a single
// viewer doesn't cost 2 database queries per segment. Session validation
// (isAuthApi) still runs on every request, so a signed-out or blocked
// session loses access immediately; only removing a course from a user can
// lag by up to this long. Set to 0 to disable.
const OWNERSHIP_CACHE_TTL_MS = 30 * 1000;
const OWNERSHIP_CACHE_MAX_ENTRIES = 5000;
const ownershipCache = new Map(); // "email|videoId" -> { value, expiresAt }

const readOwnershipCache = (cacheKey) => {
  const entry = ownershipCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    ownershipCache.delete(cacheKey);
    return null;
  }
  return entry.value;
};

const writeOwnershipCache = (cacheKey, value) => {
  if (OWNERSHIP_CACHE_TTL_MS <= 0) return;
  ownershipCache.delete(cacheKey);
  if (ownershipCache.size >= OWNERSHIP_CACHE_MAX_ENTRIES) {
    const oldest = ownershipCache.keys().next().value;
    ownershipCache.delete(oldest);
  }
  ownershipCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + OWNERSHIP_CACHE_TTL_MS,
  });
};

const stripConditionalHeaders = (req) => {
  delete req.headers["if-none-match"];
  delete req.headers["if-modified-since"];
};

const isDatabaseError = (error) =>
  !!error &&
  (error.code === "DB_UNAVAILABLE" ||
    (typeof error.name === "string" && error.name.startsWith("Mongo")));

// Maps what actually went wrong to an honest status code, instead of
// answering 404 ("file does not exist") for every kind of failure.
const failStream = (res, label, error) => {
  let status = 500;
  let reason = "internal error";

  if (isDatabaseError(error)) {
    status = 503;
    reason = "database unavailable";
  } else if (isNotFoundError(error)) {
    status = 404;
    reason = "object not found in R2";
  } else if (isTransientError(error)) {
    status = isTimeoutError(error) ? 504 : 502;
    reason = "R2 unreachable or temporarily failing";
  }

  if (status === 500) {
    console.error(`${label} error:`, error);
  } else {
    console.error(
      `${label}: ${reason} -> ${status} (${(error && (error.name || error.code)) || "unknown"}: ${(error && error.message) || ""})`,
    );
  }

  if (res.headersSent) return res.end();
  if (status >= 502) res.set("Retry-After", "2");
  return res.sendStatus(status);
};

// Returns { qualities: [label, ...], keyHex } when the signed-in user owns
// the course containing this video, otherwise null.
const loadOwnedVideo = async (req, videoId) => {
  if (!req.user) return null;

  const cacheKey = `${req.user.data}|${videoId}`;
  const cached = readOwnershipCache(cacheKey);
  if (cached) return cached;

  const connect = await connectDB();
  if (!connect) {
    const dbError = new Error("Database unavailable");
    dbError.code = "DB_UNAVAILABLE";
    throw dbError;
  }

  const userDoc = await User.findOne(
    { email: req.user.data },
    "courses",
  ).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!userDoc) return null;

  const course = await Course.findOne({
    "chapters.videos.videoId": videoId,
  })
    .select("+chapters.videos.keyHex")
    .maxTimeMS(QUERY_TIMEOUT_MS);
  if (!course) return null;

  const ownsThisCourse = userDoc.courses.some(
    (id) => id.toString() === course._id.toString(),
  );
  if (!ownsThisCourse) return null;

  for (const chapter of course.chapters) {
    const video = chapter.videos.find((v) => v.videoId === videoId);
    if (video) {
      const owned = {
        qualities: video.qualities.map((q) => q.label),
        keyHex: video.keyHex,
      };
      writeOwnershipCache(cacheKey, owned);
      return owned;
    }
  }
  return null;
};

const noStore = (res) => res.set("Cache-Control", "no-store, private");

// Playlists are encoded once with an absolute key URL built from BASE_URL at
// that moment. If the site is later opened on another host (www vs apex, an old
// domain, http), the browser blocks that key request (CSP connect-src 'self')
// or sends it without the login cookie, and playback dies at the key. The key
// is always served by this app for this video, so pin it to a same-origin path
// at serve time. The key URI of any other video is never honoured.
const rewritePlaylist = (buf, prefix, videoId, segmentPrefix) => {
  const keyUri = `/stream/${videoId}/key`;
  return buf
    .toString("utf8")
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        if (/^#EXT-X-(SESSION-)?KEY:/.test(trimmed) && /URI="/.test(line)) {
          return line.replace(/URI="[^"]*"/, `URI="${keyUri}"`);
        }
        return line;
      }
      // Optional CDN: only media segments move; playlists and the key stay here.
      if (segmentPrefix && /\.ts(\?.*)?$/.test(trimmed)) return `${segmentPrefix}${trimmed}`;
      return `${prefix}${trimmed}`;
    })
    .join("\n");
};

const masterPlaylistGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    const { videoId } = req.params;
    const owned = await loadOwnedVideo(req, videoId);
    if (!owned) return res.sendStatus(403);

    const buf = await getPlaylistBuffer(videoObjectKey(videoId, "master.m3u8"));
    const rewritten = rewritePlaylist(buf, `/stream/${videoId}/`, videoId);

    noStore(res).type("application/vnd.apple.mpegurl").send(rewritten);
  } catch (error) {
    return failStream(res, "masterPlaylistGET", error);
  }
};

const qualityPlaylistGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    const { videoId, quality } = req.params;
    if (!QUALITY_LABEL_RE.test(quality)) return res.sendStatus(400);

    const owned = await loadOwnedVideo(req, videoId);
    if (!owned) return res.sendStatus(403);

    if (!owned.qualities.includes(quality)) return res.sendStatus(404);

    const buf = await getPlaylistBuffer(
      videoObjectKey(videoId, `${quality}/playlist.m3u8`),
    );
    const publicBase = getConfig().r2.publicBaseUrl;
    const segmentPrefix = publicBase
      ? `${publicBase}/${videoObjectKey(videoId, `${quality}/`)}`
      : undefined;
    const rewritten = rewritePlaylist(buf, `/stream/${videoId}/${quality}/`, videoId, segmentPrefix);

    noStore(res).type("application/vnd.apple.mpegurl").send(rewritten);
  } catch (error) {
    return failStream(res, "qualityPlaylistGET", error);
  }
};

const segmentGET = async (req, res) => {
  try {
    const { videoId, quality, segment } = req.params;
    if (!QUALITY_LABEL_RE.test(quality) || !SEGMENT_NAME_RE.test(segment)) {
      return res.sendStatus(400);
    }

    const owned = await loadOwnedVideo(req, videoId);
    if (!owned) return res.sendStatus(403);

    if (!owned.qualities.includes(quality)) return res.sendStatus(404);

    const { stream, contentLength } = await getObjectStream(
      videoObjectKey(videoId, `${quality}/${segment}`),
    );

    noStore(res).type("video/mp2t");
    if (contentLength != null) res.set("Content-Length", String(contentLength));

    pipeline(stream, res, (err) => {
      if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") {
        console.error("segment stream error:", err);
      }
    });
  } catch (error) {
    return failStream(res, "segmentGET", error);
  }
};

const keyGET = async (req, res) => {
  try {
    stripConditionalHeaders(req);
    const { videoId } = req.params;
    const owned = await loadOwnedVideo(req, videoId);
    if (!owned) return res.sendStatus(403);

    noStore(res)
      .type("application/octet-stream")
      .send(Buffer.from(owned.keyHex, "hex"));
  } catch (error) {
    return failStream(res, "keyGET", error);
  }
};

module.exports = { masterPlaylistGET, qualityPlaylistGET, segmentGET, keyGET, rewritePlaylist };
