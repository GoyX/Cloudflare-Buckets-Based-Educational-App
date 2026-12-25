/** For super admins: who the admins are, who is kept out, and how the app behaves. Plus the second sign-in step, for every admin. */
import { adminText } from "@/text/admin";
import { adminDid } from "../activity";
import { c, isDuplicate, isId, oid } from "../db";
import { FILE_TYPES } from "../file-types";
import { throttle } from "../limits";
import { soon } from "../later";
import { changed as tellChanged } from "../live";
import { background, log } from "../log";
import { mfaBegin, mfaFinish, mfaOff, mfaState } from "../mfa";
import { type Ctx, forgetAllSessions, isSuper, mustAdmin, mustSuper, revokeAll } from "../session";
import { env } from "../env";
import { RULE_LIMITS, rulesOf } from "@/encoder/rules";
import { ICON_NAME, ICON_SIZES, type Place, isThere, newName, placeFor } from "../public-files";
import { FEATURES, type Feature } from "../features";
import { type Settings, markLook, privacy, saveIcon, saveMarkLook, savePrivacy, saveSettings, saveVideoRules, settings, siteIcon, videoRules } from "../site";
import { LIMITS, TEXT_MAX, lookOf } from "@/mark/look";
import { courseChanged } from "../courses";
import { type Did, type Said, again, byNumber, no } from "./common";

export const team = async (ctx: Ctx) => {
  await mustSuper(ctx);
  const rows = await (await c("users")).find({ $or: [{ admin: true }, { email: { $in: env().superAdmins } }] }, { projection: { password: 0, "mfa.secret": 0, "mfa.codes": 0 } }).sort({ userName: 1 }).limit(200).toArray();
  const all = rows.map((u) => ({ name: u.userName, email: u.email, number: u.userId ?? 0, twoStep: !!u.mfa?.on, superAdmin: isSuper(u) }));
  return { supers: all.filter((a) => a.superAdmin), admins: all.filter((a) => !a.superAdmin) };
};
export const addAdmin = async (ctx: Ctx, number: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const user = await byNumber(number.trim());
  if (!user) return no("studentMissing");
  if (user.deactivatedAt) return no("adminStopped");
  if (!user.verified) return no("adminUnverified");
  if (user.admin || isSuper(user)) return no("adminAlready");
  await (await c("users")).updateOne({ _id: user._id }, { $set: { admin: true, updatedAt: new Date() } });
  // They sign in again, as an admin.
  await revokeAll(user._id);
  await (await c("pushsubscriptions")).deleteMany({ userId: user._id });
  background("adminDid", () => adminDid(me, "admin_added", { target: user.userName, targetId: user._id }));
  log.info("admin.admin_added", { user: String(user._id), admin: me.id });
  return { note: "adminAdded" };
};
export const removeAdmin = async (ctx: Ctx, number: string, password: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const user = await byNumber(number);
  if (!user) return no("studentMissing");
  if (isSuper(user)) return no("superFixed");
  if (!user.admin) return no("notAnAdmin");
  const wrong = await again(ctx, me, password);
  if (wrong) return wrong;
  await (await c("users")).updateOne({ _id: user._id }, { $set: { admin: false, sessionLimitExempt: false, updatedAt: new Date() }, $unset: { mfa: 1 } });
  await revokeAll(user._id);
  await (await c("notifications")).deleteMany({ userId: user._id, kind: "chat" });
  await (await c("pushsubscriptions")).deleteMany({ userId: user._id });
  background("adminDid", () => adminDid(me, "admin_removed", { target: user.userName, targetId: user._id }));
  log.info("admin.admin_removed", { user: String(user._id), admin: me.id });
  return { note: "adminRemoved" };
};

