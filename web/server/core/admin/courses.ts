/** Making and changing courses. Video files are never touched here: a lecture only points at them. */
import { send, sizeOf, uploadUrl } from "../../http/storage";
import { adminDid } from "../activity";
import { courseChanged } from "../courses";
import { type Chapter, type Course, type Lecture, ObjectId, c, isId, oid, same } from "../db";
import { env } from "../env";
import { background, log } from "../log";
import { courseDeleted, lectureAdded } from "../notify";
import { type Ctx, type Me, mustAdmin, mustSuper } from "../session";
import { covers, settings } from "../site";
import { randomHex, safeEqual, sign } from "../tokens";
import { type Did, type Said, again, no } from "./common";
import { type Rules, purgeFiles, rules } from "./files";
import { mayPut, videosComing } from "./videos";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const line = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max + 1) : "");
export const cleanTitle = (value: unknown) => line(value, 256).slice(0, 256);
/** The number of lectures shown to students, counted from what is really there. */
const recount = async (_id: ObjectId) => {
  await (await c("courses")).updateOne({ _id }, [{ $set: { lecturesNumber: { $sum: { $map: { input: { $ifNull: ["$chapters", []] }, in: { $size: { $ifNull: ["$$this.videos", []] } } } } }, updatedAt: "$$NOW" } }]);
  courseChanged(_id);
};

export const adminCourses = async (ctx: Ctx) => {
  await mustAdmin(ctx);
  const rows = await (await c("courses")).aggregate([{ $sort: { _id: -1 } }, { $project: { title: 1, price: 1, thumbnail: 1, students: 1, lectures: { $sum: { $map: { input: { $ifNull: ["$chapters", []] }, in: { $size: { $ifNull: ["$$this.videos", []] } } } } } } }]).toArray();
  const cover = await covers();
  return rows.map((r) => ({ id: String(r._id), title: r.title as string, price: r.price as number, cover: cover(r.thumbnail), students: (r.students ?? 0) as number, lectures: r.lectures as number }));
};
/** What the super admin allows to be added at the moment. The pages ask to show it; every way of adding asks again. */
export const adding = async (ctx: Ctx) => { await mustAdmin(ctx); const { coursesOpen, uploadsOpen } = await settings(); return { courses: coursesOpen, uploads: uploadsOpen }; };
export const fileRules = async (ctx: Ctx): Promise<Rules> => { await mustAdmin(ctx); return rules(ctx.lang); };
export const manageCourse = async (ctx: Ctx, id: string) => {
  const me = await mustAdmin(ctx);
  const course = isId(id) ? await (await c("courses")).findOne({ _id: oid(id) }, { projection: { "chapters.videos.keyHex": 0 } }) : null;
  if (!course) return null;
  return {
    id, title: course.title, description: course.description, price: course.price, students: course.students ?? 0, lang: course.lang, hours: course.hours, learn: course.learnPoint ?? [], superAdmin: me.superAdmin, cover: (await covers())(course.thumbnail),
    chapters: (course.chapters ?? []).map((ch) => ({ id: String(ch._id), title: ch.chapTitle, lectures: (ch.videos ?? []).map((v) => ({ id: String(v._id), title: v.title, seconds: Math.round(v.durationSeconds ?? 0), qualities: v.qualities.map((q) => q.label) })) })),
  };
};

