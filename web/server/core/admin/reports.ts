/**
 * The numbers of the admin area. The database adds them up, so a page costs the same however many students there
 * are; the rules are the ones in activity.ts, and the results equal today's app.
 */
import { PARTS, SEEN, adminDid, coverage, dayOf } from "../activity";
import { type Course, type Progress, type User, c, isId, oid, same } from "../db";
import { background } from "../log";
import { type Ctx, mustAdmin, mustSuper } from "../session";
import { PAGE, byNumber, literally, pageOf } from "./common";

const DAY = 86_400_000;
const lastDays = (count: number) => Array.from({ length: count }, (_, i) => dayOf(new Date(Date.now() - (count - 1 - i) * DAY)));
const SHAPE = { projection: { title: 1, "chapters._id": 1, "chapters.chapTitle": 1, "chapters.videos._id": 1, "chapters.videos.title": 1, "chapters.videos.durationSeconds": 1 } } as const;
type Shape = Pick<Course, "_id" | "title" | "chapters">;
const lecturesOf = (course: Shape) => (course.chapters ?? []).flatMap((ch) => (ch.videos ?? []).map((v) => ({ id: String(v._id), title: v.title, chapter: ch.chapTitle, duration: v.durationSeconds ?? 0 })));

// The rules of activity.ts, written for the database.
const COVER = { $cond: [{ $gt: ["$duration", 0] }, { $divide: [{ $size: { $filter: { input: { $objectToArray: { $ifNull: ["$b", {}] } }, cond: { $gte: ["$$this.v", { $multiply: [{ $divide: ["$duration", PARTS] }, SEEN] }] } } } }, PARTS] }, 0] };
const STARTED = { $or: [{ $gt: ["$views", 0] }, { $gt: ["$watchSeconds", 0] }] };
const yes = (test: object) => ({ $sum: { $cond: [test, 1, 0] } });

const SUMS = ["watchSeconds", "lectureViews", "courseViews", "downloads"] as const;
type Sums = Record<(typeof SUMS)[number], number>;
export type Series = { active: number[]; watchMinutes: number[]; lectureViews: number[]; courseViews: number[]; downloads: number[]; signups?: number[] };
/** One line per day. `active` counts people, each once a day. */
const perDay = async (days: string[], only: object = {}) => {
  const rows = await (await c("activitydays")).aggregate<Sums & { _id: string; active: number }>([
    { $match: { ...only, day: { $gte: days[0] } } },
    { $group: { _id: { day: "$day", user: "$userId" }, ...Object.fromEntries(SUMS.map((k) => [k, { $sum: `$${k}` }])) } },
    { $group: { _id: "$_id.day", active: yes({ $ne: [{ $ifNull: ["$_id.user", null] }, null] }), ...Object.fromEntries(SUMS.map((k) => [k, { $sum: `$${k}` }])) } },
  ]).toArray();
  const by = new Map(rows.map((r) => [r._id, r]));
  return days.map((day) => by.get(day) ?? { active: 0, watchSeconds: 0, lectureViews: 0, courseViews: 0, downloads: 0 });
};
const seriesOf = (rows: Awaited<ReturnType<typeof perDay>>): Series => ({ active: rows.map((r) => r.active), watchMinutes: rows.map((r) => Math.round(r.watchSeconds / 60)), lectureViews: rows.map((r) => r.lectureViews), courseViews: rows.map((r) => r.courseViews), downloads: rows.map((r) => r.downloads) });

