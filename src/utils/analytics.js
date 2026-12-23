/**
 * Writes the numbers behind the analytics pages.
 *
 * Deliberately small: sums per person per day, one progress record per lecture, downloads,
 * sign-ins and admin changes. No clicks, no keystrokes, no page-by-page trail.
 *
 * Nothing here may slow down or break a request: every write runs in the background and a
 * failure is only logged.
 */
const ActivityDay = require("../models/activityDay.js");
const LectureProgress = require("../models/lectureProgress.js");
const FileDownload = require("../models/fileDownload.js");
const SignIn = require("../models/signIn.js");
const AdminAction = require("../models/adminAction.js");
const User = require("../models/user.js");
const logger = require("./logger.js");

const PARTS = 50; // a lecture is measured in fiftieths
const SEEN = 0.5; // a part counts as watched once half of it played
const COMPLETE = 0.9; // and a lecture once nine tenths of its parts did
const MAX_REPORT_SECONDS = 150; // one player report covers about 30 s (60 s at double speed)
const REPEAT_WINDOW_MS = 60 * 1000; // a retried first piece is not a second download

// Baghdad has no daylight saving, so a fixed offset is exact.
const OFFSET_MS = 3 * 60 * 60 * 1000;
const dayOf = (date = new Date()) => new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 10);

const running = new Set();
const background = (label, work) => {
  const job = Promise.resolve()
    .then(work)
    .catch((err) => logger.warn("analytics.failed", { label, err }))
    .finally(() => running.delete(job));
  running.add(job);
  return job;
};
/** Waits for the writes in progress (tests, shutdown). */
const idle = async () => {
  while (running.size) await Promise.all([...running]);
};

/** Two requests can try to create the same line at once; the second one then updates it. */
const upsert = async (write) => {
  try {
    return await write();
  } catch (error) {
    if (error.code !== 11000) throw error;
    return write();
  }
};

const bumpDay = ({ userId = null, courseId = null }, inc) =>
  upsert(() =>
    ActivityDay.updateOne(
      { day: dayOf(), userId, courseId },
      { ...(inc ? { $inc: inc } : {}), $setOnInsert: { at: new Date() } },
      { upsert: true },
    ),
  );

/* ---------- who is here ---------- */
const people = new Map(); // email -> user id, so a page view costs no query
const presentToday = new Set(); // "day:email" already written

const userIdOf = async (email) => {
  if (!people.has(email)) {
    const user = await User.findOne({ email }, "_id").lean();
    if (!user) return null;
    if (people.size > 5000) people.clear();
    people.set(email, user._id);
  }
  return people.get(email);
};

/** A signed-in student opened a page: they count as active today. Written once a day. */
const present = (viewer) => {
  if (!viewer || viewer.admin) return null;
  const key = `${dayOf()}:${viewer.data}`;
  if (presentToday.has(key)) return null;
  if (presentToday.size > 20000) presentToday.clear();
  presentToday.add(key);
  return background("present", async () => {
    const userId = await userIdOf(viewer.data);
    if (userId) await bumpDay({ userId });
  });
};

/** A course page was opened, by a student or a visitor. */
const courseViewed = (viewer, courseId) => {
  if (viewer && viewer.admin) return null;
  return background("courseViewed", async () => {
    const userId = viewer ? await userIdOf(viewer.data) : null;
    await bumpDay({ userId, courseId }, { courseViews: 1 });
  });
};

/* ---------- watching ---------- */
const partLength = (duration) => duration / PARTS;
const coverage = (progress) => {
  const length = partLength(progress.duration || 0);
  if (!length) return 0;
  const parts = progress.b || {};
  let seen = 0;
  for (let i = 0; i < PARTS; i++) if ((parts[i] || 0) >= length * SEEN) seen++;
  return seen / PARTS;
};

/** The player's report, cut down to what can be true: ordered, inside the lecture, capped. */
const cleanRanges = (ranges, duration) => {
  const clean = [];
  let total = 0;
  for (const range of ranges.slice(0, 50)) {
    if (!Array.isArray(range) || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) continue;
    const from = Math.min(Math.max(range[0], 0), duration);
    const to = Math.min(Math.max(range[1], 0), duration, from + (MAX_REPORT_SECONDS - total));
    if (to <= from) continue;
    clean.push([from, to]);
    total += to - from;
    if (total >= MAX_REPORT_SECONDS) break;
  }
  return { clean, total };
};

