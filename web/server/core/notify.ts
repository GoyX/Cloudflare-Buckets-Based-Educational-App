/**
 * Notifications: who is told what, the list in the app, and the push messages. Events of one sort are folded
 * into the reader's unread line, so ten new files are one line. Whoever caused an event is not told about it.
 */
import { text } from "@/text";
import { count, fill } from "@/text/fill";
import { type FileRecord, type Notice, type ObjectId, c, isDuplicate, isId, oid, same } from "./db";
import { evaluate } from "./files-policy";
import { soon } from "./later";
import { connected, tell } from "./live";
import { background, log } from "./log";
import { areKeys, isPushService, sendAll } from "./push";
import { type Ctx, type Group, type Me, inGroup, must } from "./session";
import { isQuiet, wants } from "./preferences";
import { settings, siteIcon } from "./site";

const RETENTION_MS = 90 * 86_400_000;
const CHUNK = 500;
const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

export const describe = (n: Pick<Notice, "kind" | "subject" | "detail" | "count" | "updated">, lang: "ar" | "en") => {
  const t = text(lang).notices;
  const latest = (one: string, many: { one: string; two: string; few: string; many: string }) => (n.count > 1 ? fill(t.latest, { count: count(n.count, many), detail: n.detail }) : fill(one, { detail: n.detail }));
  if (n.kind === "files") return { title: n.subject || t.filesTitle, body: latest(n.updated ? t.fileUpdated : t.fileNew, t.files) };
  if (n.kind === "lecture") return { title: n.subject || t.lecturesTitle, body: latest(t.lectureNew, t.lectures) };
  if (n.kind === "status") return { title: t.statusTitle, body: n.detail };
  // Both languages are kept in the line: the reader may change theirs.
  if (n.kind === "news") return { title: t.newsTitle, body: (lang === "en" && n.detail) || n.subject };
  if (n.kind === "chat") return { title: n.subject, body: count(n.count, t.chat) };
  if (n.kind === "payment") return { title: n.subject || t.paymentTitle, body: n.updated ? t.paymentActive : t.paymentDeclined };
  // Support lines written by today's app are already a full sentence.
  return { title: t.supportTitle, body: n.detail };
};

/**
 * What a phone shows: only what happened, in one line. No course and no app name; the logo goes beside it.
 * A sentence someone wrote can be long, and a title is cut off, so it goes under a word or two.
 */
const alert = (line: Notice, lang: "ar" | "en") => {
  const { title, body } = describe(line, lang);
  if (line.kind === "status") return { title: text(lang).notices.statusAlert, body };
  if (line.kind === "support") return { title, body };
  return { title: body, body: "" };
};