export const blocks = async (ctx: Ctx) => {
  await mustSuper(ctx);
  const rows = await (await c("blocks")).find({}).sort({ createdAt: -1 }).limit(500).toArray();
  return rows.map((b) => ({ id: String(b._id), type: b.type as "ip" | "device", value: b.value as string, reason: (b.reason ?? "") as string, at: (b.createdAt?.toISOString() ?? null) as string | null }));
};
export const block = async (ctx: Ctx, type: string, typed: string, reason: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const value = typed.trim();
  if (type !== "ip" && type !== "device") return no("blockType");
  if (!value || value.length > 100) return no("blockValue");
  const now = new Date();
  try {
    await (await c("blocks")).updateOne({ type, value }, { $setOnInsert: { type, value, reason: reason.trim().slice(0, 300), blockedBy: me._id, createdAt: now, updatedAt: now, __v: 0 } }, { upsert: true });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  forgetAllSessions(); // it works from the next request on
  background("adminDid", () => adminDid(me, "blocked", { target: `${type}: ${value}` }));
  return { note: "blocked" };
};
export const unblock = async (ctx: Ctx, id: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  const gone = isId(id) ? await (await c("blocks")).findOneAndDelete({ _id: oid(id) }) : null;
  if (gone) background("adminDid", () => adminDid(me, "unblocked", { target: `${gone.type}: ${gone.value}` }));
  return { note: "unblocked" };
};

export const RANGES = { maxUploadMb: [1, 500], loginMaxFailures: [3, 50], loginLockMinutes: [1, 1440] } as const;
const isTelegram = (value: string) => { if (value.length > 200 || !URL.canParse(value)) return false; const url = new URL(value); return url.protocol === "https:" && ["t.me", "telegram.me"].includes(url.hostname) && !url.username && !url.password; };
export const settingsPage = async (ctx: Ctx) => { await mustSuper(ctx); return { values: await settings(), fileTypes: FILE_TYPES, privacy: await privacy(), mark: await markLook(), video: await videoRules(), icon: await siteIcon() }; };
const isWeb = (value: string) => { if (value.length > 200 || !URL.canParse(value)) return false; const url = new URL(value); return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password; };
export const PRIVACY_MAX = 20_000;
export const changePrivacy = async (ctx: Ctx, wanted: { ar: string; en: string }): Promise<Did> => {
  const me = await mustSuper(ctx);
  const clean = (value: string) => value.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim();
  const values = { ar: clean(wanted.ar), en: clean(wanted.en) };
  if (values.ar.length > PRIVACY_MAX || values.en.length > PRIVACY_MAX) return no("privacyLong", { max: PRIVACY_MAX });
  await savePrivacy(values);
  background("adminDid", () => adminDid(me, "privacy_changed"));
  return { note: "saved" };
};
export const changeMark = async (ctx: Ctx, wanted: Record<string, unknown>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const { look, wrong } = lookOf(wanted);
  if (wrong.length) return { problems: wrong.map((name): Said => (name === "tint" ? ["markTint"] : name === "text" ? ["markText", { max: TEXT_MAX }] : name === "stay" && Number(wanted.stay) >= Number(wanted.every) ? ["markStay"] : [`mark_${name}`, { min: LIMITS[name][0], max: LIMITS[name][1] }])) };
  await saveMarkLook(look);
  background("adminDid", () => adminDid(me, "settings_changed", { target: adminText("ar").settings.mark.title }));
  return { note: "saved" };
};
/** For the pages where videos are chosen: what is allowed is said before the work begins. */
export const newVideoRules = async (ctx: Ctx) => { await mustAdmin(ctx); return videoRules(); };
export const changeVideo = async (ctx: Ctx, wanted: Record<string, unknown>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const { rules, wrong } = rulesOf(wanted);
  if (wrong.length) return { problems: wrong.map((name): Said => (name === "none" ? ["video_none"] : name === "maxHeight" || name === "over" ? ["video_choice"] : [`video_${name}`, { min: RULE_LIMITS[name][0], max: RULE_LIMITS[name][1] }])) };
  await saveVideoRules(rules);
  background("adminDid", () => adminDid(me, "settings_changed", { target: adminText("ar").settings.video.title }));
  return { note: "saved" };
};
type Own = Omit<Settings, Feature>;
/** One section at a time: what is not sent stays as it is. */
export const changeSettings = async (ctx: Ctx, wanted: Partial<{ signupsOpen: boolean; oneDeviceLimit: boolean; coversOn: boolean; creditText: string; creditUrl: string; supportTelegramUrl: string; fileTypes: string[] } & Record<keyof typeof RANGES, string>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const values: Partial<Own> = {};
  for (const key of ["signupsOpen", "oneDeviceLimit", "coversOn"] as const) if (wanted[key] !== undefined) values[key] = wanted[key] === true;
  if (wanted.creditText !== undefined) values.creditText = wanted.creditText.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  for (const key of ["creditUrl", "supportTelegramUrl"] as const) if (wanted[key] !== undefined) values[key] = wanted[key].trim();
  if (wanted.fileTypes) { const { fileTypes } = wanted; values.disabledFileTypes = FILE_TYPES.filter((type) => !fileTypes.includes(type)); }
  for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) if (wanted[key] !== undefined) values[key] = Number(wanted[key]);
  const problems: Said[] = values.supportTelegramUrl === undefined || isTelegram(values.supportTelegramUrl) ? [] : [["telegramLink"]];
  if (values.creditUrl && !isWeb(values.creditUrl)) problems.push(["creditUrl"]);
  if ((values.creditText ?? "").length > 60) problems.push(["creditText", { max: 60 }]);
  for (const [key, [min, max]] of Object.entries(RANGES) as [keyof typeof RANGES, readonly [number, number]][]) { const value = values[key]; if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) problems.push([key, { min, max }]); }
  if (problems.length) return { problems };
  const before = await settings();
  const changed = (Object.keys(values) as (keyof typeof values)[]).filter((key) => String(values[key]) !== String(before[key]));
  await saveSettings(values);
  if (changed.includes("coversOn")) courseChanged("");
  if (changed.length) background("adminDid", () => adminDid(me, "settings_changed", { target: changed.map((key) => adminText("ar").settings.names[key]).join("، ") }));
  return { note: "saved" };
};
/** What the whole app offers right now. Every function that does one of these things looks here first. */
export const changeFeatures = async (ctx: Ctx, wanted: Partial<Record<Feature, unknown>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const before = await settings();
  const values = Object.fromEntries(FEATURES.map((name) => [name, wanted[name] === true])) as Record<Feature, boolean>;
  const names = adminText("ar").settings.names;
  const changed = FEATURES.filter((name) => values[name] !== before[name]);
  await saveSettings(values);
  if (changed.length) tellChanged("settings"); // buttons appear and go on every open page
  if (changed.length) background("adminDid", () => adminDid(me, "settings_changed", { target: changed.map((name) => `${names[name]}: ${values[name] ? "✓" : "✗"}`).join("، ") }));
  if (changed.includes("bulkMailOpen") && values.bulkMailOpen) soon(1000); // what waited goes on
  return { note: "saved" };
};