/** What one player report adds: seconds in total and per part of the lecture. */
const watched = ({ userId, courseId, lectureId, ranges, duration, start }) => {
  const { clean, total } = cleanRanges(ranges, duration);
  if (!total && !start) return null;
  return background("watched", async () => {
    const inc = { watchSeconds: Math.round(total) };
    if (start) inc.views = 1;
    const length = partLength(duration);
    for (const [from, to] of clean) {
      for (let i = Math.floor(from / length); i < PARTS && i * length < to; i++) {
        const seconds = Math.min(to, (i + 1) * length) - Math.max(from, i * length);
        if (seconds > 0) inc[`b.${i}`] = Math.round(((inc[`b.${i}`] || 0) + seconds) * 10) / 10;
      }
    }
    const now = new Date();
    const progress = await upsert(() =>
      LectureProgress.findOneAndUpdate(
        { userId, lectureId },
        { $inc: inc, $set: { courseId, duration, lastAt: now }, $setOnInsert: { firstAt: now } },
        { upsert: true, new: true },
      ).lean(),
    );
    if (!progress.completedAt && coverage(progress) >= COMPLETE) {
      await LectureProgress.updateOne({ userId, lectureId }, { $set: { completedAt: now } });
    }
    await bumpDay({ userId, courseId }, { watchSeconds: Math.round(total), ...(start ? { lectureViews: 1 } : {}) });
  });
};

/* ---------- files and sign-ins ---------- */
const downloaded = (viewer, doc) => {
  if (!viewer || viewer.admin) return null;
  return background("downloaded", async () => {
    const userId = await userIdOf(viewer.data);
    if (!userId) return;
    const now = new Date();
    const existing = await FileDownload.findOne({ userId, documentId: doc._id }, "lastAt").lean();
    if (existing && now - new Date(existing.lastAt) < REPEAT_WINDOW_MS) return;
    await upsert(() =>
      FileDownload.updateOne(
        { userId, documentId: doc._id },
        { $inc: { count: 1 }, $set: { courseId: doc.courseId, title: doc.title, lastAt: now }, $setOnInsert: { firstAt: now } },
        { upsert: true },
      ),
    );
    await bumpDay({ userId, courseId: doc.courseId }, { downloads: 1 });
  });
};

const signedIn = (user, { ip, userAgent }) =>
  background("signedIn", () => SignIn.create({ userId: user._id, at: new Date(), ip, userAgent: String(userAgent || "").slice(0, 400) }));

/* ---------- admin changes ---------- */
/** `email` is the acting admin's; `target` a title or name as it is now. */
const adminDid = (email, action, { target = "", courseId = null, targetId } = {}) =>
  background("adminDid", async () => {
    const admin = await User.findOne({ email }, "userName userId").lean();
    await AdminAction.create({
      adminName: (admin && admin.userName) || "?",
      adminNumber: admin && admin.userId,
      action,
      target: String(target || "").slice(0, 260),
      courseId: courseId || null,
      ...(targetId ? { targetId } : {}),
      at: new Date(),
    });
  });

/* ---------- deletions ---------- */
/** An erased account: a new one with the same e-mail must not inherit the old id. */
const forget = (email) => {
  people.delete(email);
  for (const key of presentToday) if (key.endsWith(`:${email}`)) presentToday.delete(key);
};

const purgeCourse = (courseId) =>
  background("purgeCourse", () =>
    Promise.all([ActivityDay.deleteMany({ courseId }), LectureProgress.deleteMany({ courseId }), FileDownload.deleteMany({ courseId })]),
  );
const purgeLecture = (lectureId) => background("purgeLecture", () => LectureProgress.deleteMany({ lectureId }));

module.exports = {
  forget,
  PARTS,
  SEEN,
  dayOf,
  coverage,
  partLength,
  present,
  courseViewed,
  watched,
  downloaded,
  signedIn,
  adminDid,
  purgeCourse,
  purgeLecture,
  idle,
  _reset: () => {
    people.clear();
    presentToday.clear();
  },
};