/** The unread line of one group, to every signed-in device of these people. */
const pushTo = async (userIds: string[], groupKey: string) => {
  if (!(await settings()).pushOpen) return; // the list in the app goes on
  const icon = await siteIcon().catch(() => null);
  const [devices, groups, notices, users] = await Promise.all([c("pushsubscriptions"), c("sessiongroups"), c("notifications"), c("users")]);
  for (const ids of chunks(userIds.map(oid))) {
    const subscriptions = await devices.find({ userId: { $in: ids } }).toArray();
    if (!subscriptions.length) continue;
    const owners = [...new Set(subscriptions.map((s) => String(s.userId)))].map(oid);
    const [sessions, unread, people] = await Promise.all([
      groups.find({ userId: { $in: owners } }, { projection: { "sessions.sessionId": 1 } }).toArray(),
      notices.find({ userId: { $in: owners }, unread: true }).toArray(),
      users.find({ _id: { $in: owners } }, { projection: { lang: 1, quiet: 1 } }).toArray(),
    ]);
    // Signed out, or replaced by a sign-in elsewhere: that device hears nothing more.
    const live = new Set(sessions.flatMap((g) => g.sessions.map((s) => s.sessionId)));
    const stale = subscriptions.filter((s) => !live.has(s.sessionId));
    if (stale.length) await devices.deleteMany({ _id: { $in: stale.map((s) => s._id) } });
    const mine = new Map(owners.map((id) => [String(id), unread.filter((n) => same(n.userId, id))]));
    const jobs = subscriptions.filter((s) => live.has(s.sessionId)).flatMap((device) => {
      const lines = mine.get(String(device.userId)) ?? [];
      const line = lines.find((n) => n.groupKey === groupKey);
      const person = people.find((p) => same(p._id, device.userId));
      if (!line || !wants(person, line.kind) || isQuiet(person)) return [];
      const lang = person?.lang === "en" ? "en" : "ar";
      return [{ id: device._id, to: { endpoint: device.endpoint, p256dh: device.p256dh, auth: device.auth }, message: { ...alert(line, lang), tag: groupKey, url: `/notifications/${line._id}/open`, unread: lines.length, lang, ...(icon ? { icon: `/site-icon/${icon}-192.png` } : {}) } }];
    });
    const results = await sendAll(jobs.map(({ to, message }) => ({ to, message })));
    const dead = jobs.filter((_, i) => results[i] === "gone").map((job) => job.id);
    if (dead.length) await devices.deleteMany({ _id: { $in: dead } });
    const accepted = results.filter((r) => r === "sent").length;
    log.info("push.sent", { devices: subscriptions.length - stale.length, accepted });
  }
};

interface Event { kind: Notice["kind"]; groupKey: string; courseId?: ObjectId | null; subject?: string; detail?: string; url: string; mixedUrl?: string; updated?: boolean; add?: number }
const record = async (userIds: string[], { kind, groupKey, courseId = null, subject = "", detail = "", url, mixedUrl, updated = false, add = 1 }: Event) => {
  if (!userIds.length) return;
  const notices = await c("notifications");
  const now = new Date();
  const fields = { subject: subject.slice(0, 260), detail: detail.slice(0, 500), updated, at: now, expiresAt: new Date(now.getTime() + RETENTION_MS), updatedAt: now };
  for (const ids of chunks(userIds)) {
    const open = await notices.find({ userId: { $in: ids.map(oid) }, groupKey, unread: true }, { projection: { userId: 1 } }).toArray();
    const have = new Set(open.map((n) => String(n.userId)));
    if (have.size) {
      const theirs = { userId: { $in: [...have].map(oid) }, groupKey, unread: true };
      if (mixedUrl) await notices.updateMany({ ...theirs, url: { $ne: url } }, { $set: { url: mixedUrl } });
      await notices.updateMany(theirs, { $set: mixedUrl ? fields : { ...fields, url }, $inc: { count: add } });
    }
    const fresh = ids.filter((id) => !have.has(id));
    if (!fresh.length) continue;
    try {
      await notices.insertMany(fresh.map((id) => ({ ...fields, url, userId: oid(id), kind, groupKey, courseId, count: add, unread: true, createdAt: now, __v: 0 }) as never), { ordered: false });
    } catch (error) {
      if (!isDuplicate(error)) throw error; // the same event from two servers at once
    }
  }
  background("badges", () => tellUnread(userIds, kind));
  background("push", () => pushTo(userIds, groupKey));
};
/** The number on the bell, for those of these people who have the app open. `about` says which sort of event it was. */
export const tellUnread = async (userIds?: string[], about?: string) => {
  const ids = connected(userIds);
  for (const some of chunks(ids)) {
    const rows = await (await c("notifications")).aggregate([{ $match: { userId: { $in: some.map(oid) }, unread: true } }, { $group: { _id: "$userId", n: { $sum: 1 } } }]).toArray();
    const by = new Map(rows.map((row) => [String(row._id), Math.min(99, row.n as number)]));
    for (const id of some) tell((who) => who.id === id, { t: "pulse", count: by.get(id) ?? 0, ...(about ? { about } : {}) });
  }
};
const audience = async (filter: object, except?: ObjectId) => (await (await c("users")).find({ ...filter, verified: true }, { projection: { _id: 1 } }).toArray()).map((u) => String(u._id)).filter((id) => id !== String(except));

