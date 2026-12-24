/**
 * "What's new": one announcement with a moving picture that everyone it is for sees once. Written by super admins only, who
 * choose for students and for admins whether they see it, and whether it also comes as a notification and as an e-mail.
 */
import { text } from "@/text";
import { StorageError, listObjects, send, sizeOf, uploadUrl } from "../http/storage";
import { adminDid } from "./activity";
import { mailNews, newsMailReach, stopNewsMails } from "./campaigns";
import { c } from "./db";
import { env } from "./env";
import { background, log } from "./log";
import { newsPublished, newsWithdrawn } from "./notify";
import { type Ctx, GROUPS, type Group, type Me, mustSuper, must } from "./session";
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
/** The window, and with it a notification and an e-mail. Without the window there is neither. */
export interface Way { on: boolean; notify: boolean; mail: boolean }
export type Reach = Record<Group, Way>;
/** `sent`: what has gone out for this id, as "students.mail", so that saving again tells nobody twice. */
type Stored = News & { on: boolean; at: string | null; to: Reach; sent: string[] };
const WINDOW: Way = { on: true, notify: false, mail: false };
const EMPTY: Stored = { id: "", on: false, at: null, titleAr: "", bodyAr: "", titleEn: "", bodyEn: "", media: null, to: { students: WINDOW, admins: WINDOW }, sent: [] };

const stored = remembered(15_000, async (): Promise<Stored> => {
  const row = await (await c("settings")).findOne({ key: "news" });
  return row ? { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((key) => [key, row[key] ?? EMPTY[key as keyof Stored]])), at: row.at?.toISOString() ?? null } as Stored : EMPTY;
});
const live = async () => { const now = await stored(); return now.on && now.at && Date.parse(now.at) > Date.now() - DAYS * 86_400_000 ? now : null; };

const isFor = (now: Stored, me: Me) => now.to[me.admin ? "admins" : "students"].on;
/** The id of news this person has not closed yet. Whoever joined later sees the app as it is, not what changed in it. */
export const unseenNews = async (me: Me): Promise<string | null> => {
  const now = await live().catch(() => null);
  if (!now || !isFor(now, me)) return null;
  const waits = await (await c("users")).findOne({ _id: me._id, newsSeen: { $ne: now.id }, createdAt: { $lt: new Date(now.at!) } }, { projection: { _id: 1 } });
  return waits ? now.id : null;
};
export interface NewsItem { id: string; title: string; body: string; media: Media | null }
export const news = async (ctx: Ctx): Promise<NewsItem | null> => {
  const me = await must(ctx);
  const now = await live();
  if (!now || !isFor(now, me)) return null;
  const english = ctx.lang === "en" && !!now.titleEn;
  return { id: now.id, title: english ? now.titleEn : now.titleAr, body: english ? now.bodyEn : now.bodyAr, media: now.media };
};
export const newsSeen = async (ctx: Ctx, id: unknown) => {
  const me = await must(ctx);
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)) return false;
  await (await c("users")).updateOne({ _id: me._id }, { $set: { newsSeen: id } });
  return true;
};