export interface NewLecture { title?: unknown; videoId?: unknown; keyHex?: unknown; durationSeconds?: unknown; qualities?: unknown }
/** A lecture as the encoding script describes it. Its video id becomes part of an address in the storage, so it must be exactly that. */
const readLecture = (input: NewLecture): { lecture?: Lecture; problem?: Said } => {
  const title = line(input.title, 256);
  if (!title) return { problem: ["lectureTitle"] };
  if (title.length > 256) return { problem: ["lectureTitleLong"] };
  const { videoId, keyHex, durationSeconds, qualities } = input;
  const seconds = Number(durationSeconds);
  const list = Array.isArray(qualities) ? qualities : [];
  if (typeof videoId !== "string" || !UUID.test(videoId) || typeof keyHex !== "string" || !/^[0-9a-f]{32}$/i.test(keyHex) || !Number.isFinite(seconds) || seconds < 0 || !list.length || list.length > 8) return { problem: ["videoIncomplete"] };
  const read = list.flatMap((q) => (q && typeof q.label === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(q.label) && Number.isFinite(q.bandwidth) && q.bandwidth >= 0 && typeof q.playlist === "string" && q.playlist.trim() && q.playlist.length < 300 ? [{ label: q.label, bandwidth: q.bandwidth, playlist: q.playlist.trim(), ...(typeof q.resolution === "string" && q.resolution.length < 40 ? { resolution: q.resolution.trim() } : {}) }] : []));
  if (read.length !== list.length) return { problem: ["videoIncomplete"] };
  return { lecture: { _id: new ObjectId(), title, videoId: videoId.toLowerCase(), durationSeconds: seconds, keyHex: keyHex.toLowerCase(), documentsLocked: false, qualities: read } };
};

export interface CourseFields { title?: unknown; description?: unknown; price?: unknown; lang?: unknown; hours?: unknown; learn?: unknown }
const readCourse = (input: CourseFields) => {
  const title = line(input.title, 256);
  const description = typeof input.description === "string" ? input.description.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim() : "";
  const lang = line(input.lang, 60);
  const price = Number(input.price);
  const hours = Number(input.hours);
  const number = (value: unknown, n: number) => value !== "" && value !== undefined && value !== null && Number.isFinite(n) && n >= 0;
  const problems: Said[] = [
    ...(title.length < 8 || title.length > 256 ? [["courseTitle"] as Said] : []), ...(description.length < 8 || description.length > 2400 ? [["courseDescription"] as Said] : []),
    ...(!number(input.price, price) ? [["coursePrice"] as Said] : []), ...(!lang || lang.length > 60 ? [["courseLang"] as Said] : []), ...(!number(input.hours, hours) ? [["courseHours"] as Said] : []),
  ];
  return { problems, values: { title, description, price, lang, hours, learnPoint: (Array.isArray(input.learn) ? input.learn : []).map((p) => line(p, 120).slice(0, 120)).filter(Boolean).slice(0, 5) } };
};

export interface Made { courseId: string; chapters: { id: string; lectures: string[] }[] }
export const createCourse = async (ctx: Ctx, input: CourseFields & { chapters?: { title?: unknown; lectures?: NewLecture[] }[] }): Promise<Did & { made?: Made }> => {
  const me = await mustAdmin(ctx);
  const open = await settings();
  if (!open.coursesOpen) return no("coursesOff");
  const { problems, values } = readCourse(input);
  const chapters: Chapter[] = [];
  const given = Array.isArray(input.chapters) ? input.chapters.slice(0, 200) : [];
  if (!given.length) problems.push(["chapterFirst"]);
  for (const chapter of given) {
    const chapTitle = line(chapter?.title, 256);
    if (!chapTitle || chapTitle.length > 256) problems.push(["chapterTitle"]);
    const videos: Lecture[] = [];
    for (const lecture of Array.isArray(chapter?.lectures) ? chapter.lectures.slice(0, 500) : []) {
      const { lecture: read, problem } = readLecture(lecture);
      if (read) videos.push(read); else problems.push(problem!);
    }
    chapters.push({ _id: new ObjectId(), chapTitle, videos, documentsLocked: false });
  }
  if (!open.uploadsOpen && chapters.some((ch) => ch.videos.length)) problems.push(["uploadsOff"]);
  if (problems.length) return { problems: problems.filter(([key], i) => problems.findIndex(([k]) => k === key) === i) };
  const now = new Date();
  const course: Course = { _id: new ObjectId(), ...values, students: 0, lecturesNumber: chapters.reduce((n, ch) => n + ch.videos.length, 0), chapters, documentsLocked: false, createdAt: now, updatedAt: now, __v: 0 };
  await (await c("courses")).insertOne(course);
  courseChanged(course._id);
  background("adminDid", () => adminDid(me, "course_created", { target: course.title, courseId: course._id }));
  return { made: { courseId: String(course._id), chapters: chapters.map((ch) => ({ id: String(ch._id), lectures: ch.videos.map((v) => String(v._id)) })) } };
};
export const editCourse = async (ctx: Ctx, id: string, input: CourseFields): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const { problems, values } = readCourse(input);
  if (problems.length) return { problems };
  const found = isId(id) ? await (await c("courses")).findOneAndUpdate({ _id: oid(id) }, { $set: { ...values, updatedAt: new Date() } }, { projection: { title: 1 } }) : null;
  if (!found) return no("courseMissing");
  courseChanged(id);
  background("adminDid", () => adminDid(me, "course_edited", { target: values.title, courseId: found._id }));
  return { note: "saved" };
};

