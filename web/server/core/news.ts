/**
 * "What's new": announcements with a moving picture that everyone they are for sees once, one after the other. Written by super
 * admins only, who choose for students and for admins whether they see one, and whether it also comes as a notification and as
 * an e-mail. Several can be shown at the same time, such as one for students and another for admins.
 */
import { text } from "@/text";
import { StorageError, listObjects, send, sizeOf, uploadUrl } from "../http/storage";
import { adminDid } from "./activity";
import { mailNews, newsMailReach, stopNewsMails } from "./campaigns";
import { ObjectId, c, isDuplicate, isId, oid } from "./db";
import { env } from "./env";
import { connected, tell, wires } from "./live";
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
/** `sent`: what has gone out for this id, as "students.mail", so that saving again tells nobody twice. A new `id` shows it to everyone again. */
interface Row extends News { _id: ObjectId; on: boolean; at: Date | null; to: Reach; sent: string[]; /** written before there could be several */ first?: boolean; createdAt: Date; updatedAt: Date }
type Stored = Omit<Row, "_id" | "at" | "createdAt" | "updatedAt"> & { key: string; at: string | null };
const WINDOW: Way = { on: true, notify: false, mail: false };
const EMPTY = { id: "", on: false, at: null, titleAr: "", bodyAr: "", titleEn: "", bodyEn: "", media: null, to: { students: WINDOW, admins: WINDOW }, sent: [] as string[] };
/** So many can be shown at once: nobody closes more windows than that. */
export const NEWS_AT_ONCE = 6;
const table = async () => (await c("announcements")) as unknown as import("mongodb").Collection<Row>;

/** There used to be one, kept among the settings. It stays there for the earlier version and is taken over once. */
const takeOver = async () => {
  const settings = await c("settings");
  const old = await settings.findOne({ key: "news" });
  if (!old?.id || old.moved === old.id) return;
  const now = new Date();
  const row = { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((key) => [key, old[key] ?? EMPTY[key as keyof typeof EMPTY]])), first: true, createdAt: old.createdAt ?? now, updatedAt: now };
  await (await table()).updateOne({ id: old.id }, { $setOnInsert: row as never }, { upsert: true }).catch((error) => { if (!isDuplicate(error)) throw error; });
  await settings.updateOne({ key: "news", id: old.id }, { $set: { moved: old.id } });
};
const stored = remembered(15_000, async (): Promise<Stored[]> => {
  await takeOver();
  const rows = await (await table()).find({}).sort({ createdAt: -1 }).limit(100).toArray();
  return rows.map(({ _id, at, createdAt: _, updatedAt: __, ...row }) => ({ ...EMPTY, ...row, key: String(_id), at: at?.toISOString() ?? null }));
});
const isLive = (one: Stored) => one.on && !!one.at && Date.parse(one.at) > Date.now() - DAYS * 86_400_000;
/** The newest first. */
const live = async () => (await stored()).filter(isLive).sort((a, b) => b.at!.localeCompare(a.at!));

type Reader = Pick<Me, "_id" | "admin">;
const isFor = (one: Stored, me: Pick<Reader, "admin">) => one.to[me.admin ? "admins" : "students"].on;
/** The id of the oldest news this person has not closed yet. Whoever joined later sees the app as it is, not what changed in it. */
export const unseenNews = async (me: Reader): Promise<string | null> => {
  const mine = (await live().catch(() => [])).filter((one) => isFor(one, me)).reverse();
  if (!mine.length) return null;
  const reader = await (await c("users")).findOne({ _id: me._id }, { projection: { newsSeen: 1, newsClosed: 1, createdAt: 1 } });
  if (!reader) return null;
  const closed = new Set([reader.newsSeen, ...(reader.newsClosed ?? [])]);
  return mine.find((one) => !closed.has(one.id) && Date.parse(one.at!) > (reader.createdAt?.getTime() ?? 0))?.id ?? null;
};
/** Everyone who has the app open learns at once what waits for them now. */
const tellReaders = async (only?: string) => {
  for (const id of connected(only ? [only] : undefined)) {
    const who = wires((x) => x.id === id)[0]?.who;
    if (who) tell((x) => x.id === id, { t: "pulse", news: await unseenNews({ _id: oid(id), admin: who.admin }) });
  }
};
export interface NewsItem { id: string; title: string; body: string; media: Media | null }
/** The one asked for, or the newest: its notification and its e-mail open it also for those who have closed it. */
export const news = async (ctx: Ctx, id?: string): Promise<NewsItem | null> => {
  const me = await must(ctx);
  const mine = (await live()).filter((one) => isFor(one, me));
  const now = mine.find((one) => one.id === id) ?? mine[0];
  if (!now) return null;
  const english = ctx.lang === "en" && !!now.titleEn;
  return { id: now.id, title: english ? now.titleEn : now.titleAr, body: english ? now.bodyEn : now.bodyAr, media: now.media };
};
export const newsSeen = async (ctx: Ctx, id: unknown) => {
  const me = await must(ctx);
  if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)) return false;
  const users = await c("users");
  await users.updateOne({ _id: me._id }, { $set: { newsSeen: id } });
  await users.updateOne({ _id: me._id, newsClosed: { $ne: id } }, { $push: { newsClosed: { $each: [id], $slice: -50 } } });
  background("newsNext", () => tellReaders(me.id)); // the next one, if there is one
  return true;
};

