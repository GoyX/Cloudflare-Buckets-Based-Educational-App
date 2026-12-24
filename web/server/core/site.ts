/** What the super admin sets in the app itself, and the notice shown on every student's home page. */
import { c } from "./db";
import { env } from "./env";
import { type VideoRules, rulesOf } from "@/encoder/rules";
import { type Look, lookOf } from "@/mark/look";

export interface Settings { signupsOpen: boolean; /** new courses may be made */ coursesOpen: boolean; /** new lectures and files may be added; what was begun is always finished */ uploadsOpen: boolean; oneDeviceLimit: boolean; supportTelegramUrl: string; maxUploadMb: number; disabledFileTypes: string[]; loginMaxFailures: number; loginLockMinutes: number; coversOn: boolean; creditText: string; creditUrl: string }
export const LEVELS = ["info", "warning", "maintenance"] as const;
export interface AppStatus { active: boolean; level: (typeof LEVELS)[number]; message: string; updatedAt: string | null }

/** Small things read on almost every request, remembered for a few seconds. When the database cannot answer, the last value is used. */
export const remembered = <T>(ms: number, load: () => Promise<T>) => {
  let value: T | undefined;
  let until = 0;
  let loading: Promise<T> | null = null;
  const read = async () => {
    if (value !== undefined && until > Date.now()) return value;
    loading ??= load().then((v) => { value = v; until = Date.now() + ms; return v; }).finally(() => { loading = null; });
    try { return await loading; } catch (error) { if (value !== undefined) return value; throw error; }
  };
  return Object.assign(read, { forget: () => { until = 0; } });
};

const defaults = (): Settings => ({ signupsOpen: true, coursesOpen: true, uploadsOpen: true, oneDeviceLimit: true, supportTelegramUrl: env().telegramUrl, maxUploadMb: env().documents.maxMb, disabledFileTypes: env().documents.disabledTypes, loginMaxFailures: 10, loginLockMinutes: 15, coversOn: false, creditText: "westkern.github.io", creditUrl: "https://westkern.github.io" });
export const settings = remembered(15_000, async (): Promise<Settings> => {
  const base = defaults();
  const row = await (await c("settings")).findOne({ key: "main" });
  if (!row) return base;
  return Object.fromEntries(Object.entries(base).map(([key, value]) => [key, row[key] ?? value])) as unknown as Settings;
});
export const saveSettings = async (values: Settings) => {
  const now = new Date();
  await (await c("settings")).updateOne({ key: "main" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  settings.forget();
};

/** How a course's cover is given to a screen: undefined while covers are turned off, null when the course has none. */
export const covers = async () => { const { coversOn } = await settings(); return (name?: string): string | null | undefined => (coversOn ? name || null : undefined); };

/** For the grey shapes that stand in for a page: whether they have a cover. */
export const appearance = async () => ({ covers: (await settings()).coversOn });

/** The privacy notice in the super admin's own words. Empty until one is written. */
export interface Privacy { ar: string; en: string }
export const privacy = remembered(15_000, async (): Promise<Privacy> => { const row = await (await c("settings")).findOne({ key: "privacy" }); return { ar: row?.ar ?? "", en: row?.en ?? "" }; });
export const savePrivacy = async (values: Privacy) => {
  const now = new Date();
  await (await c("settings")).updateOne({ key: "privacy" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  privacy.forget();
};
/** The notice in the reader's language, or in the other one when only that is written. */
export const privacyPage = async (ctx: { lang: string }) => { const now = await privacy(); return { text: ctx.lang === "en" ? now.en || now.ar : now.ar || now.en }; };

/** The number over the videos. */
export const markLook = remembered(15_000, async (): Promise<Look> => lookOf((await (await c("settings")).findOne({ key: "mark" })) ?? {}).look);
export const saveMarkLook = async (values: Look) => {
  const now = new Date();
  await (await c("settings")).updateOne({ key: "mark" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  markLook.forget();
};

/** What new videos may be, and which versions are made of them. */
export const videoRules = remembered(15_000, async (): Promise<VideoRules> => rulesOf((await (await c("settings")).findOne({ key: "video" })) ?? {}).rules);
export const saveVideoRules = async (values: VideoRules) => {
  const now = new Date();
  await (await c("settings")).updateOne({ key: "video" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  videoRules.forget();
};

export const status = remembered(15_000, async (): Promise<AppStatus> => {
  const row = await (await c("appstatuses")).findOne({ key: "main" });
  return { active: !!row?.active, level: LEVELS.includes(row?.level) ? row!.level : "info", message: row?.message ?? "", updatedAt: row?.updatedAt?.toISOString() ?? null };
});
export const notice = async () => { const now = await status(); return now.active && now.message ? { level: now.level, message: now.message, updatedAt: now.updatedAt } : null; };
export const saveStatus = async (values: Partial<Pick<AppStatus, "active" | "level" | "message">>) => {
  const now = new Date();
  await (await c("appstatuses")).updateOne({ key: "main" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  status.forget();
};
