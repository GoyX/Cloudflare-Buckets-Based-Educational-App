/**
 * Notifications: who gets told what, the notification center, and push delivery.
 *
 * Events
 *   files    a document became available to a course's students (uploaded, replaced,
 *            published or unlocked)
 *   lecture  a lecture was added to a course
 *   status   an admin published or changed the platform notice
 *   support  an admin resolved or reopened someone's support ticket
 *
 * Nothing here ever makes the admin's request wait or fail: events are queued and
 * handled afterwards. Whoever caused an event is not notified about it.
 */
const mongoose = require("mongoose");
const Notification = require("../models/notification.js");
const PushSubscription = require("../models/pushSubscription.js");
const CourseDocument = require("../models/courseDocument.js");
const Course = require("../models/course.js");
const User = require("../models/user.js");
const SessionGroup = require("../models/session.js");
const webPush = require("./webPush.js");
const logger = require("./logger.js");
const { HttpError } = require("./httpError.js");
const { evaluate, COURSE_POLICY_FIELDS } = require("./documentPolicy.js");

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const CHUNK = 500;
const PARALLEL_SENDS = 8;
const MAX_DEVICES = 10;
const PAGE_SIZE = 50;
const ANNOUNCE = ["new", "updated"];
// Files are usually uploaded several at a time: wait for a quiet moment, then tell once.
const MAX_WAIT_MS = 2 * 60 * 1000;
const quietMs = () => {
  const value = Number(process.env.NOTIFY_DELAY_MS);
  return Number.isFinite(value) && value >= 0 && process.env.NOTIFY_DELAY_MS !== "" ? value : 20 * 1000;
};

// ---------------------------------------------------------------- wording
/** Arabic nouns change with the number: 1, 2, 3-10 and 11+. */
const counted = (n, forms) => {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  return `${n} ${n % 100 >= 3 && n % 100 <= 10 ? forms.few : forms.many}`;
};
const FILES = { one: "ملف جديد", two: "ملفان جديدان", few: "ملفات جديدة", many: "ملفاً جديداً" };
const LECTURES = { one: "محاضرة جديدة", two: "محاضرتان جديدتان", few: "محاضرات جديدة", many: "محاضرة جديدة" };

const describe = (n) => {
  switch (n.kind) {
    case "files":
      return {
        title: n.subject || "ملفات الدورة",
        body: n.count > 1 ? `${counted(n.count, FILES)}، آخرها: ${n.detail}` : `${n.updated ? "تحديث ملف" : "ملف جديد"}: ${n.detail}`,
      };
    case "lecture":
      return {
        title: n.subject || "محاضرات الدورة",
        body: n.count > 1 ? `${counted(n.count, LECTURES)}، آخرها: ${n.detail}` : `محاضرة جديدة: ${n.detail}`,
      };
    case "status":
      return { title: "إعلان من OHS Academy", body: n.detail };
    default:
      return { title: "الدعم الفني", body: n.detail };
  }
};

// ---------------------------------------------------------------- queue
// Database writes run one after another, so two events of one group cannot race.
// Push sends happen beside the queue: a slow push service holds nothing up.
let queue = Promise.resolve();
const sending = new Set();

const enqueue = (label, job) => {
  queue = queue.then(job).catch((err) => logger.warn("notifications.failed", { job: label, err }));
  return queue;
};

const inBackground = (label, job) => {
  const task = job().catch((err) => logger.warn("notifications.failed", { job: label, err }));
  sending.add(task);
  task.finally(() => sending.delete(task));
};

// ---------------------------------------------------------------- audience
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const userIdOf = async (email) => {
  if (!email) return null;
  const user = await User.findOne({ email }, "_id").lean();
  return user ? String(user._id) : null;
};

const audience = async (filter, actorEmail) => {
  const [users, actor] = await Promise.all([User.find({ ...filter, verified: true }, "_id").lean(), userIdOf(actorEmail)]);
  return users.map((u) => String(u._id)).filter((id) => id !== actor);
};