export const newsPage = async (ctx: Ctx) => { await mustSuper(ctx); stored.forget(); return { ...(await stored()), live: !!(await live()), days: DAYS, maxMb: NEWS_MB, mails: await newsMailReach() }; };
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
const readReach = (raw: unknown, before: Reach): Reach => {
  if (!raw || typeof raw !== "object") return before;
  const way = (group: Group): Way => { const w = (raw as Record<string, Partial<Way> | undefined>)[group]; const on = w?.on === true; return { on, notify: on && w?.notify === true, mail: on && w?.mail === true }; };
  return { students: way("students"), admins: way("admins") };
};
/** The text of the window as parts of an e-mail. Its film or picture is not kept for good, so it stays in the app. */
const letter = (lang: "ar" | "en", title: string, body: string) => {
  const blocks: ({ kind: "heading" | "text" | "list"; text: string })[] = [];
  for (const line of body.split("\n")) {
    const [, mark, said] = /^(- |# )?(.*)$/.exec(line)!;
    const kind = mark === "- " ? "list" : mark === "# " ? "heading" : "text";
    const last = blocks.at(-1);
    if (last?.kind === kind && kind !== "heading") last.text += `\n${said}`; else blocks.push({ kind, text: said! });
  }
  // A message holds forty parts; a text in more pieces than that goes as it was written.
  const full = blocks.filter((block) => block.text.trim());
  const parts = full.length > 36 ? [{ kind: "text", text: body }] : full;
  return { lang, subject: title, blocks: [{ kind: "heading", text: title }, ...parts, { kind: "button", label: text(lang).mail.newsButton, url: `${env().baseUrl}/?news=1`, wide: false }] };
};
/** Sends what was chosen and has not gone out yet. Marked first, so that two presses, or two servers, send once. */
const deliver = async (me: Me) => {
  stored.forget();
  const now = await stored();
  const settings = await c("settings");
  const once = async (mark: string, work: () => Promise<unknown>) => {
    const mine = { key: "news", id: now.id };
    if (!(await settings.updateOne({ ...mine, sent: { $ne: mark } }, { $addToSet: { sent: mark } } as never)).modifiedCount) return;
    try { await work(); } catch (error) { await settings.updateOne(mine, { $pull: { sent: mark } } as never); throw error; }
  };
  const english = !!now.titleEn;
  for (const group of GROUPS) {
    if (now.to[group].notify) await once(`${group}.notify`, () => newsPublished(me, group, { titleAr: now.titleAr, titleEn: now.titleEn, at: new Date(now.at!) }));
    if (now.to[group].mail) await once(`${group}.mail`, () => mailNews(me, { id: now.id, group }, [
      { lang: english ? "ar" : "any", design: letter("ar", now.titleAr, now.bodyAr) },
      ...(english ? [{ lang: "en" as const, design: letter("en", now.titleEn, now.bodyEn) }] : []),
    ]));
  }
  stored.forget();
};
export const saveNews = async (ctx: Ctx, action: string, wanted: Partial<Record<keyof News | "to", unknown>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  stored.forget();
  const before = await stored();
  const settings = await c("settings");
  const save = async (values: object) => {
    const now = new Date();
    await settings.updateOne({ key: "news" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
    stored.forget();
  };
  if (action === "stop") {
    await save({ on: false });
    await Promise.all([newsWithdrawn(GROUPS), stopNewsMails(GROUPS)]);
    background("adminDid", () => adminDid(me, "news_stopped", { target: before.titleAr }));
    return { note: "newsStopped" };
  }
  const values = { titleAr: clean(wanted.titleAr, 100).replace(/\n/g, " "), bodyAr: clean(wanted.bodyAr, 2000), titleEn: clean(wanted.titleEn, 100).replace(/\n/g, " "), bodyEn: clean(wanted.bodyEn, 2000) };
  const problems: Said[] = [];
  if (!values.titleAr) problems.push(["newsTitle"]);
  if (!values.bodyAr) problems.push(["newsBody"]);
  if (!!values.titleEn !== !!values.bodyEn) problems.push(["newsEnglish"]);
  const to = readReach(wanted.to, before.to);
  if (!GROUPS.some((group) => to[group].on)) problems.push(["newsNobody"]);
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
  // What is no longer wanted is taken back: lines in the list, and e-mails that have not left. New news replaces both.
  const quiet = GROUPS.filter((group) => again || !to[group].notify);
  const sent = again ? [] : before.sent.filter((mark) => !quiet.some((group) => mark === `${group}.notify`));
  await save({ ...values, media, to, sent, ...(again ? { id: randomHex(8), on: true, at: new Date() } : {}) });
  await Promise.all([newsWithdrawn(quiet), stopNewsMails(GROUPS.filter((group) => again || !to[group].mail))]);
  if (again || (await live())) await deliver(me);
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
