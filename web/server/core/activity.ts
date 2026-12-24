/** What the numbers in the admin area are made of. The same collections, days and rules as today's app, so history continues. */
import { type FileRecord, type ObjectId, type Progress, c, upserting } from "./db";
import type { Ctx, Me } from "./session";

export const PARTS = 50; // a lecture is measured in fiftieths
export const SEEN = 0.5; // a part counts once half of it was played
export const COMPLETE = 0.9; // and a lecture once nine tenths of its parts were
export const DONE_AT = 0.92; // the lecture list has always ticked a lecture from here on
const MAX_REPORT_SECONDS = 150;

/** The day in Baghdad, where most students live. */
export const dayOf = (date = new Date()) => new Date(date.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

export const bump = async (userId: ObjectId | null, courseId: ObjectId | null, inc?: Record<string, number>) => {
  const days = await c("activitydays");
  await upserting(() => days.updateOne({ day: dayOf(), userId, courseId }, { ...(inc ? { $inc: inc } : {}), $setOnInsert: { at: new Date(), __v: 0 } }, { upsert: true }));
};
const seenToday = new Set<string>();
export const present = async (me: Me) => {
  const key = `${dayOf()}:${me.id}`;
  if (me.admin || seenToday.has(key)) return;
  if (seenToday.size > 20_000) seenToday.clear();
  seenToday.add(key);
  await bump(me._id, null);
};

export const coverage = (progress: Pick<Progress, "duration" | "b">) => {
  const length = (progress.duration ?? 0) / PARTS;
  if (!length) return 0;
  let seen = 0;
  for (let i = 0; i < PARTS; i++) if ((progress.b?.[i] ?? 0) >= length * SEEN) seen++;
  return seen / PARTS;
};
/** Never trust the player's numbers further than a report can honestly reach. */
const clean = (ranges: unknown[], duration: number) => {
  const kept: [number, number][] = [];
  let total = 0;
  for (const range of ranges.slice(0, 50)) {
    if (!Array.isArray(range) || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) continue;
    const from = Math.min(Math.max(range[0], 0), duration);
    const to = Math.min(Math.max(range[1], 0), duration, from + (MAX_REPORT_SECONDS - total));
    if (to <= from) continue;
    kept.push([from, to]);
    total += to - from;
  }
  return { kept, total };
};

export interface Report { userId: ObjectId; courseId: ObjectId; lectureId: ObjectId; ranges: unknown[]; duration: number; start: boolean; position?: number; at?: number; ended?: boolean }
export const watched = async (report: Report) => {
  const { userId, courseId, lectureId, duration } = report;
  const { kept, total } = clean(report.ranges, duration);
  const inc: Record<string, number> = { watchSeconds: Math.round(total) };
  if (report.start && total) inc.views = 1;
  const length = duration / PARTS;
  for (const [from, to] of kept) {
    for (let i = Math.floor(from / length); i < PARTS && i * length < to; i++) {
      const seconds = Math.min(to, (i + 1) * length) - Math.max(from, i * length);
      if (seconds > 0) inc[`b.${i}`] = Math.round(((inc[`b.${i}`] ?? 0) + seconds) * 10) / 10;
    }
  }
  const now = new Date();
  // A device that was offline may report late: an older position never replaces a newer one.
  const at = new Date(Math.min(now.getTime(), Number.isFinite(report.at) ? report.at! : now.getTime()));
  const lectures = await c("lectureprogresses");
  const before = await upserting(() => lectures.findOneAndUpdate({ userId, lectureId }, { ...(total ? { $inc: inc } : {}), $set: { courseId, duration, lastAt: now }, $setOnInsert: { firstAt: now, __v: 0 } as never }, { upsert: true, returnDocument: "after" }));
  const set: Partial<Progress> = {};
  if (before && !before.completedAt && coverage(before) >= COMPLETE) set.completedAt = now;
  // What the student sees as finished: the end was reached. `completedAt` stays the strict measure behind the statistics.
  if (before && !before.doneAt && (report.ended || (report.position ?? 0) / duration >= DONE_AT)) set.doneAt = now;
  if (Number.isFinite(report.position) && !(before?.positionAt && before.positionAt > at)) {
    set.position = report.ended ? 0 : Math.min(Math.max(Math.round(report.position! * 10) / 10, 0), duration);
    set.positionAt = at;
  }
  if (Object.keys(set).length) await lectures.updateOne({ userId, lectureId }, { $set: set, ...(set.doneAt ? { $unset: { reopenedAt: 1 } } : {}) });
  if (total) await bump(userId, courseId, { watchSeconds: Math.round(total), ...(report.start ? { lectureViews: 1 } : {}) });
};

/** What the student sees as finished: the end was reached, or they said so, and have not taken it back. */
export const isDone = (p?: Pick<Progress, "doneAt" | "completedAt" | "reopenedAt">) => !!p && !p.reopenedAt && !!(p.doneAt || p.completedAt);
export const setFinished = async (userId: ObjectId, courseId: ObjectId, all: { id: ObjectId; duration: number }[], done: boolean) => {
  const now = new Date();
  const rows = await c("lectureprogresses");
  if (!done) {
    // The place is kept, except at the very end: from there it would count as finished again at once.
    const atEnd = { $gte: [{ $ifNull: ["$position", 0] }, { $multiply: [{ $max: [{ $ifNull: ["$duration", 0] }, 1] }, DONE_AT] }] };
    await rows.updateMany({ userId, lectureId: { $in: all.map((x) => x.id) } }, [{ $set: { reopenedAt: now, position: { $cond: [atEnd, 0, "$position"] }, positionAt: { $cond: [atEnd, now, "$positionAt"] } } }, { $unset: ["doneAt", "markedAt"] }]);
    return;
  }
  const write = () => rows.bulkWrite(all.map(({ id, duration }) => ({ updateOne: { filter: { userId, lectureId: id }, update: { $set: { doneAt: now, markedAt: now }, $unset: { reopenedAt: 1 }, $setOnInsert: { courseId, duration, firstAt: now, lastAt: now, __v: 0 } as never }, upsert: true } })), { ordered: false });
  await upserting(write);
};

export const downloaded = async (me: Me, doc: FileRecord) => {
  if (me.admin) return;
  const now = new Date();
  const downloads = await c("filedownloads");
  const existing = await downloads.findOne({ userId: me._id, documentId: doc._id }, { projection: { lastAt: 1 } });
  if (existing && now.getTime() - new Date(existing.lastAt).getTime() < 60_000) return; // a retried first piece
  await upserting(() => downloads.updateOne({ userId: me._id, documentId: doc._id }, { $inc: { count: 1 }, $set: { courseId: doc.courseId, title: doc.title, lastAt: now }, $setOnInsert: { firstAt: now, __v: 0 } }, { upsert: true }));
  await bump(me._id, doc.courseId, { downloads: 1 });
};
export const signedIn = async (userId: ObjectId, ctx: Ctx) => { await (await c("signins")).insertOne({ userId, at: new Date(), ip: ctx.ip.slice(0, 80), userAgent: ctx.ua.slice(0, 400), __v: 0 }); };

/** The admin history. Lines are only ever added. */
export const adminDid = async (me: Me, action: string, about: { target?: string; courseId?: ObjectId | null; targetId?: ObjectId } = {}) => {
  await (await c("adminactions")).insertOne({ adminName: me.userName, adminNumber: me.userId, action, target: (about.target ?? "").slice(0, 260), courseId: about.courseId ?? null, ...(about.targetId ? { targetId: about.targetId } : {}), at: new Date(), __v: 0 });
};
