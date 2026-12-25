/** Courses as visitors and students see them. Keys and object names never leave this file's queries. */
import { createHash } from "node:crypto";
import { type Course, type FileRecord, type Progress, c, isId, oid, same } from "./db";
import * as activity from "./activity";
import { evaluate } from "./files-policy";
import { env } from "./env";
import { background } from "./log";
import { type Ctx, type Me, identify, must } from "./session";
import { deskChanged } from "./shell";
import { greetings } from "./greetings";
import { shownSlides } from "./slides";
import { covers, markLook, notice, privacy, remembered, settings } from "./site";

export interface Card { id: string; title: string; price: number; cover?: string | null; students: number; hours: number; lectures: number }
export interface LectureItem { id: string; title: string; seconds: number }
export interface FileItem { id?: string; title: string; description: string; ext: string; kind: string; size: number; locked: string | null }

type Outline = Omit<Course, "createdAt" | "updatedAt">;
/** A course without its keys, shared by everyone who asks within a few seconds. */
const outlines = new Map<string, { until: number; load: Promise<Outline | null> }>();
export const outline = (id: string) => {
  const known = outlines.get(id);
  if (known && known.until > Date.now()) return known.load;
  if (outlines.size > 200) outlines.clear();
  const load = (async () => (await c("courses")).findOne({ _id: oid(id) }, { projection: { "chapters.videos.keyHex": 0, "chapters.videos.qualities": 0, createdAt: 0, updatedAt: 0 } }) as Promise<Outline | null>)();
  load.catch(() => outlines.delete(id));
  outlines.set(id, { until: Date.now() + 15_000, load });
  return load;
};
const COUNT = { $sum: { $map: { input: { $ifNull: ["$chapters", []] }, in: { $size: { $ifNull: ["$$this.videos", []] } } } } };
export const catalogue = remembered(15_000, async (): Promise<Card[]> => {
  const rows = await (await c("courses")).aggregate([{ $sort: { _id: 1 } }, { $project: { title: 1, price: 1, thumbnail: 1, students: 1, hours: 1, lectures: COUNT } }]).toArray();
  const cover = await covers();
  return rows.map((r) => ({ id: String(r._id), title: r.title, price: r.price, cover: cover(r.thumbnail), students: r.students ?? 0, hours: r.hours ?? 0, lectures: r.lectures }));
});
/** Call after any change to a course, so nobody sees the old one (other servers follow within 15 seconds). */
export const courseChanged = (id: unknown) => { outlines.delete(String(id)); catalogue.forget(); };

export const KINDS: Record<string, string> = { pdf: "pdf", doc: "word", docx: "word", odt: "word", rtf: "word", ppt: "slides", pptx: "slides", odp: "slides", xls: "sheet", xlsx: "sheet", ods: "sheet", csv: "sheet", txt: "text" };
/** A locked file keeps its name and size but carries no id: there is nothing to ask for. */
const fileItem = (file: FileRecord, reason: string | null): FileItem => ({ ...(reason ? {} : { id: String(file._id) }), title: file.title, description: file.description ?? "", ext: file.ext, kind: KINDS[file.ext] ?? "file", size: file.size, locked: reason });
const visibleFiles = async (course: Outline, only: object = {}) => {
  const rows = await (await c("coursedocuments")).find({ courseId: course._id, status: "ready", published: true, ...only }).sort({ sortOrder: 1, createdAt: 1 }).toArray();
  return rows.flatMap((file) => { const access = evaluate({ file, course, enrolled: true }); return access.visible ? [{ file, item: fileItem(file, access.reason) }] : []; });
};
const lectureItem = (v: Course["chapters"][number]["videos"][number]): LectureItem => ({ id: String(v._id), title: v.title, seconds: Math.round(v.durationSeconds ?? 0) });

export const courses = async (ctx: Ctx) => {
  const [cards, me] = await Promise.all([catalogue(), identify(ctx)]);
  return { cards, mine: me?.courses ?? [], signedIn: !!me };
};