const COVER = /^[a-f0-9]{32}\.(webp|jpg)$/;
/** A stored cover is two pictures. Only names this app gave are ever deleted. */
const dropCover = async (stored = "") => {
  const name = stored.split("/").pop() ?? "";
  if (COVER.test(name)) await Promise.all([name, name.replace(".", "-480.")].map((one) => send("DELETE", `thumbs/${one}`)));
};
const COVER_MB = 3;
/** Addresses for a new cover: the large picture and the small one for phones, both made by the admin's browser. */
export const coverUpload = async (ctx: Ctx, id: string, type: string, sizes: number[]): Promise<Did & { name?: string; pass?: string; files?: { url: string; headers: Record<string, string> }[] }> => {
  await mustAdmin(ctx);
  if (!(await settings()).coversOn) return no("coversOff");
  if (!isId(id)) return no("courseMissing");
  if (!["image/webp", "image/jpeg"].includes(type) || !Array.isArray(sizes) || sizes.length !== 2 || sizes.some((n) => !Number.isInteger(n) || n < 1 || n > COVER_MB * 1024 * 1024)) return no("coverFile");
  const name = `${randomHex(16)}.${type === "image/webp" ? "webp" : "jpg"}`;
  const headers = { "content-type": type };
  const files = await Promise.all([name, name.replace(".", "-480.")].map(async (one, i) => ({ url: await uploadUrl(`thumbs/${one}`, { seconds: 900, headers: { ...headers, "content-length": String(sizes[i]) } }), headers })));
  return { name, pass: sign("cover", `${id}.${name}`), files };
};
/** Puts an uploaded cover on its course, or takes the present one away when no name is given. */
export const setCover = async (ctx: Ctx, id: string, name: string, pass: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  if (!(await settings()).coversOn) return no("coversOff");
  if (!isId(id)) return no("courseMissing");
  if (name) {
    if (!COVER.test(name) || !safeEqual(pass, sign("cover", `${id}.${name}`))) return no("coverFile");
    const there = await Promise.all([name, name.replace(".", "-480.")].map((one) => sizeOf(`thumbs/${one}`)));
    if (there.some((size) => !size)) return no("coverFile");
  }
  const before = await (await c("courses")).findOneAndUpdate({ _id: oid(id) }, { $set: { thumbnail: name, updatedAt: new Date() } }, { projection: { title: 1, thumbnail: 1 }, returnDocument: "before" });
  if (!before) return no("courseMissing");
  courseChanged(id);
  if (before.thumbnail !== name) background("oldCover", () => dropCover(before.thumbnail));
  background("adminDid", () => adminDid(me, name ? "cover_set" : "cover_removed", { target: before.title, courseId: before._id }));
  return { note: name ? "coverSet" : "coverRemoved" };
};
/** The course, everybody's place in it and its files. The videos stay in the storage: nothing here can bring them back. */
export const deleteCourse = async (ctx: Ctx, id: string, password: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const course = isId(id) ? await (await c("courses")).findOne({ _id: oid(id) }, { projection: { title: 1, thumbnail: 1 } }) : null;
  if (!course) return no("courseMissing");
  const wrong = await again(ctx, me, password);
  if (wrong) return wrong;
  // Somebody's computer may be at work for this course: their hours are not thrown away.
  const coming = await videosComing(course._id);
  if (coming) return no("courseBusy", { n: coming });
  await (await c("courses")).deleteOne({ _id: course._id });
  courseChanged(course._id);
  await (await c("users")).updateMany({ courses: course._id }, { $pull: { courses: course._id } });
  await purgeFiles({ courseId: course._id });
  background("courseLeftovers", async () => {
    await courseDeleted(course._id);
    await Promise.all(["activitydays", "lectureprogresses", "filedownloads", "paymentrequests"].map(async (name) => (await c(name)).deleteMany({ courseId: course._id })));
    await dropCover(course.thumbnail);
  });
  background("adminDid", () => adminDid(me, "course_deleted", { target: course.title, courseId: course._id }));
  log.info("admin.course_deleted", { course: id, admin: me.id });
  return { redirect: "/admin/courses?done=deleted" };
};