interface Standing { enrolled: number; started: number; halfway: number; finished: number; avgPercent: number }
/** Where the enrolled students of each course are. An admin is not a student. */
const standings = async (courses: Shape[]): Promise<Map<string, Standing>> => {
  const ids = courses.map((x) => x._id);
  const counts = courses.map((x) => lecturesOf(x).length);
  if (!ids.length) return new Map();
  const size = { $arrayElemAt: [counts, { $indexOfArray: [ids, "$_id.course"] }] };
  const [enrolled, rows] = await Promise.all([
    c("users").then((u) => u.aggregate<{ _id: unknown; n: number }>([{ $match: { admin: { $ne: true }, courses: { $in: ids } } }, { $project: { courses: 1 } }, { $unwind: "$courses" }, { $group: { _id: "$courses", n: { $sum: 1 } } }]).toArray()),
    c("lectureprogresses").then((p) => p.aggregate<{ _id: unknown; started: number; halfway: number; finished: number; share: number }>([
      { $match: { courseId: { $in: ids } } },
      { $project: { courseId: 1, userId: 1, started: STARTED, done: { $gt: ["$completedAt", null] }, cover: COVER } },
      { $group: { _id: { course: "$courseId", user: "$userId" }, started: { $max: "$started" }, done: yes("$done" as never), seen: { $sum: { $cond: ["$done", 1, "$cover"] } } } },
      { $lookup: { from: "users", localField: "_id.user", foreignField: "_id", as: "user", let: { course: "$_id.course" }, pipeline: [{ $match: { admin: { $ne: true }, $expr: { $in: ["$$course", { $ifNull: ["$courses", []] }] } } }, { $project: { _id: 1 } }] } },
      { $match: { "user.0": { $exists: true } } },
      { $set: { share: { $divide: ["$seen", { $max: [size, 1] }] } } },
      { $group: { _id: "$_id.course", started: yes("$started" as never), halfway: yes({ $gte: ["$share", 0.5] }), finished: yes({ $and: [{ $gt: [size, 0] }, { $gte: ["$done", size] }] }), share: { $sum: "$share" } } },
    ]).toArray()),
  ]);
  return new Map(courses.map((x) => {
    const n = enrolled.find((e) => same(e._id, x._id))?.n ?? 0;
    const row = rows.find((r) => same(r._id, x._id));
    return [String(x._id), { enrolled: n, started: row?.started ?? 0, halfway: row?.halfway ?? 0, finished: row?.finished ?? 0, avgPercent: n ? Math.min(100, Math.round(((row?.share ?? 0) / n) * 100)) : 0 }];
  }));
};

export const SPANS = [7, 30, 90] as const;
export type Totals = Sums & { active: number; signups: number };
export const overview = async (ctx: Ctx) => {
  await mustAdmin(ctx);
  const days = lastDays(180); // twice as far back as shown, to compare with the time before
  const spans = SPANS.flatMap((n) => [{ key: `n${n}`, from: days.at(-n)!, to: days.at(-1)! }, { key: `b${n}`, from: days.at(-2 * n)!, to: days.at(-n - 1)! }]);
  const month = days.at(-30)!;
  const activity = await c("activitydays");
  const [rows, people, monthly, courses, signedUp, students] = await Promise.all([
    perDay(days),
    // Each person counts once per span, however many days they came.
    activity.aggregate([{ $match: { day: { $gte: days[0] }, userId: { $ne: null } } }, { $group: { _id: "$userId", ...Object.fromEntries(spans.map((s) => [s.key, { $max: { $cond: [{ $and: [{ $gte: ["$day", s.from] }, { $lte: ["$day", s.to] }] }, 1, 0] } }])) } }, { $group: { _id: null, ...Object.fromEntries(spans.map((s) => [s.key, { $sum: `$${s.key}` }])) } }]).toArray(),
    activity.aggregate([{ $match: { day: { $gte: month }, courseId: { $ne: null } } }, { $group: { _id: { course: "$courseId", user: "$userId" }, watchSeconds: { $sum: "$watchSeconds" } } }, { $group: { _id: "$_id.course", active: yes({ $ne: ["$_id.user", null] }), watchSeconds: { $sum: "$watchSeconds" } } }]).toArray(),
    c("courses").then((x) => x.find({}, SHAPE).sort({ _id: 1 }).limit(500).toArray()) as Promise<Shape[]>,
    c("users").then((u) => u.aggregate([{ $match: { admin: { $ne: true }, createdAt: { $gte: new Date(`${days[0]}T00:00:00+03:00`) } } }, { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: "+03" } }, n: { $sum: 1 } } }]).toArray()),
    c("users").then((u) => u.countDocuments({ admin: { $ne: true } })),
  ]);
  const signups = days.map((day) => (signedUp.find((s) => s._id === day)?.n ?? 0) as number);
  const add = (key: keyof Sums, from: number, to: number) => rows.slice(from, to).reduce((n, r) => n + (r[key] || 0), 0);
  const span = (key: string, from: number, to: number): Totals => ({ active: (people[0]?.[key] ?? 0) as number, ...(Object.fromEntries(SUMS.map((k) => [k, add(k, from, to)])) as Sums), signups: signups.slice(from, to).reduce((n, x) => n + x, 0) });
  const by = await standings(courses);
  return {
    days: days.slice(-90), series: { ...seriesOf(rows.slice(-90)), signups: signups.slice(-90) }, students,
    totals: Object.fromEntries(SPANS.map((n) => [n, { ...span(`n${n}`, 180 - n, 180), before: span(`b${n}`, 180 - 2 * n, 180 - n) }])) as Record<(typeof SPANS)[number], Totals & { before: Totals }>,
    courses: courses.map((x) => { const m = monthly.find((r) => same(r._id, x._id)); return { id: String(x._id), title: x.title, ...by.get(String(x._id))!, active: (m?.active ?? 0) as number, watchSeconds: (m?.watchSeconds ?? 0) as number }; }),
  };
};