export const course = async (ctx: Ctx, id: string) => {
  if (!isId(id)) return null;
  const [found, me, cover, site] = await Promise.all([outline(id), identify(ctx), covers(), settings()]);
  if (!found) return null;
  const owned = !!me?.courses.includes(id);
  // Progress, like the files, never hides the course.
  const by = new Map(owned ? (await finishedIn(me!, found._id).catch(() => [])).map((p) => [String(p.lectureId), p]) : []);
  if (!me?.admin) background("courseViewed", () => activity.bump(me?._id ?? null, found._id, { courseViews: 1 }));
  // Files are for enrolled students only, and a problem with them never hides the course.
  const files = owned ? await visibleFiles(found, { videoId: null }).catch(() => []) : [];
  const chapters = (found.chapters ?? []).map((ch) => ({ id: String(ch._id), title: ch.chapTitle, lectures: (ch.videos ?? []).map((v) => ({ ...lectureItem(v), done: isDone(by.get(String(v._id))) })), files: files.filter((f) => same(f.file.chapterId, ch._id)).map((f) => f.item) }));
  const lectures = owned ? chapters.flatMap((ch) => ch.lectures) : [];
  const { next, last } = goOn(lectures.map((x) => ({ ...x, _id: x.id })), [...by.values()].sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0)));
  return {
    next: next ? { id: next.id, title: next.title } : null, started: !!last,
    id, title: found.title, description: found.description, price: found.price, cover: cover(found.thumbnail), students: found.students ?? 0, hours: found.hours ?? 0, language: found.lang ?? "",
    learn: found.learnPoint ?? [], lectures: chapters.reduce((n, ch) => n + ch.lectures.length, 0), chapters, files: files.filter((f) => !f.file.chapterId).map((f) => f.item), owned, marks: owned && site.finishOpen, signedIn: !!me,
  };
};

export const payment = async (ctx: Ctx, id: string) => {
  if (!isId(id)) return null;
  const [found, me, site, cover] = await Promise.all([outline(id), identify(ctx), settings(), covers()]);
  if (!found) return null;
  if (me?.courses.includes(id)) return { redirect: `/watch/${id}` };
  const asked = me ? await (await c("paymentrequests")).findOne({ userId: me._id, courseId: found._id }) : null;
  return { id, title: found.title, price: found.price, cover: cover(found.thumbnail), studentId: me?.userId ?? null, signedIn: !!me, telegram: site.supportTelegramUrl, open: site.paymentsOpen, request: asked ? { status: asked.status as "waiting" | "active" | "declined", at: asked.at.toISOString() } : null };
};
/** "I have paid": tells the team who is waiting. It opens nothing by itself. */
export const requestActivation = async (ctx: Ctx, id: string) => {
  const me = await must(ctx);
  const found = isId(id) ? await outline(id) : null;
  if (!found) return { redirect: "/courses" };
  if (me.courses.includes(id)) return { redirect: `/watch/${id}` };
  if (!(await settings()).paymentsOpen) return { redirect: `/payment/${id}` };
  const now = new Date();
  const requests = await c("paymentrequests");
  // Asking again while waiting changes nothing, so the place in the queue is kept.
  const waiting = await requests.findOne({ userId: me._id, courseId: found._id, status: "waiting" }, { projection: { _id: 1 } });
  if (!waiting) await requests.updateOne({ userId: me._id, courseId: found._id }, { $set: { status: "waiting", at: now }, $unset: { answeredAt: 1, answeredBy: 1 } }, { upsert: true });
  if (!waiting) deskChanged();
  return { redirect: `/payment/${id}` };
};

const PROGRESS = { projection: { b: 0 } } as const;
type Row = Omit<Progress, "b">;
const finishedIn = async (me: Me, courseId: Course["_id"]) => (await (await c("lectureprogresses")).find({ userId: me._id, courseId }, PROGRESS).toArray()) as Row[];
const { isDone } = activity;
const share = (p?: Row) => (isDone(p) ? 100 : p?.position && p.duration ? Math.min(99, Math.round((p.position / p.duration) * 100)) : 0);

/** Where to go on: the lecture watched last if it is unfinished, else the first unfinished one after it, else any unfinished one. */
const goOn = <V extends { _id: unknown }>(lectures: V[], newestFirst: Row[]) => {
  const last = newestFirst.find((p) => lectures.some((v) => same(v._id, p.lectureId)));
  const at = last ? lectures.findIndex((v) => same(v._id, last.lectureId)) : -1;
  const open = (v?: V) => !!v && !isDone(newestFirst.find((p) => same(p.lectureId, v._id)));
  return { last, next: at >= 0 && open(lectures[at]) ? lectures[at] : (lectures.slice(at + 1).find(open) ?? lectures.find(open)) };
};

