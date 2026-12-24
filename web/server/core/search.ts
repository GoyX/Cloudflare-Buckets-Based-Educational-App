/** What the search on a student's device may know: only titles this student may see. */
import { isDone } from "./activity";
import type { IndexData } from "@/search/engine";
import { normalise, split, stem } from "@/search/words";
import { c } from "./db";
import { evaluate } from "./files-policy";
import { catalogue, outline } from "./courses";
import { throttle } from "./limits";
import { type Ctx, identify } from "./session";
import { meaningIsOn } from "./meaning";
import { remembered } from "./site";
import { sha256Hex } from "./tokens";

/** Groups of words that mean the same or belong together, for any subject. Admins write and correct them. */
export const ideas = remembered(60_000, async () => (await (await c("searchideas")).find({}, { projection: { words: 1 } }).limit(2000).toArray()).map((r) => r.words as string[]));

export const searchIndex = async (ctx: Ctx, known: string): Promise<IndexData | "same"> => {
  const [me, cards, groups] = await Promise.all([identify(ctx), catalogue(), ideas()]);
  const courses = (await Promise.all(cards.map((card) => outline(card.id)))).filter((x) => !!x);
  const mine = courses.filter((x) => me?.courses.includes(String(x._id)));
  const [progress, files] = me && mine.length
    ? await Promise.all([
        c("lectureprogresses").then((p) => p.find({ userId: me._id }, { projection: { lectureId: 1, doneAt: 1, completedAt: 1, reopenedAt: 1 } }).toArray()),
        c("coursedocuments").then((d) => d.find({ courseId: { $in: mine.map((x) => x._id) }, status: "ready", published: true }).sort({ courseId: 1, sortOrder: 1 }).limit(5000).toArray()),
      ])
    : [[], []];
  const seen = new Map(progress.map((p) => [String(p.lectureId), isDone(p) ? 2 : 1] as const));
  const data: IndexData = { v: "", courses: [], chapters: [], lectures: [], files: [], ideas: [] };
  const chapterAt = new Map<string, number>();
  courses.forEach((course, i) => {
    data.courses.push([String(course._id), course.title, mine.includes(course) ? 1 : 0]);
    for (const chapter of course.chapters ?? []) {
      chapterAt.set(String(chapter._id), data.chapters.length);
      data.chapters.push([i, chapter.chapTitle]);
      for (const v of chapter.videos ?? []) data.lectures.push([data.chapters.length - 1, String(v._id), v.title, Math.round(v.durationSeconds ?? 0), (seen.get(String(v._id)) ?? 0) as 0 | 1 | 2]);
    }
  });
  for (const file of files) {
    const i = courses.findIndex((x) => String(x._id) === String(file.courseId));
    const access = evaluate({ file, course: courses[i]!, enrolled: true });
    if (access.visible) data.files.push([i, chapterAt.get(String(file.chapterId)) ?? -1, file.videoId ? String(file.videoId) : "", access.downloadable ? String(file._id) : "", file.title, file.ext]);
  }
  // Only ideas that lead to something here are sent.
  const written = new Set([...data.courses.map((x) => x[1]), ...data.chapters.map((x) => x[1]), ...data.lectures.map((x) => x[2]), ...data.files.map((x) => x[4])].flatMap((title) => split(title).map(stem)));
  data.ideas = groups.filter((group) => group.some((words) => split(words).every((w) => written.has(stem(w)))));
  if (meaningIsOn()) data.meaning = 1;
  data.v = sha256Hex(JSON.stringify([me?.id ?? "", data])).slice(0, 16);
  return data.v === known ? "same" : data;
};

/** Questions nobody could answer, counted without who asked. They show which lectures or words are missing. */
export const searchMiss = async (ctx: Ctx, question: string) => {
  const words = normalise(question).slice(0, 40);
  if (words.length < 3 || /\d{5}/.test(words) || question.includes("@") || (await throttle("search-miss", ctx.ip, 20, 3_600_000))) return;
  await (await c("searchmisses")).updateOne({ words }, { $inc: { count: 1 }, $set: { lastAt: new Date() } }, { upsert: true });
};