const ICON_BYTES = 2 * 1024 * 1024;
/** The browser makes the sizes; here each gets an address that takes exactly that file. */
export const iconUpload = async (ctx: Ctx, sizes: unknown): Promise<Did & { name?: string; files?: Place[] }> => {
  await mustSuper(ctx);
  if (!Array.isArray(sizes) || sizes.length !== ICON_SIZES.length || sizes.some((n) => !Number.isInteger(n) || n < 1 || n > ICON_BYTES)) return no("iconFile");
  const name = newName();
  return { name, files: await Promise.all(ICON_SIZES.map((size, i) => placeFor("icon", `${name}-${size}.png`, "image/png", sizes[i]))) };
};
/** An empty name brings back the icon the app comes with. */
export const setIcon = async (ctx: Ctx, name: string): Promise<Did> => {
  const me = await mustSuper(ctx);
  if (name && (!ICON_NAME.test(name) || (await Promise.all(ICON_SIZES.map((size) => isThere("icon", `${name}-${size}.png`)))).includes(false))) return no("iconFile");
  await saveIcon(name || null);
  background("adminDid", () => adminDid(me, "settings_changed", { target: adminText("ar").settings.icon.title }));
  return { note: name ? "iconSaved" : "iconRemoved" };
};

export const twoStep = async (ctx: Ctx) => {
  const me = await mustAdmin(ctx);
  const now = await mfaState(me);
  return { ...now, setup: now.on ? null : mfaBegin(me) };
};
export const twoStepOn = async (ctx: Ctx, setup: string, code: string): Promise<Did & { codes?: string[] }> => {
  const me = await mustAdmin(ctx);
  if (await throttle("mfa-setup", me.id, 10, 15 * 60_000)) return no("triesMany", { minutes: 15 });
  if ((await mfaState(me)).on) return no("twoStepAlready");
  const codes = await mfaFinish(me, setup, code);
  if (!codes) return no("codeWrong");
  background("adminDid", () => adminDid(me, "two_step_on"));
  return { codes };
};
export const twoStepOff = async (ctx: Ctx, password: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const wrong = await again(ctx, me, password);
  if (wrong) return wrong;
  await mfaOff(me);
  background("adminDid", () => adminDid(me, "two_step_off"));
  return { note: "twoStepOff" };
};