export const addChapter = async (ctx: Ctx, id: string, typed: string): Promise<Did & { made?: Made }> => {
  const me = await mustAdmin(ctx);
  const chapTitle = line(typed, 256);
  if (!chapTitle || chapTitle.length > 256) return no("chapterTitle");
  const chapter: Chapter = { _id: new ObjectId(), chapTitle, videos: [], documentsLocked: false };
  const course = isId(id) ? await (await c("courses")).findOneAndUpdate({ _id: oid(id) }, { $push: { chapters: chapter }, $set: { updatedAt: new Date() } }, { projection: { title: 1 } }) : null;
  if (!course) return no("courseMissing");
  courseChanged(id);
  background("adminDid", () => adminDid(me, "chapter_added", { target: chapTitle, courseId: course._id }));
  return { note: "chapterAdded", made: { courseId: id, chapters: [{ id: String(chapter._id), lectures: [] }] } };
};
/** Puts a finished lecture into its chapter, at the end or at a given place, and tells the students. */
export const showLecture = async (me: Me, id: string, chapterId: string, lecture: Lecture, position?: number): Promise<"lectureAdded" | "lectureTwice" | "chapterMissing"> => {
  const courses = await c("courses");
  if (!isId(id) || !isId(chapterId)) return "chapterMissing";
  // The same upload sent twice (a lost answer, a double tap) must not become two lectures.
  const course = await courses.findOneAndUpdate({ _id: oid(id), "chapters._id": oid(chapterId), "chapters.videos.videoId": { $ne: lecture.videoId } }, { $push: { "chapters.$.videos": position === undefined ? lecture : { $each: [lecture], $position: position } }, $set: { updatedAt: new Date() } }, { projection: { title: 1 } });
  if (!course) return (await courses.findOne({ _id: oid(id), "chapters.videos.videoId": lecture.videoId }, { projection: { _id: 1 } })) ? "lectureTwice" : "chapterMissing";
  await recount(course._id);
  background("adminDid", () => adminDid(me, "lecture_added", { target: lecture.title, courseId: course._id }));
  background("lectureAdded", () => lectureAdded(me, course, lecture));
  return "lectureAdded";
};
/** A lecture whose folder was made by the encoding script and is uploaded already. */
export const addLecture = async (ctx: Ctx, id: string, chapterId: string, input: NewLecture): Promise<Did & { made?: Made }> => {
  const me = await mustAdmin(ctx);
  if (!(await settings()).uploadsOpen) return no("uploadsOff");
  const { lecture, problem } = readLecture(input);
  if (!lecture) return { problems: [problem!] };
  const outcome = await showLecture(me, id, chapterId, lecture);
  if (outcome !== "lectureAdded") return no(outcome);
  return { note: outcome, made: { courseId: id, chapters: [{ id: chapterId, lectures: [String(lecture._id)] }] } };
};
export const renamePart = async (ctx: Ctx, id: string, chapterId: string, lectureId: string, typed: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const title = line(typed, 256);
  if (!title || title.length > 256) return no(lectureId ? "lectureTitle" : "chapterTitle");
  if (!isId(id) || !isId(chapterId) || (lectureId && !isId(lectureId))) return no("chapterMissing");
  const changed = lectureId
    ? await (await c("courses")).updateOne({ _id: oid(id) }, { $set: { "chapters.$[ch].videos.$[v].title": title, updatedAt: new Date() } }, { arrayFilters: [{ "ch._id": oid(chapterId) }, { "v._id": oid(lectureId) }] })
    : await (await c("courses")).updateOne({ _id: oid(id), "chapters._id": oid(chapterId) }, { $set: { "chapters.$.chapTitle": title, updatedAt: new Date() } });
  if (!changed.matchedCount) return no("chapterMissing");
  courseChanged(id);
  background("adminDid", () => adminDid(me, lectureId ? "lecture_renamed" : "chapter_renamed", { target: title, courseId: oid(id) }));
  return { note: "saved" };
};
/** Takes the lecture out of the course, with its files and progress. Its video stays in the storage. */
export const deleteLecture = async (ctx: Ctx, id: string, chapterId: string, lectureId: string): Promise<Did> => {
  const me: Me = await mustAdmin(ctx);
  if (!isId(id) || !isId(chapterId) || !isId(lectureId)) return no("lectureMissing");
  const course = await (await c("courses")).findOneAndUpdate({ _id: oid(id), chapters: { $elemMatch: { _id: oid(chapterId), "videos._id": oid(lectureId) } } }, { $pull: { "chapters.$.videos": { _id: oid(lectureId) } } as never }, { projection: { title: 1, "chapters.videos._id": 1, "chapters.videos.title": 1 } });
  if (!course) return no("lectureMissing");
  await recount(course._id);
  const title = course.chapters.flatMap((ch) => ch.videos).find((v) => same(v._id, lectureId))?.title ?? "";
  background("adminDid", () => adminDid(me, "lecture_deleted", { target: title, courseId: course._id }));
  background("lectureLeftovers", async () => { await (await c("lectureprogresses")).deleteMany({ lectureId: oid(lectureId) }); });
  await purgeFiles({ courseId: course._id, videoId: oid(lectureId) });
  return { note: "lectureDeleted" };
};