/** What the list shows: all of them, those on show first. */
export const newsPage = async (ctx: Ctx) => {
  await mustSuper(ctx);
  stored.forget();
  const all = (await stored()).map((one) => ({ key: one.key, title: one.titleAr, titleEn: one.titleEn, live: isLive(one), at: one.at, to: one.to }));
  return { items: [...all.filter((x) => x.live), ...all.filter((x) => !x.live)], days: DAYS, max: NEWS_AT_ONCE };
};
/** One of them to be changed, or an empty one for "new". Null when there is no such announcement. */
export const newsOne = async (ctx: Ctx, key: string) => {
  await mustSuper(ctx);
  stored.forget();
  const found = key === "new" ? { ...EMPTY, key: "" } : (await stored()).find((one) => one.key === key);
  return found ? { ...found, live: key !== "new" && isLive(found as Stored), days: DAYS, maxMb: NEWS_MB, mails: await newsMailReach() } : null;
};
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
const letter = (lang: "ar" | "en", id: string, title: string, body: string) => {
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
  return { lang, subject: title, blocks: [{ kind: "heading", text: title }, ...parts, { kind: "button", label: text(lang).mail.newsButton, url: `${env().baseUrl}/?news=${id}`, wide: false }] };
};
/** Sends what was chosen and has not gone out yet. Marked first, so that two presses, or two servers, send once. */
const deliver = async (me: Me, key: string) => {
  const all = await table();
  const now = await all.findOne({ _id: oid(key) });
  if (!now?.on || !now.at) return;
  const { at } = now;
  const once = async (mark: string, work: () => Promise<unknown>) => {
    const mine = { _id: now._id, id: now.id };
    if (!(await all.updateOne({ ...mine, sent: { $ne: mark } }, { $addToSet: { sent: mark } })).modifiedCount) return;
    try { await work(); } catch (error) { await all.updateOne(mine, { $pull: { sent: mark } }); throw error; }
  };
  const english = !!now.titleEn;
  for (const group of GROUPS) {
    if (now.to[group].notify) await once(`${group}.notify`, () => newsPublished(me, group, { id: now.id, titleAr: now.titleAr, titleEn: now.titleEn, at }));
    if (now.to[group].mail) await once(`${group}.mail`, () => mailNews(me, { id: now.id, group }, [
      { lang: english ? "ar" : "any", design: letter("ar", now.id, now.titleAr, now.bodyAr) },
      ...(english ? [{ lang: "en" as const, design: letter("en", now.id, now.titleEn, now.bodyEn) }] : []),
    ]));
  }
  stored.forget();
};
/** Lines in the list of notifications, and e-mails that have not left yet. */
const takeBack = (one: Pick<Stored, "id" | "first">, lines: readonly Group[], mails: readonly Group[]) => Promise.all([newsWithdrawn(one.id, lines, !!one.first), stopNewsMails(one.id, mails)]);
export type NewsAction = "publish" | "save" | "stop" | "delete";
export const saveNews = async (ctx: Ctx, action: string, key: string, wanted: Partial<Record<keyof News | "to", unknown>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  stored.forget();
  const all = await table();
  const now = await stored();
  const before = key ? now.find((one) => one.key === key) : undefined;
  if (key && (!isId(key) || !before)) return no("newsGone");
  const done = () => { stored.forget(); background("newsTold", () => tellReaders()); };
  if (action === "stop" || action === "delete") {
    if (!before) return no("newsGone");
    if (action === "stop") await all.updateOne({ _id: oid(key) }, { $set: { on: false, updatedAt: new Date() } }); else await all.deleteOne({ _id: oid(key) });
    await takeBack(before, GROUPS, GROUPS);
    done();
    background("adminDid", () => adminDid(me, action === "stop" ? "news_stopped" : "news_deleted", { target: before.titleAr }));
    return { note: action === "stop" ? "newsStopped" : "newsDeleted" };
  }
  const values = { titleAr: clean(wanted.titleAr, 100).replace(/\n/g, " "), bodyAr: clean(wanted.bodyAr, 2000), titleEn: clean(wanted.titleEn, 100).replace(/\n/g, " "), bodyEn: clean(wanted.bodyEn, 2000) };
  const problems: Said[] = [];
  if (!values.titleAr) problems.push(["newsTitle"]);
  if (!values.bodyAr) problems.push(["newsBody"]);
  if (!!values.titleEn !== !!values.bodyEn) problems.push(["newsEnglish"]);
  const to = readReach(wanted.to, before?.to ?? EMPTY.to);
  if (!GROUPS.some((group) => to[group].on)) problems.push(["newsNobody"]);
  const again = action === "publish" || !before; // a new id: everyone sees it, also those who closed the one before
  if (again && now.filter((one) => isLive(one) && one.key !== key).length >= NEWS_AT_ONCE) problems.push(["newsMany", { max: NEWS_AT_ONCE }]);
  let media: Media | null = null;
  const asked = wanted.media as Partial<Media> | null | undefined;
  if (asked) {
    const whole = (n: unknown) => Math.min(10_000, Math.max(1, Math.round(Number(n)) || 1));
    media = { name: String(asked.name), still: asked.still ? String(asked.still) : null, width: whole(asked.width), height: whole(asked.height) };
    const there = await Promise.all([media.name, ...(media.still ? [media.still] : [])].map(arrived));
    if (there.includes(false)) problems.push(["newsFile"]);
  }
  if (problems.length) return { problems };
  // What is no longer wanted is taken back. Showing it again to everyone replaces all of it.
  const quiet = GROUPS.filter((group) => again || !to[group].notify);
  const sent = again ? [] : before!.sent.filter((mark) => !quiet.some((group) => mark === `${group}.notify`));
  const at = new Date();
  const change = { ...values, media, to, sent, updatedAt: at, ...(again ? { id: randomHex(8), on: true, at } : {}) };
  const _id = before ? oid(before.key) : new ObjectId();
  if (before) await all.updateOne({ _id }, { $set: change }); else await all.insertOne({ _id, createdAt: at, ...change } as Row);
  if (before) await takeBack(before, quiet, GROUPS.filter((group) => again || !to[group].mail));
  if (again || isLive(before!)) await deliver(me, String(_id));
  done();
  background("adminDid", () => adminDid(me, again ? "news_published" : "news_edited", { target: values.titleAr }));
  return { note: again ? "newsPublished" : "saved" };
};
/** Files that belong to no announcement: replaced ones, and uploads that were never saved. A day later nobody is still looking at them. */
export const cleanNews = async () => {
  const bucket = env().r2.bucket;
  const { objects } = await listObjects("news/", bucket);
  if (!objects.length) return;
  await takeOver();
  const used = new Set<unknown>();
  for (const { media } of [...(await (await table()).find({}, { projection: { media: 1 } }).toArray()), ...((await (await c("settings")).find({ key: "news" }).toArray()) as unknown as Row[])]) { used.add(media?.name); used.add(media?.still); }
  for (const { key, at } of objects) {
    const name = key.slice("news/".length);
    if (!NEWS_FILE.test(name) || used.has(name) || !(at < Date.now() - 86_400_000)) continue;
    await send("DELETE", `news/${name}`).catch((err) => { if (!(err instanceof StorageError)) throw err; log.warn("news.clean_failed", { err }); });
  }
};
