/**
 * Notifications: who is told what, the list in the app, and the push messages. Events of one sort are folded
 * into the reader's unread line, so ten new files are one line. Whoever caused an event is not told about it.
 */
import { text } from "@/text";
import { count, fill } from "@/text/fill";
import { type FileRecord, type Notice, type ObjectId, c, isDuplicate, isId, oid, same } from "./db";
import { evaluate } from "./files-policy";
import { background, log } from "./log";
import { areKeys, isPushService, sendPush } from "./push";
import { type Ctx, type Me, must } from "./session";
import { isQuiet, wants } from "./preferences";

const RETENTION_MS = 90 * 86_400_000;
const CHUNK = 500;
const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

export const describe = (n: Pick<Notice, "kind" | "subject" | "detail" | "count" | "updated">, lang: "ar" | "en") => {
  const t = text(lang).notices;
  const latest = (one: string, many: { one: string; two: string; few: string; many: string }) => (n.count > 1 ? fill(t.latest, { count: count(n.count, many), detail: n.detail }) : fill(one, { detail: n.detail }));
  if (n.kind === "files") return { title: n.subject || t.filesTitle, body: latest(n.updated ? t.fileUpdated : t.fileNew, t.files) };
  if (n.kind === "lecture") return { title: n.subject || t.lecturesTitle, body: latest(t.lectureNew, t.lectures) };
  if (n.kind === "status") return { title: t.statusTitle, body: n.detail };
  if (n.kind === "payment") return { title: n.subject || t.paymentTitle, body: n.updated ? t.paymentActive : t.paymentDeclined };
  // Support lines written by today's app are already a full sentence.
  return { title: t.supportTitle, body: n.detail };
};

const lanes = async <T>(items: T[], width: number, work: (item: T) => Promise<void>) => { let next = 0; await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => { while (next < items.length) await work(items[next++]!); })); };

/** The unread line of one group, to every signed-in device of these people. */
const pushTo = async (userIds: string[], groupKey: string) => {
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
    let accepted = 0;
    await lanes(subscriptions.filter((s) => live.has(s.sessionId)), 5, async (device) => {
      const mine = unread.filter((n) => same(n.userId, device.userId));
      const line = mine.find((n) => n.groupKey === groupKey);
      const person = people.find((p) => same(p._id, device.userId));
      if (!line || !wants(person, line.kind) || isQuiet(person)) return;
      try {
        const sent = await sendPush(device as never, { ...describe(line, person?.lang === "en" ? "en" : "ar"), tag: groupKey, url: `/notifications/${line._id}/open`, unread: mine.length, lang: person?.lang ?? "ar" } as never);
        if (sent === "gone") await devices.deleteOne({ _id: device._id });
        else accepted++;
      } catch (err) {
        log.warn("push.failed", { host: new URL(device.endpoint).hostname, err });
      }
    });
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
  background("push", () => pushTo(userIds, groupKey));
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
/** The host decides how "a little later" works: a timer on Node, an alarm on Workers. */
let soon: (ms: number) => void = () => {};
export const onSoon = (fn: typeof soon) => { soon = fn; };
export const filesChanged = () => soon(QUIET_MS + 1000);

export const lectureAdded = async (me: Me, course: { _id: ObjectId; title: string }, lecture: { _id: ObjectId; title: string }) =>
  record(await audience({ courses: course._id }, me._id), { kind: "lecture", groupKey: `lecture:${course._id}`, courseId: course._id, subject: course.title, detail: lecture.title, url: `/watch/${course._id}/${lecture._id}` });
export const statusPublished = async (me: Me, message: string) => record(await audience({}, me._id), { kind: "status", groupKey: "status", detail: message, url: "/" });
export const ticketUpdated = async (ticket: { _id: unknown; sender?: ObjectId; issueLabel?: string }, resolved: boolean) => {
  if (!ticket.sender) return; // sent by a visitor who was not signed in
  const reader = await (await c("users")).findOne({ _id: ticket.sender }, { projection: { lang: 1 } });
  const t = text(reader?.lang === "en" ? "en" : "ar").notices;
  await record([String(ticket.sender)], { kind: "support", groupKey: `support:${ticket._id}`, detail: fill(resolved ? t.ticketResolved : t.ticketReopened, { issue: (ticket.issueLabel ?? "").slice(0, 200) }), url: "/notifications" });
};
export const paymentAnswered = (userId: ObjectId, course: { _id: ObjectId; title: string }, active: boolean) =>
  record([String(userId)], { kind: "payment", groupKey: `payment:${course._id}`, courseId: course._id, subject: course.title, updated: active, url: active ? `/watch/${course._id}` : `/payment/${course._id}` });
export const courseDeleted = async (courseId: ObjectId) => { await (await c("notifications")).deleteMany({ courseId }); };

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
  return row && /^\/(?![/\\])/.test(row.url) ? row.url : "/notifications";
};
export const readAll = async (ctx: Ctx) => { const me = await must(ctx); await (await c("notifications")).updateMany({ userId: me._id, unread: true }, { $set: { unread: false, readAt: new Date() } }); };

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