/**
 * Files wait in the database until they can be downloaded AND nobody has touched them for a moment, so an
 * upload of ten files is told once, and a restart loses nothing. Called by the housekeeping below.
 */
const QUIET_MS = 20_000;
export const announceFiles = async (quietMs = QUIET_MS) => {
  const files = await c("coursedocuments");
  const waiting = await files.find({ status: "ready", published: true, announce: { $in: ["new", "updated"] } }).sort({ updatedAt: -1 }).limit(500).toArray();
  const byCourse = new Map<string, FileRecord[]>();
  for (const file of waiting) byCourse.set(String(file.courseId), [...(byCourse.get(String(file.courseId)) ?? []), file]);
  let busy = false;
  for (const [courseId, all] of byCourse) {
    const age = Date.now() - all[0]!.updatedAt.getTime();
    if (age < quietMs) { busy = true; continue; }
    const course = await (await c("courses")).findOne({ _id: oid(courseId) }, { projection: { "chapters.videos.keyHex": 0 } });
    if (!course) continue;
    const mine: FileRecord[] = [];
    for (const file of all) {
      if (!evaluate({ file, course, enrolled: true }).downloadable) continue;
      if (await files.findOneAndUpdate({ _id: file._id, announce: file.announce }, { $unset: { announce: 1 } })) mine.push(file);
    }
    if (!mine.length) continue;
    const newest = mine[0]!;
    const oneLecture = mine.every((f) => f.videoId && same(f.videoId, newest.videoId));
    await record(await audience({ courses: course._id }, newest.uploadedBy), {
      kind: "files", groupKey: `files:${course._id}`, courseId: course._id, subject: course.title, detail: newest.title, updated: newest.announce === "updated",
      url: oneLecture ? `/watch/${course._id}/${newest.videoId}` : `/course/${course._id}`, mixedUrl: `/course/${course._id}`, add: mine.length,
    });
  }
  return busy;
};
export const filesChanged = () => soon(QUIET_MS + 1000);

export const lectureAdded = async (me: Me, course: { _id: ObjectId; title: string }, lecture: { _id: ObjectId; title: string }) =>
  record(await audience({ courses: course._id }, me._id), { kind: "lecture", groupKey: `lecture:${course._id}`, courseId: course._id, subject: course.title, detail: lecture.title, url: `/watch/${course._id}/${lecture._id}` });
export const statusPublished = async (me: Me, message: string) => record(await audience({}, me._id), { kind: "status", groupKey: "status", detail: message, url: "/" });
/** Whoever joined after the news does not see its window, so they are not told about it. */
export const newsPublished = async (me: Me, group: Group, { id, titleAr, titleEn, at }: { id: string; titleAr: string; titleEn: string; at: Date }) =>
  record(await audience({ $and: [inGroup(group), { createdAt: { $lt: at } }] }, me._id), { kind: "news", groupKey: `news:${group}:${id}`, subject: titleAr, detail: titleEn, url: `/?news=${id}` });
