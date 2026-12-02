const User = require("../models/user.js");
const Course = require("../models/course.js");
const connectDB = require("./db.js");
const { TtlCache } = require("./ttlCache.js");
const { getConfig } = require("../config");

const QUERY_TIMEOUT_MS = 8000;
let cache = null;
const store = () => (cache = cache || new TtlCache({ ttlMs: getConfig().cache.ownershipTtlMs, maxEntries: 5000 }));

/** Thrown when the database cannot answer; callers map it to 503 (never to "allowed"). */
const dbUnavailable = () => Object.assign(new Error("Database unavailable"), { code: "DB_UNAVAILABLE" });

/**
 * "Does this user own the course containing this video?" - asked for every playlist,
 * key and segment. Only positive answers are cached. Session validity is checked
 * separately on every request; admin enrolment changes call invalidate() so removal
 * takes effect immediately on this instance.
 * @returns {Promise<{qualities: string[], keyHex: string}|null>}
 */
const loadOwnedVideo = async (email, videoId) => {
  const cacheKey = `${email}|${videoId}`;
  const cached = store().get(cacheKey);
  if (cached) return cached;

  if (!(await connectDB())) throw dbUnavailable();
  const userDoc = await User.findOne({ email }, "courses").lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!userDoc) return null;
  const course = await Course.findOne({ "chapters.videos.videoId": videoId })
    .select("+chapters.videos.keyHex")
    .lean()
    .maxTimeMS(QUERY_TIMEOUT_MS);
  if (!course || !userDoc.courses.some((id) => id.toString() === course._id.toString())) return null;

  for (const chapter of course.chapters) {
    const video = chapter.videos.find((v) => v.videoId === videoId);
    if (video) {
      const owned = { qualities: video.qualities.map((q) => q.label), keyHex: video.keyHex };
      store().set(cacheKey, owned);
      return owned;
    }
  }
  return null;
};

const invalidate = () => store().clear();
const resetForTests = () => {
  cache = null;
};

module.exports = { loadOwnedVideo, invalidate, resetForTests, dbUnavailable };