export const courseReport = async (ctx: Ctx, id: string) => {
  await mustAdmin(ctx);
  const course = isId(id) ? ((await (await c("courses")).findOne({ _id: oid(id) }, SHAPE)) as Shape | null) : null;
  if (!course) return null;
  const days = lastDays(90);
  const courseId = course._id;
  const [rows, by, lectures, files] = await Promise.all([
    perDay(days, { courseId }),
    standings([course]),
    c("lectureprogresses").then((p) => p.aggregate([{ $match: { courseId } }, { $match: { $expr: STARTED } }, { $group: { _id: "$lectureId", viewers: { $sum: 1 }, completed: yes({ $gt: ["$completedAt", null] }), cover: { $avg: COVER }, watchSeconds: { $sum: "$watchSeconds" } } }]).toArray()),
    c("coursedocuments").then((d) => d.aggregate([
      { $match: { courseId, status: "ready" } }, { $limit: 2000 }, { $project: { title: 1, uploadedBy: 1, createdAt: 1 } },
      { $lookup: { from: "filedownloads", localField: "_id", foreignField: "documentId", as: "got", let: { course: courseId }, pipeline: [{ $match: { $expr: { $eq: ["$courseId", "$$course"] } } }, { $group: { _id: null, students: { $sum: 1 }, downloads: { $sum: "$count" } } }] } },
      { $lookup: { from: "users", localField: "uploadedBy", foreignField: "_id", as: "by", pipeline: [{ $project: { userName: 1 } }] } },
    ]).toArray()),
  ]);
  return {
    id, title: course.title, days, series: seriesOf(rows), ...by.get(id.toLowerCase())!,
    lectures: lecturesOf(course).map((l) => { const r = lectures.find((x) => same(x._id, l.id)); return { ...l, viewers: (r?.viewers ?? 0) as number, completed: (r?.completed ?? 0) as number, avgPercent: Math.round((r?.cover ?? 0) * 100), watchSeconds: (r?.watchSeconds ?? 0) as number }; }),
    files: files.map((f) => ({ title: f.title as string, downloads: (f.got[0]?.downloads ?? 0) as number, students: (f.got[0]?.students ?? 0) as number, by: (f.by[0]?.userName ?? "") as string, at: f.createdAt.toISOString() as string })).sort((a, b) => b.downloads - a.downloads),
  };
};

/** How far into one lecture people stay, and which parts they play again. */
export const lectureReport = async (ctx: Ctx, courseId: string, lectureId: string) => {
  await mustAdmin(ctx);
  const course = isId(courseId) && isId(lectureId) ? ((await (await c("courses")).findOne({ _id: oid(courseId) }, SHAPE)) as Shape | null) : null;
  const lecture = course && lecturesOf(course).find((l) => l.id === lectureId.toLowerCase());
  if (!course || !lecture) return null;
  const mine = [{ $match: { courseId: course._id, lectureId: oid(lectureId) } }, { $match: { $expr: STARTED } }];
  const progress = await c("lectureprogresses");
  const [[all], parts] = await Promise.all([
    progress.aggregate([...mine, { $group: { _id: null, viewers: { $sum: 1 }, views: { $sum: "$views" }, completed: yes({ $gt: ["$completedAt", null] }), cover: { $avg: COVER }, watchSeconds: { $sum: "$watchSeconds" }, longest: { $max: "$duration" } } }]).toArray(),
    progress.aggregate([
      ...mine, { $project: { b: { $objectToArray: { $ifNull: ["$b", {}] } }, part: { $divide: [{ $cond: [{ $gt: ["$duration", 0] }, "$duration", lecture.duration] }, PARTS] } } }, { $match: { part: { $gt: 0 } } },
      { $unwind: "$b" }, { $match: { $expr: { $gte: ["$b.v", { $multiply: ["$part", SEEN] }] } } }, { $group: { _id: "$b.k", reached: { $sum: 1 }, times: { $sum: { $divide: ["$b.v", "$part"] } } } },
    ]).toArray(),
  ]);
  const duration = lecture.duration || all?.longest || 0;
  const viewers = (all?.viewers ?? 0) as number;
  const part = (i: number) => parts.find((p) => Number(p._id) === i);
  const retention = Array.from({ length: PARTS }, (_, i) => (viewers ? Math.round(((part(i)?.reached ?? 0) / viewers) * 100) : 0));
  const plays = Array.from({ length: PARTS }, (_, i) => { const p = part(i); return p ? Math.round((p.times / p.reached) * 100) / 100 : 0; });
  const drops = retention.map((r, i) => (i ? retention[i - 1]! - r : 0));
  const drop = Math.max(0, ...drops);
  const top = Math.max(0, ...plays);
  const at = (i: number) => Math.round((i * duration) / PARTS);
  return {
    courseId, course: course.title, ...lecture, duration, viewers, views: (all?.views ?? 0) as number, completed: (all?.completed ?? 0) as number, avgPercent: Math.round((all?.cover ?? 0) * 100), watchSeconds: (all?.watchSeconds ?? 0) as number,
    retention, plays, drop, dropAt: drop ? at(drops.indexOf(drop)) : null,
    // Only worth pointing at when a fair share actually went back to it.
    rewatchAt: top >= 1.3 ? at(plays.indexOf(top)) : null,
  };
};