/** Everything the home page shows a student: one look, one call. */
export const home = async (ctx: Ctx) => {
  const [me, cards, status, cover, slides, site] = await Promise.all([identify(ctx), catalogue(), notice(), covers(), shownSlides(ctx.lang), settings()]);
  if (!me) return { status, slides, cards, me: null };
  background("present", () => activity.present(me));
  const [owned, progress, requests, recent] = await Promise.all([
    Promise.all(me.courses.map(outline)).then((all) => all.filter((x) => !!x)),
    c("lectureprogresses").then((p) => p.find({ userId: me._id }, PROGRESS).sort({ lastAt: -1 }).limit(2000).toArray()) as Promise<Row[]>,
    c("paymentrequests").then((p) => p.find({ userId: me._id, status: "waiting" }).toArray()),
    c("filedownloads").then((p) => p.find({ userId: me._id }).sort({ lastAt: -1 }).limit(6).toArray()),
  ]);
  const by = new Map(progress.map((p) => [String(p.lectureId), p]));
  const lastSeen = (id: unknown) => progress.find((p) => same(p.courseId, id))?.lastAt?.getTime() ?? 0;
  const mine = owned.sort((a, b) => lastSeen(b._id) - lastSeen(a._id)).map((co) => {
    const lectures = co.chapters.flatMap((ch) => ch.videos ?? []);
    const done = lectures.filter((v) => isDone(by.get(String(v._id)))).length;
    const { next, last } = goOn(lectures, progress.filter((p) => same(p.courseId, co._id)));
    const row = next && by.get(String(next._id));
    const then = next && lectures.slice(lectures.indexOf(next) + 1).find((v) => !isDone(by.get(String(v._id))));
    return { id: String(co._id), title: co.title, cover: cover(co.thumbnail), total: lectures.length, done, started: !!last, next: next ? { ...lectureItem(next), position: Math.round(row?.position ?? 0), share: share(row) } : null, then: then ? lectureItem(then) : null };
  });
  const since = Date.now() - 14 * 86_400_000;
  const files = mine.length ? await (await c("coursedocuments")).find({ courseId: { $in: owned.map((o) => o._id) }, status: "ready", published: true }).sort({ createdAt: -1 }).limit(200).toArray() : [];
  const reachable = files.filter((file) => evaluate({ file, course: owned.find((o) => same(o._id, file.courseId)) ?? null, enrolled: true }).downloadable);
  const title = (id: unknown) => owned.find((o) => same(o._id, id))?.title ?? "";
  const fresh = [
    ...owned.flatMap((o) => o.chapters.flatMap((ch) => ch.videos ?? []).filter((v) => v._id.getTimestamp().getTime() > since && !by.has(String(v._id))).map((v) => ({ kind: "lecture" as const, at: v._id.getTimestamp().getTime(), title: v.title, course: o.title, href: `/watch/${o._id}/${v._id}` }))),
    ...reachable.filter((f) => f.createdAt.getTime() > since && !recent.some((r) => same(r.documentId, f._id))).map((f) => ({ kind: "file" as const, at: f.createdAt.getTime(), title: f.title, course: title(f.courseId), href: f.videoId ? `/watch/${f.courseId}/${f.videoId}#files` : `/course/${f.courseId}#files` })),
  ].sort((a, b) => b.at - a.at).slice(0, 5);
  const files3 = recent.flatMap((r) => { const f = reachable.find((x) => same(x._id, r.documentId)); return f ? [fileItem(f, null)] : []; }).slice(0, 3);
  return { status, slides, push: site.pushOpen, cards: cards.filter((card) => !me.courses.includes(card.id)), me: { name: me.userName, admin: me.admin }, greetings: await greetings(ctx.lang), mine, fresh, files: files3, waiting: requests.map((r) => ({ id: String(r.courseId), title: cards.find((x) => x.id === String(r.courseId))?.title ?? "" })).filter((r) => r.title) };
};

