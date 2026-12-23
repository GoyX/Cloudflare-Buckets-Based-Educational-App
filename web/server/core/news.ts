/** "What's new": one announcement with a moving picture that each student sees once. Written by super admins only. */
import { StorageError, listObjects, send, sizeOf, uploadUrl } from "../http/storage";
import { adminDid } from "./activity";
import { c } from "./db";
import { env } from "./env";
import { background, log } from "./log";
import { type Ctx, type Me, mustSuper, must } from "./session";
import { remembered } from "./site";
import { randomHex } from "./tokens";
import { type Did, type Said, no } from "./admin/common";

/** Half the students come back after weeks; nobody wants last season's news then. */
const DAYS = 30;
export const NEWS_MB = 20;
const TYPES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "image/gif": "gif", "image/webp": "webp", "image/png": "png", "image/jpeg": "jpg" };
export const NEWS_FILE = /^[a-f0-9]{32}\.(mp4|webm|gif|webp|png|jpg)$/;
export const newsType = (name: string) => Object.keys(TYPES).find((type) => name.endsWith(`.${TYPES[type]}`))!;

export interface Media { name: string; still: string | null; width: number; height: number }
export interface News { id: string; titleAr: string; bodyAr: string; titleEn: string; bodyEn: string; media: Media | null }
type Stored = News & { on: boolean; at: string | null };
const EMPTY: Stored = { id: "", on: false, at: null, titleAr: "", bodyAr: "", titleEn: "", bodyEn: "", media: null };

const stored = remembered(15_000, async (): Promise<Stored> => {
  const row = await (await c("settings")).findOne({ key: "news" });
  return row ? { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((key) => [key, row[key] ?? EMPTY[key as keyof Stored]])), at: row.at?.toISOString() ?? null } as Stored : EMPTY;
});
const live = async () => { const now = await stored(); return now.on && now.at && Date.parse(now.at) > Date.now() - DAYS * 86_400_000 ? now : null; };

/** The id of news this person has not closed yet. Whoever joined later sees the app as it is, not what changed in it. */
export const unseenNews = async (me: Me): Promise<string | null> => {
  const now = await live().catch(() => null);
  if (!now) return null;
  const waits = await (await c("users")).findOne({ _id: me._id, newsSeen: { $ne: now.id }, createdAt: { $lt: new Date(now.at!) } }, { projection: { _id: 1 } });
  return waits ? now.id : null;
};
export interface NewsItem { id: string; title: string; body: string; media: Media | null }
export const news = async (ctx: Ctx): Promise<NewsItem | null> => {
  await must(ctx);
  const now = await live();
  if (!now) return null;
  const english = ctx.lang === "en" && !!now.titleEn;
  return { id: now.id, title: english ? now.titleEn : now.titleAr, body: english ? now.bodyEn : now.bodyAr, media: now.media };
};
export const newsSeen = async (ctx: Ctx, id: unknown) => {
  const me = await must(ctx);
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)) return false;
  await (await c("users")).updateOne({ _id: me._id }, { $set: { newsSeen: id } });
  return true;
};

export const newsPage = async (ctx: Ctx) => { await mustSuper(ctx); stored.forget(); return { ...(await stored()), live: !!(await live()), days: DAYS, maxMb: NEWS_MB }; };
/** Addresses for the file and for its still picture, which stands in for it until it plays and where motion is not wanted. */
export const newsUpload = async (ctx: Ctx, type: string, size: number, still: { type: string; size: number } | null): Promise<Did & { files?: { name: string; url: string; headers: Record<string, string> }[] }> => {
  await mustSuper(ctx);
  const wanted = [{ type, size }, ...(still ? [still] : [])];
  if (wanted.some((x) => !Object.hasOwn(TYPES, x.type)) || (still && !/^image\/(webp|png|jpeg)$/.test(still.type))) return no("newsType");
  if (wanted.some((x) => !Number.isInteger(x.size) || x.size < 1 || x.size > NEWS_MB * 1024 * 1024)) return no("newsSize", { max: NEWS_MB });
  return {
    files: await Promise.all(wanted.map(async (x) => {
      const name = `${randomHex(16)}.${TYPES[x.type]}`;
      return { name, url: await uploadUrl(`news/${name}`, { seconds: 900, headers: { "content-type": x.type, "content-length": String(x.size) } }), headers: { "content-type": x.type } };
    })),
  };
};

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const arrived = async (name: string) => NEWS_FILE.test(name) && !!(await sizeOf(`news/${name}`));
export const saveNews = async (ctx: Ctx, action: string, wanted: Partial<Record<keyof News, unknown>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const before = await stored();
  const settings = await c("settings");
  const save = async (values: object) => {
    const now = new Date();
    await settings.updateOne({ key: "news" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
    stored.forget();
  };
  if (action === "stop") {
    await save({ on: false });
    background("adminDid", () => adminDid(me, "news_stopped", { target: before.titleAr }));
    return { note: "newsStopped" };
  }
  const values = { titleAr: clean(wanted.titleAr, 100).replace(/\n/g, " "), bodyAr: clean(wanted.bodyAr, 2000), titleEn: clean(wanted.titleEn, 100).replace(/\n/g, " "), bodyEn: clean(wanted.bodyEn, 2000) };
  const problems: Said[] = [];
  if (!values.titleAr) problems.push(["newsTitle"]);
  if (!values.bodyAr) problems.push(["newsBody"]);
  if (!!values.titleEn !== !!values.bodyEn) problems.push(["newsEnglish"]);
  let media: Media | null = null;
  const asked = wanted.media as Partial<Media> | null | undefined;
  if (asked) {
    const whole = (n: unknown) => Math.min(10_000, Math.max(1, Math.round(Number(n)) || 1));
    media = { name: String(asked.name), still: asked.still ? String(asked.still) : null, width: whole(asked.width), height: whole(asked.height) };
    const there = await Promise.all([media.name, ...(media.still ? [media.still] : [])].map(arrived));
    if (there.includes(false)) problems.push(["newsFile"]);
  }
  if (problems.length) return { problems };
  const again = action === "publish"; // a new id: everyone sees it, also those who closed the one before
  await save({ ...values, media, ...(again ? { id: randomHex(8), on: true, at: new Date() } : {}) });
  background("adminDid", () => adminDid(me, again ? "news_published" : "news_edited", { target: values.titleAr }));
  return { note: again ? "newsPublished" : "saved" };
};
/** Files that belong to no announcement: replaced ones, and uploads that were never saved. A day later nobody is still looking at them. */
export const cleanNews = async () => {
  const bucket = env().r2.bucket;
  const { objects } = await listObjects("news/", bucket);
  if (!objects.length) return;
  stored.forget();
  const { media } = await stored();
  for (const { key, at } of objects) {
    const name = key.slice("news/".length);
    if (!NEWS_FILE.test(name) || name === media?.name || name === media?.still || !(at < Date.now() - 86_400_000)) continue;
    await send("DELETE", `news/${name}`).catch((err) => { if (!(err instanceof StorageError)) throw err; log.warn("news.clean_failed", { err }); });
  }
};