/** Students, whoever was here last first. One page at a time; the search looks through all of them. */
export const studentList = async (ctx: Ctx, typed: string, page: unknown) => {
  await mustAdmin(ctx);
  const now = pageOf(page);
  const q = typed.trim();
  const words = literally(q);
  const days = lastDays(180);
  const month = days.at(-30)!;
  const match = { admin: { $ne: true }, ...(q ? (/^\d+$/.test(q) ? { $expr: { $eq: [{ $indexOfBytes: [{ $toString: { $ifNull: ["$userId", ""] } }, q] }, 0] } } : { $or: [{ userName: words }, { email: words }] }) : {}) };
  const users = await c("users");
  const [total, rows] = await Promise.all([
    users.countDocuments(match),
    users.aggregate([
      { $match: match }, { $project: { userName: 1, email: 1, userId: 1, courses: { $size: { $ifNull: ["$courses", []] } } } },
      { $lookup: { from: "activitydays", localField: "_id", foreignField: "userId", as: "days", pipeline: [{ $match: { day: { $gte: days[0] } } }, { $group: { _id: "$day", watch: { $sum: "$watchSeconds" } } }, { $group: { _id: null, last: { $max: "$_id" }, active: yes({ $gte: ["$_id", month] }), watch: { $sum: { $cond: [{ $gte: ["$_id", month] }, "$watch", 0] } } } }] } },
      { $set: { days: { $first: "$days" } } }, { $sort: { "days.last": -1, "days.watch": -1, _id: 1 } }, { $skip: (now - 1) * PAGE }, { $limit: PAGE },
    ]).toArray(),
  ]);
  return { total, page: now, pages: Math.max(1, Math.ceil(total / PAGE)), items: rows.map((u) => ({ number: u.userId as number, name: u.userName as string, email: u.email as string, courses: u.courses as number, last: (u.days?.last ?? "") as string, activeDays: (u.days?.active ?? 0) as number, watchSeconds: (u.days?.watch ?? 0) as number })) };
};