// ---------------------------------------------------------------- push
const liveSessions = async (userIds) => {
  const groups = await SessionGroup.find({ userId: { $in: userIds } }, "sessions.sessionId").lean();
  return new Set(groups.flatMap((g) => (g.sessions || []).map((s) => s.sessionId)));
};

const hostOf = (endpoint) => {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return "?";
  }
};

const sendOne = async (subscription, message) => {
  try {
    const result = await webPush.send(subscription, message);
    if (result === "gone") await PushSubscription.deleteOne({ _id: subscription._id });
    return result === "sent";
  } catch (error) {
    // The endpoint is a capability URL: log its host only.
    logger.warn("notifications.push_failed", { host: hostOf(subscription.endpoint), status: error.pushStatus, reason: String(error.message).slice(0, 200) });
    return false;
  }
};

const inParallel = async (items, size, worker) => {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await worker(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
};

/** Push the unread line of one group to every signed-in device of these users. */
const pushTo = async (userIds, groupKey) => {
  for (const ids of chunks(userIds, CHUNK)) {
    const subscriptions = await PushSubscription.find({ userId: { $in: ids } }).lean();
    if (!subscriptions.length) continue;
    const owners = [...new Set(subscriptions.map((s) => String(s.userId)))];

    // Signed out, revoked or replaced by a sign-in elsewhere: that device hears nothing.
    const live = await liveSessions(owners);
    const stale = subscriptions.filter((s) => !live.has(s.sessionId));
    if (stale.length) await PushSubscription.deleteMany({ _id: { $in: stale.map((s) => s._id) } });

    const unread = await Notification.find({ userId: { $in: owners }, unread: true }).lean();
    const lines = new Map();
    const totals = new Map();
    for (const n of unread) {
      const key = String(n.userId);
      totals.set(key, (totals.get(key) || 0) + 1);
      if (n.groupKey === groupKey) lines.set(key, n);
    }

    const jobs = subscriptions.filter((s) => live.has(s.sessionId) && lines.has(String(s.userId)));
    let accepted = 0;
    await inParallel(jobs, PARALLEL_SENDS, async (subscription) => {
      const line = lines.get(String(subscription.userId));
      const sent = await sendOne(subscription, {
        ...describe(line),
        tag: groupKey,
        url: `/notifications/${line._id}/open`,
        unread: totals.get(String(subscription.userId)),
      });
      if (sent) accepted++;
    });
    if (jobs.length) logger.info("notifications.push", { devices: jobs.length, accepted });
  }
};

// ---------------------------------------------------------------- writing
const onlyDuplicates = (error) => {
  const errors = error.writeErrors || [error];
  if (!errors.every((e) => (e.code || (e.err && e.err.code)) === 11000)) throw error;
};

/**
 * Add `add` events to each user's unread line for this group (creating it if needed).
 * `mixedUrl` is where a line leads once it covers things in more than one place.
 */
const record = async (userIds, { kind, groupKey, courseId = null, subject = "", detail = "", url, mixedUrl, updated = false, add = 1 }) => {
  if (!userIds.length) return;
  const now = new Date();
  const fields = {
    subject: String(subject).slice(0, 260),
    detail: String(detail).slice(0, 500),
    updated,
    at: now,
    expiresAt: new Date(now.getTime() + RETENTION_MS),
  };
  for (const ids of chunks(userIds, CHUNK)) {
    const open = await Notification.find({ userId: { $in: ids }, groupKey, unread: true }, "userId").lean();
    const have = new Set(open.map((n) => String(n.userId)));
    if (have.size) {
      const theirs = { userId: { $in: [...have] }, groupKey, unread: true };
      if (mixedUrl) await Notification.updateMany({ ...theirs, url: { $ne: url } }, { $set: { url: mixedUrl } });
      await Notification.updateMany(theirs, { $set: mixedUrl ? fields : { ...fields, url }, $inc: { count: add } });
    }
    const fresh = ids.filter((id) => !have.has(id));
    if (fresh.length) {
      const rows = fresh.map((userId) => ({ ...fields, url, userId, kind, groupKey, courseId, count: add, unread: true }));
      await Notification.insertMany(rows, { ordered: false }).catch(onlyDuplicates);
    }
  }
  inBackground("push", () => pushTo(userIds, groupKey));
};

// ---------------------------------------------------------------- events
/**
 * Tell students about documents that are waiting to be announced AND can now be
 * downloaded. Hidden or locked ones keep waiting, so publishing or unlocking them
 * later announces them; the flag lives in the database, so a restart loses nothing.
 */
const announceDocuments = async (courseId, actorEmail) => {
  const course = await Course.findById(courseId, `title ${COURSE_POLICY_FIELDS}`).lean();
  if (!course) return;
  const waiting = await CourseDocument.find({ courseId, status: "ready", published: true, announce: { $in: ANNOUNCE } }).lean();
  const claimed = [];
  for (const doc of waiting) {
    if (!evaluate({ doc, course, isEnrolled: true }).downloadable) continue;
    // Claimed one at a time, so two server instances cannot both announce a file.
    const won = await CourseDocument.findOneAndUpdate({ _id: doc._id, announce: doc.announce }, { $unset: { announce: 1 } }).lean();
    if (won) claimed.push(doc);
  }
  if (!claimed.length) return;

  const newest = claimed.reduce((a, b) => (new Date(b.updatedAt) >= new Date(a.updatedAt) ? b : a));
  const oneLecture = claimed.every((d) => d.videoId && String(d.videoId) === String(claimed[0].videoId));
  await record(await audience({ courses: course._id }, actorEmail), {
    kind: "files",
    groupKey: `files:${course._id}`,
    courseId: course._id,
    subject: course.title,
    detail: newest.title,
    updated: newest.announce === "updated",
    url: oneLecture ? `/watch/${course._id}/${claimed[0].videoId}` : `/course/${course._id}`,
    mixedUrl: `/course/${course._id}`,
    add: claimed.length,
  });
};

const waitingCourses = new Map(); // courseId -> { timer, since, actor }

const flushDocuments = (courseId) => {
  const entry = waitingCourses.get(courseId);
  if (!entry) return queue;
  clearTimeout(entry.timer);
  waitingCourses.delete(courseId);
  return enqueue("files", () => announceDocuments(courseId, entry.actor));
};

/** Call after anything that may have made documents of a course available. */
const documentsChanged = (courseId, actorEmail) => {
  const key = String(courseId);
  const entry = waitingCourses.get(key) || { since: Date.now() };
  clearTimeout(entry.timer);
  entry.actor = actorEmail || entry.actor;
  const delay = Math.max(0, Math.min(quietMs(), entry.since + MAX_WAIT_MS - Date.now()));
  entry.timer = setTimeout(() => flushDocuments(key), delay);
  if (entry.timer.unref) entry.timer.unref();
  waitingCourses.set(key, entry);
};

/** At startup: announce what a restart interrupted. */
const announcePending = () =>
  enqueue("pending", async () => {
    const docs = await CourseDocument.find({ status: "ready", announce: { $in: ANNOUNCE } }, "courseId").lean();
    for (const courseId of new Set(docs.map((d) => String(d.courseId)))) await announceDocuments(courseId);
  });

const lectureAdded = ({ courseId, videoId, title, actorEmail }) =>
  enqueue("lecture", async () => {
    const course = await Course.findById(courseId, "title").lean();
    if (!course) return;
    await record(await audience({ courses: course._id }, actorEmail), {
      kind: "lecture",
      groupKey: `lecture:${course._id}`,
      courseId: course._id,
      subject: course.title,
      detail: title,
      url: `/watch/${course._id}/${videoId}`,
    });
  });

const statusPublished = ({ message, actorEmail }) =>
  enqueue("status", async () => {
    await record(await audience({}, actorEmail), { kind: "status", groupKey: "status", detail: message, url: "/" });
  });

const ticketUpdated = ({ ticket, resolved }) =>
  enqueue("support", async () => {
    if (!ticket || !ticket.sender) return; // sent by a visitor who was not signed in
    const what = String(ticket.issueLabel || "").slice(0, 200);
    await record([String(ticket.sender)], {
      kind: "support",
      groupKey: `support:${ticket._id}`,
      detail: resolved ? `تم حل المشكلة التي أبلغت عنها: ${what}` : `أُعيد فتح بلاغك: ${what}`,
      url: "/notifications",
    });
  });

const courseDeleted = (courseId) => {
  const entry = waitingCourses.get(String(courseId));
  if (entry) clearTimeout(entry.timer);
  waitingCourses.delete(String(courseId));
  return enqueue("course-deleted", () => Notification.deleteMany({ courseId }));
};

/** Finishes everything queued or waiting (shutdown and tests). */
const idle = async () => {
  for (const courseId of [...waitingCourses.keys()]) flushDocuments(courseId);
  await queue;
  while (sending.size) await Promise.all([...sending]);
};

// ---------------------------------------------------------------- the center
const list = async (userId) => {
  const rows = await Notification.find({ userId }).sort({ at: -1 }).limit(PAGE_SIZE).lean();
  return rows.map((n) => ({ id: String(n._id), kind: n.kind, unread: !!n.unread, at: n.at, ...describe(n) }));
};

const unreadCount = (userId) => Notification.countDocuments({ userId, unread: true });

/** Marks one as read and returns where it leads (always a path on this site). */
const open = async (userId, id) => {
  if (!mongoose.isValidObjectId(id)) return null;
  const n = await Notification.findOneAndUpdate({ _id: id, userId }, { $set: { unread: false, readAt: new Date() } }).lean();
  if (!n) return null;
  return /^\/(?![/\\])/.test(n.url || "") ? n.url : "/notifications";
};

const readAll = (userId) => Notification.updateMany({ userId, unread: true }, { $set: { unread: false, readAt: new Date() } });

// ---------------------------------------------------------------- devices
const subscribe = async ({ userId, sessionId, subscription, userAgent }) => {
  const endpoint = subscription && subscription.endpoint;
  const keys = subscription && subscription.keys;
  if (!webPush.isAllowedEndpoint(endpoint) || !webPush.areValidKeys(keys)) {
    throw new HttpError(400, "هذا المتصفح غير مدعوم للإشعارات");
  }
  await PushSubscription.updateOne(
    { endpoint },
    { $set: { p256dh: keys.p256dh, auth: keys.auth, userId, sessionId, userAgent: String(userAgent || "").slice(0, 400) } },
    { upsert: true },
  );
  const mine = await PushSubscription.find({ userId }, "_id").sort({ updatedAt: -1 }).lean();
  if (mine.length > MAX_DEVICES) await PushSubscription.deleteMany({ _id: { $in: mine.slice(MAX_DEVICES).map((s) => s._id) } });
};

const unsubscribe = async (userId, endpoint) => {
  if (typeof endpoint === "string") await PushSubscription.deleteOne({ endpoint, userId });
};

const forgetSession = (sessionId) => (sessionId ? PushSubscription.deleteMany({ sessionId }) : Promise.resolve());

/** "Send me a test": to the asking device only. */
const sendTest = async (userId, endpoint) => {
  const subscription = typeof endpoint === "string" ? await PushSubscription.findOne({ endpoint, userId }).lean() : null;
  if (!subscription) return false;
  const sent = await sendOne(subscription, {
    title: "OHS Academy",
    body: "الإشعارات تعمل على هذا الجهاز ✓",
    tag: "test",
    url: "/notifications",
  });
  // Which push service (never the full address): the first thing to know when a device stays silent.
  logger.info("notifications.test", { service: hostOf(subscription.endpoint), sent });
  return sent;
};

module.exports = {
  describe,
  userIdOf,
  documentsChanged,
  announcePending,
  lectureAdded,
  statusPublished,
  ticketUpdated,
  courseDeleted,
  idle,
  list,
  unreadCount,
  open,
  readAll,
  subscribe,
  unsubscribe,
  forgetSession,
  sendTest,
};
