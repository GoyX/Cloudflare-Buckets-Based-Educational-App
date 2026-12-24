/** The splash screen, and the words or picture at its bottom. Everyone sees it; super admins write it. */
import { LIMITS, LINE_MAX, PICTURE_KB, SPLASH, type Splash, splashOf } from "@/splash/look";
import { adminDid } from "./activity";
import { type Did, type Said, no } from "./admin/common";
import { c } from "./db";
import { background } from "./log";
import { PICTURES, type Place, SLIDE_FILE, cleanFolder, isThere, newName, placeFor } from "./public-files";
import { type Ctx, mustSuper } from "./session";
import { remembered, settings, siteIcon } from "./site";

export const splashLook = remembered(15_000, async (): Promise<Splash> => { const row = await (await c("settings")).findOne({ key: "splash" }); return row ? { ...SPLASH, ...row.look } : SPLASH; });
/** For what is drawn around every page: whether courses have covers, which icon stands for the site, and its splash screen. */
export const appearance = async () => { const [{ coversOn }, icon, splash] = await Promise.all([settings(), siteIcon(), splashLook()]); return { covers: coversOn, icon, splash }; };
export const splashPage = async (ctx: Ctx) => { await mustSuper(ctx); splashLook.forget(); return splashLook(); };
export const splashUpload = async (ctx: Ctx, type: string, size: number): Promise<Did & { file?: Place & { name: string } }> => {
  await mustSuper(ctx);
  if (!Object.hasOwn(PICTURES, type) || type === "image/gif") return no("slideType");
  if (!Number.isInteger(size) || size < 1 || size > PICTURE_KB * 1024) return no("splashSize", { max: PICTURE_KB });
  const name = `${newName()}.${PICTURES[type]}`;
  return { file: { name, ...(await placeFor("splash", name, type, size)) } };
};
export const saveSplash = async (ctx: Ctx, wanted: Partial<Record<keyof Splash, unknown>>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const { look, wrong } = splashOf(wanted ?? {}, SLIDE_FILE);
  if (wrong.length) return { problems: wrong.map((name): Said => { const range = name === "splash_seconds" ? LIMITS.seconds : name === "splash_lift" ? LIMITS.lift : LIMITS.wide; return [name, { min: range[0], max: name === "splash_text" ? LINE_MAX : range[1] }]; }) };
  if (look.picture && look.picture !== (await splashLook()).picture && !(await isThere("splash", look.picture))) return no("splash_picture");
  const now = new Date();
  await (await c("settings")).updateOne({ key: "splash" }, { $set: { look, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  splashLook.forget();
  background("adminDid", () => adminDid(me, "splash_changed"));
  return { note: "splashSaved" };
};
export const cleanSplash = () => cleanFolder("splash", async () => { splashLook.forget(); const { picture } = await splashLook(); return (name) => name === picture; });
