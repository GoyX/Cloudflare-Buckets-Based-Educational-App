/** What the super admin sets in the app itself, and the notice shown on every student's home page. */
import { c } from "./db";
import { env } from "./env";

export interface Settings { signupsOpen: boolean; oneDeviceLimit: boolean; supportTelegramUrl: string; maxUploadMb: number; disabledFileTypes: string[]; loginMaxFailures: number; loginLockMinutes: number }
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

const defaults = (): Settings => ({ signupsOpen: true, oneDeviceLimit: true, supportTelegramUrl: env().telegramUrl, maxUploadMb: env().documents.maxMb, disabledFileTypes: env().documents.disabledTypes, loginMaxFailures: 10, loginLockMinutes: 15 });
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