/** Everything the platform holds about one account, except secrets. */
const recordOf = async (user: User) => {
  const userId = user._id;
  const days = lastDays(90);
  const all = async (name: string, sort: Record<string, 1 | -1>, limit: number, projection?: object) => (await c(name)).find({ userId }, { projection }).sort(sort).limit(limit).toArray();
  const [rows, active, progress, downloads, signIns, group, tickets, notes, devices, requests] = await Promise.all([
    perDay(days, { userId }),
    c("activitydays").then((a) => a.distinct("day", { userId })) as Promise<string[]>,
    all("lectureprogresses", { _id: 1 }, 5000) as unknown as Promise<Progress[]>,
    all("filedownloads", { lastAt: -1 }, 500), all("signins", { at: -1 }, 50),
    c("sessiongroups").then((g) => g.findOne({ userId })),
    c("supporttickets").then((t) => t.find({ sender: userId }, { projection: { issueLabel: 1, pageLabel: 1, status: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(50).toArray()),
    all("notifications", { at: -1 }, 30), c("pushsubscriptions").then((p) => p.countDocuments({ userId })), all("paymentrequests", { at: -1 }, 100),
  ]);
  const owned = (user.courses ?? []).map(String);
  const ids = [...new Set([...owned, ...progress.map((p) => String(p.courseId)), ...downloads.map((d) => String(d.courseId)), ...requests.map((r) => String(r.courseId))])].filter(isId).map(oid);
  const courses = (await (await c("courses")).find({ _id: { $in: ids } }, SHAPE).toArray()) as Shape[];
  const title = (id: unknown) => courses.find((x) => same(x._id, id))?.title ?? "—";
  const share = (p?: Progress) => (!p ? 0 : p.completedAt ? 1 : coverage(p));
  const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);
  const series = seriesOf(rows);
  active.sort();
  return {
    account: { name: user.userName, number: user.userId ?? 0, email: user.email, verified: !!user.verified, admin: !!user.admin, stopped: !!user.deactivatedAt, joinedAt: iso(user.createdAt), moreThanOneDevice: !!(user.admin || user.sessionLimitExempt), pushDevices: devices },
    activity: { lastActiveDay: active.at(-1) ?? null, activeDaysLast30: active.filter((d) => d >= days.at(-30)!).length, watchSeconds: progress.reduce((n, p) => n + (p.watchSeconds ?? 0), 0), days, watchMinutes: series.watchMinutes, lectureViews: series.lectureViews, downloads: series.downloads },
    courses: courses.filter((x) => owned.includes(String(x._id)) || progress.some((p) => same(p.courseId, x._id))).map((x) => {
      const lectures = lecturesOf(x).map((l) => { const p = progress.find((row) => same(row.lectureId, l.id)); return { title: l.title, chapter: l.chapter, percent: Math.round(share(p) * 100), views: p?.views ?? 0, watchSeconds: p?.watchSeconds ?? 0, completedAt: iso(p?.completedAt), lastAt: iso(p?.lastAt) }; });
      return { title: x.title, enrolled: owned.includes(String(x._id)), percent: lectures.length ? Math.round(lectures.reduce((n, l) => n + l.percent, 0) / lectures.length) : 0, lectures };
    }),
    downloads: downloads.map((d) => ({ title: d.title as string, course: title(d.courseId), count: d.count as number, firstAt: iso(d.firstAt), lastAt: iso(d.lastAt) })),
    signIns: signIns.map((s) => ({ at: iso(s.at), ip: (s.ip ?? "") as string, userAgent: (s.userAgent ?? "") as string })),
    sessions: (group?.sessions ?? []).map((s) => ({ ip: s.ip ?? "", userAgent: s.userAgent ?? "", createdAt: iso(s.createdAt), lastSeenAt: iso(s.lastSeenAt) })),
    supportReports: tickets.map((t) => ({ id: String(t._id), issue: t.issueLabel as string, page: t.pageLabel as string, status: t.status as string, at: iso(t.createdAt) })),
    notifications: notes.map((n) => ({ kind: n.kind as string, about: (n.subject ?? "") as string, detail: (n.detail ?? "") as string, at: iso(n.at), readAt: n.unread ? null : iso(n.readAt) })),
    paymentRequests: requests.map((r) => ({ course: title(r.courseId), status: r.status as string, at: iso(r.at), answeredAt: iso(r.answeredAt) })),
  };
};
export const studentRecord = async (ctx: Ctx, number: string) => {
  const me = await mustAdmin(ctx);
  const user = await byNumber(number);
  return user && { ...(await recordOf(user)), superAdmin: me.superAdmin };
};
/** The same as one file, for a student who asks what is kept about them. */
export const exportStudent = async (ctx: Ctx, number: string) => {
  const me = await mustSuper(ctx);
  const user = await byNumber(number);
  if (!user) return null;
  background("adminDid", () => adminDid(me, "data_exported", { target: user.userName, targetId: user._id }));
  return { exportedAt: new Date().toISOString(), ...(await recordOf(user)), mails: (await (await c("mails")).find({ userId: user._id }).sort({ at: -1 }).limit(500).toArray()).map((m) => ({ kind: m.kind, to: m.to, status: m.status, at: m.at.toISOString() })), noNewsByMail: !!user.noMail };
};

export const history = async (ctx: Ctx, typed: string, actions: string[], page: unknown) => {
  await mustAdmin(ctx);
  const now = pageOf(page);
  const words = literally(typed);
  const rows = await (await c("adminactions")).aggregate([
    { $match: typed.trim() ? { $or: [{ adminName: words }, { target: words }, { action: { $in: actions.slice(0, 60) } }] } : {} }, { $sort: { at: -1 } }, { $skip: (now - 1) * PAGE }, { $limit: PAGE + 1 },
    { $lookup: { from: "courses", localField: "courseId", foreignField: "_id", as: "course", pipeline: [{ $project: { title: 1 } }] } },
  ]).toArray();
  return { page: now, more: rows.length > PAGE, items: rows.slice(0, PAGE).map((a) => ({ id: String(a._id), admin: (a.adminName ?? "?") as string, action: a.action as string, target: (a.target ?? "") as string, course: (a.course[0]?.title ?? "") as string, at: a.at.toISOString() as string })) };
};