const enrolledIn = async (ctx: Ctx, id: string) => {
  const me = await must(ctx);
  const found = isId(id) ? await outline(id) : null;
  return { me, found, owned: me.courses.includes(id) };
};
/** The frame around the player: the lecture list with this student's progress. */
export const watchList = async (ctx: Ctx, id: string) => {
  const { me, found, owned } = await enrolledIn(ctx, id);
  if (!owned) return isId(id) ? { redirect: `/course/${id}` } : null;
  if (!found) return null;
  const rows = (await (await c("lectureprogresses")).find({ userId: me._id, courseId: found._id }, PROGRESS).toArray()) as Row[];
  const by = new Map(rows.map((p) => [String(p.lectureId), p]));
  return { id, title: found.title, chapters: found.chapters.map((ch) => ({ id: String(ch._id), title: ch.chapTitle, lectures: (ch.videos ?? []).map((v) => ({ ...lectureItem(v), share: share(by.get(String(v._id))) })) })) };
};
/** One lecture. Without an id: where this student goes on. */
export const lecture = async (ctx: Ctx, id: string, lectureId?: string) => {
  const { me, found, owned } = await enrolledIn(ctx, id);
  if (!owned) return isId(id) ? { redirect: `/course/${id}` } : null;
  if (!found) return null;
  background("present", () => activity.present(me));
  const all = found.chapters.flatMap((ch) => (ch.videos ?? []).map((v) => ({ v, ch })));
  const next = lectureId ?? String((goOn(all.map((x) => x.v), (await (await c("lectureprogresses")).find({ userId: me._id, courseId: found._id }, PROGRESS).sort({ lastAt: -1 }).toArray()) as Row[]).next ?? all[0]?.v)?._id);
  const at = all.findIndex(({ v }) => String(v._id) === next);
  const now = all[at];
  if (!now) return lectureId ? null : { empty: true as const, title: found.title, files: (await visibleFiles(found, { chapterId: null })).map((f) => f.item) };
  const [look, site, row, files] = await Promise.all([
    markLook(), settings(),
    c("lectureprogresses").then((p) => p.findOne({ userId: me._id, lectureId: now.v._id }, PROGRESS)),
    visibleFiles(found, { $or: [{ videoId: now.v._id }, { chapterId: now.ch._id, videoId: null }, { chapterId: null }] }).catch(() => []),
  ]);
  const link = (i: number) => { const x = all[i]?.v; return x ? { id: String(x._id), title: x.title } : null; };
  return {
    empty: false as const, courseId: id, ...lectureItem(now.v), videoId: now.v.videoId, mark: env().video.mark && look.on ? { number: String(me.userId ?? me.id.slice(-6)), look } : null, guard: look.guard, chapter: now.ch.chapTitle, course: found.title, number: at + 1, total: all.length,
    done: isDone(row ?? undefined), marks: site.finishOpen, previous: at > 0 ? link(at - 1) : null, next: link(at + 1), position: isDone(row ?? undefined) && !row?.position ? 0 : (row?.position ?? 0), positionAt: row?.positionAt?.getTime() ?? 0,
    files: { lecture: files.filter((f) => f.file.videoId).map((f) => f.item), chapter: files.filter((f) => f.file.chapterId && !f.file.videoId).map((f) => f.item), course: files.filter((f) => !f.file.chapterId).map((f) => f.item) },
  };
};

export const watchReport = async (ctx: Ctx, body: Record<string, unknown>): Promise<number> => {
  const { courseId, lectureId, ranges, duration, start, position, at, ended } = body;
  if (!isId(courseId) || !isId(lectureId) || !Array.isArray(ranges)) return 400;
  const me = await identify(ctx);
  if (!me) return 401;
  if (!me.courses.includes(courseId)) return me.admin ? 204 : 403;
  const found = await outline(courseId);
  const target = found?.chapters.flatMap((ch) => ch.videos).find((v) => String(v._id) === lectureId);
  if (!target) return 404;
  // The stored length is trusted over the player's; old lectures may have none.
  const length = target.durationSeconds || (Number.isFinite(duration) ? Math.min(duration as number, 12 * 3600) : 0);
  if (!(length > 0)) return 400;
  // Admins get their place kept too, but their viewing is not part of the numbers.
  const report = { userId: me._id, courseId: oid(courseId), lectureId: target._id, ranges: me.admin ? [] : ranges, duration: length, start: start === true, position: Number.isFinite(position) ? (position as number) : undefined, at: Number.isFinite(at) ? (at as number) : undefined, ended: ended === true };
  background("watched", () => activity.watched(report));
  return 204;
};

/**
 * "Finished", set or taken back by the student. It moves the ticks and where the course goes on; what was really watched
 * is counted apart (`completedAt`, `b`), so the statistics of the admins do not change by it.
 */