/** `first`: the line of the one announcement there used to be had no id in its name. */
export const newsWithdrawn = async (id: string, groups: readonly Group[], first: boolean) => {
  if (!groups.length) return;
  await (await c("notifications")).deleteMany({ groupKey: { $in: groups.flatMap((g) => [`news:${g}:${id}`, ...(first ? [`news:${g}`] : [])]) } });
  background("badges", () => tellUnread(undefined, "news"));
};
export const ticketUpdated = async (ticket: { _id: unknown; sender?: ObjectId; issueLabel?: string }, resolved: boolean) => {
  if (!ticket.sender) return; // sent by a visitor who was not signed in
  const reader = await (await c("users")).findOne({ _id: ticket.sender }, { projection: { lang: 1 } });
  const t = text(reader?.lang === "en" ? "en" : "ar").notices;
  await record([String(ticket.sender)], { kind: "support", groupKey: `support:${ticket._id}`, detail: fill(resolved ? t.ticketResolved : t.ticketReopened, { issue: (ticket.issueLabel ?? "").slice(0, 200) }), url: "/notifications" });
};
export const paymentAnswered = (userId: ObjectId, course: { _id: ObjectId; title: string }, active: boolean) =>
  record([String(userId)], { kind: "payment", groupKey: `payment:${course._id}`, courseId: course._id, subject: course.title, updated: active, url: active ? `/watch/${course._id}` : `/payment/${course._id}` });
/** Only who wrote, never what: a phone shows this on its locked screen. */
export const chatMessage = (to: string, chatId: string, from: { id: string; name: string }) => record([to], { kind: "chat", groupKey: `chat:${chatId}`, subject: from.name, url: `/admin/chat/${from.id}` });
export const chatRead = async (userId: ObjectId, chatId: string) => { await (await c("notifications")).updateMany({ userId, groupKey: `chat:${chatId}`, unread: true }, { $set: { unread: false, readAt: new Date() } }); await tellUnread([String(userId)]); };
export const courseDeleted = async (courseId: ObjectId) => { await (await c("notifications")).deleteMany({ courseId }); await tellUnread(undefined, "course"); };

export const list = async (ctx: Ctx) => {
  const me = await must(ctx);
  const rows = await (await c("notifications")).find({ userId: me._id }).sort({ at: -1 }).limit(50).toArray();
  return { items: rows.map((n) => ({ id: String(n._id), kind: n.kind, unread: n.unread, at: n.at.toISOString(), ...describe(n, ctx.lang) })) };
};
export const unreadOf = async (me: Me) => (await c("notifications")).countDocuments({ userId: me._id, unread: true }, { limit: 99 });
/** Marks one as read and answers where it leads: always a path of this site. */
export const open = async (ctx: Ctx, id: string) => {
  const me = await must(ctx);
  const row = isId(id) ? await (await c("notifications")).findOneAndUpdate({ _id: oid(id), userId: me._id }, { $set: { unread: false, readAt: new Date() } }) : null;
  if (row) background("badges", () => tellUnread([me.id], "read"));
  return row && /^\/(?![/\\])/.test(row.url) ? row.url : "/notifications";
};
export const readAll = async (ctx: Ctx) => { const me = await must(ctx); await (await c("notifications")).updateMany({ userId: me._id, unread: true }, { $set: { unread: false, readAt: new Date() } }); background("badges", () => tellUnread([me.id], "read")); };

export const subscribe = async (ctx: Ctx, subscription: { endpoint?: unknown; keys?: unknown }) => {
  const me = await must(ctx);
  if (!isPushService(subscription?.endpoint) || !areKeys(subscription.keys)) return false;
  const devices = await c("pushsubscriptions");
  const now = new Date();
  await devices.updateOne({ endpoint: subscription.endpoint }, { $set: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth, userId: me._id, sessionId: me.sessionId, userAgent: ctx.ua.slice(0, 400), updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  const mine = await devices.find({ userId: me._id }, { projection: { _id: 1 } }).sort({ updatedAt: -1 }).toArray();
  if (mine.length > 10) await devices.deleteMany({ _id: { $in: mine.slice(10).map((d) => d._id) } });
  return true;
};
export const unsubscribe = async (ctx: Ctx, endpoint: unknown) => { const me = await must(ctx); if (typeof endpoint === "string") await (await c("pushsubscriptions")).deleteOne({ endpoint, userId: me._id }); };
export const forgetDevice = async (sessionId: string) => { await (await c("pushsubscriptions")).deleteMany({ sessionId }); };