const videoPath = (path: unknown) => {
  if (typeof path !== "string" || !path || path.length > 300) return null;
  const clean = path.replace(/\\/g, "/");
  return !clean.startsWith("/") && !clean.includes("..") && /^[a-zA-Z0-9_\-./]+$/.test(clean) && /\.(m3u8|ts|jpg|jpeg|png)$/i.test(clean) ? clean : null;
};
/** Addresses the browser uploads the pieces of one encoded video to. It asks for a few at a time, just before it needs them. */
export const videoUploadUrls = async (ctx: Ctx, input: Record<string, unknown>): Promise<{ urls: Record<string, string>; videoId: string } | { problem: "badVideoId" | "badFiles" | "taken" | "uploadsOff" }> => {
  await mustAdmin(ctx);
  if (!(await settings()).uploadsOpen) return { problem: "uploadsOff" };
  const { videoId, files } = input;
  if (typeof videoId !== "string" || !UUID.test(videoId)) return { problem: "badVideoId" };
  if (!Array.isArray(files) || !files.length || files.length > 500) return { problem: "badFiles" };
  const paths = files.map((file) => [file, videoPath(file)] as const);
  if (paths.some(([, path]) => !path)) return { problem: "badFiles" };
  // A stored lecture is never written over, also not by an admin. An empty address says: this piece is there already.
  const { taken, there } = await mayPut(videoId);
  if (taken) return { problem: "taken" };
  const seconds = 2 * 3600;
  return { videoId, urls: Object.fromEntries(await Promise.all(paths.map(async ([given, path]) => [given, there.has(path!) ? "" : await uploadUrl(`hls/${videoId.toLowerCase()}/${path}`, { bucket: env().r2.bucket, seconds })] as const))) };
};