export const setFinished = async (ctx: Ctx, body: Record<string, unknown>): Promise<{ status: number; shares?: Record<string, number> }> => {
  const me = await identify(ctx);
  if (!me) return { status: 401 };
  const { courseId, lectures, done } = body;
  if (!isId(courseId) || typeof done !== "boolean" || !Array.isArray(lectures) || !lectures.length || lectures.length > 1000 || !lectures.every(isId)) return { status: 400 };
  if (!me.courses.includes(courseId)) return { status: 403 };
  if (!(await settings()).finishOpen) return { status: 409 };
  const found = await outline(courseId);
  const asked = new Set(lectures.map((id) => id.toLowerCase()));
  const mine = found?.chapters.flatMap((ch) => ch.videos ?? []).filter((v) => asked.has(String(v._id))) ?? [];
  if (!mine.length) return { status: 404 };
  await activity.setFinished(me._id, oid(courseId), mine.map((v) => ({ id: v._id, duration: v.durationSeconds ?? 0 })), done);
  const rows = (await (await c("lectureprogresses")).find({ userId: me._id, lectureId: { $in: mine.map((v) => v._id) } }, PROGRESS).toArray()) as Row[];
  return { status: 200, shares: Object.fromEntries(mine.map((v) => [String(v._id), share(rows.find((p) => same(p.lectureId, v._id)))])) };
};

/**
 * Progress that today's app kept only in the browser, moved here once. Per lecture the newer of the two
 * positions stays, and a lecture that is finished on either side stays finished.
 */
/** The earlier app kept each student's places under a short code of theirs. A shared phone holds several: only one's own are taken. */
const oldKey = (email: string) => createHash("sha1").update(email).digest("hex").slice(0, 12);
export const importProgress = async (ctx: Ctx, found: Record<string, Record<string, { t?: number; d?: number; done?: boolean; u?: number }>>) => {
  const me = await must(ctx);
  const mine = oldKey(me.email);
  const entries = Object.hasOwn(found, mine) ? found[mine] : null;
  if (!entries || typeof entries !== "object") return null;
  const owned = (await Promise.all(me.courses.map(outline))).filter((x) => !!x);
  const lectures = new Map(owned.flatMap((o) => o.chapters.flatMap((ch) => (ch.videos ?? []).map((v) => [v.videoId, { v, course: o._id }] as const))));
  const rows = await c("lectureprogresses");
  let moved = 0;
  for (const [videoId, entry] of Object.entries(entries).slice(0, 500)) {
    const target = lectures.get(videoId);
    const duration = target?.v.durationSeconds || Number(entry?.d) || 0;
    if (!target || !entry || !(duration > 0)) continue;
    const at = new Date(Math.min(Date.now(), Number(entry.u) || 0));
    const position = Math.min(Math.max(Number(entry.t) || 0, 0), duration);
    const key = { userId: me._id, lectureId: target.v._id };
    const existing = await rows.findOne(key, { projection: { position: 1, positionAt: 1, doneAt: 1 } });
    const set: Partial<Progress> = {};
    if (!existing?.positionAt || (existing.positionAt < at && (existing.position ?? 0) <= position)) { set.position = position; set.positionAt = at; }
    if (entry.done && !existing?.doneAt) set.doneAt = at;
    if (!Object.keys(set).length) continue;
    await rows.updateOne(key, { $set: set, $setOnInsert: { courseId: target.course, duration, firstAt: at, lastAt: at, __v: 0 } as never }, { upsert: true }).catch(() => {});
    moved++;
  }
  return { key: mine, moved };
};

export const profile = async (ctx: Ctx) => {
  const me: Me = await must(ctx);
  const [cards, site, notes, user, rows] = await Promise.all([catalogue(), settings(), privacy(), c("users").then((u) => u.findOne({ _id: me._id }, { projection: { createdAt: 1 } })), c("lectureprogresses").then((p) => p.find({ userId: me._id, reopenedAt: { $exists: false }, $or: [{ doneAt: { $exists: true } }, { completedAt: { $exists: true } }] }, { projection: { courseId: 1, lectureId: 1 } }).toArray())]);
  const mine = cards.filter((card) => me.courses.includes(card.id)).map((card) => ({ id: card.id, title: card.title, cover: card.cover, total: card.lectures, done: Math.min(card.lectures, rows.filter((r) => same(r.courseId, card.id)).length) }));
  return { name: me.userName, email: me.email, userId: me.userId, admin: me.admin, superAdmin: me.superAdmin, since: user?.createdAt?.toISOString() ?? null, courses: mine, credit: site.creditUrl ? { text: site.creditText || new URL(site.creditUrl).host, url: site.creditUrl } : null, privacy: !!(notes.ar || notes.en) };
};
