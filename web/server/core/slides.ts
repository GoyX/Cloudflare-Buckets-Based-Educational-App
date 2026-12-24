/** The slides at the top of the home page. Written by super admins; without one that is shown, the page starts as it always did. */
import { adminDid } from "./activity";
import { type Did, type Said, no } from "./admin/common";
import { c } from "./db";
import { background } from "./log";
import { PICTURES, type Place, SLIDE_FILE, cleanFolder, isThere, newName, placeFor } from "./public-files";
import { type Ctx, mustSuper } from "./session";
import { remembered } from "./site";

export const SLIDES_MAX = 10;
export const SLIDE_MB = 8;
export const SECONDS = [3, 60] as const;
export interface Slide { id: string; on: boolean; image: string; still: string | null; width: number; height: number; alt: string; altEn: string; title: string; titleEn: string; text: string; textEn: string; showTitle: boolean; showText: boolean; link: string; showButton: boolean; button: string; buttonEn: string }
export interface SlideLook { auto: boolean; seconds: number; loop: boolean; arrows: boolean; dots: boolean; shape: "wide" | "normal" }
export interface Slides { on: boolean; items: Slide[]; look: SlideLook }
const LOOK: SlideLook = { auto: true, seconds: 6, loop: true, arrows: true, dots: true, shape: "wide" };
const EMPTY: Slides = { on: true, items: [], look: LOOK };

const stored = remembered(15_000, async (): Promise<Slides> => {
  const row = await (await c("settings")).findOne({ key: "slides" });
  return row ? { on: row.on !== false, items: (row.items ?? []) as Slide[], look: { ...LOOK, ...row.look } } : EMPTY;
});
/** Only what is drawn: a title that is switched off never leaves the server. */
export interface ShownSlide { id: string; image: string; still: string | null; width: number; height: number; alt: string; title: string; text: string; link: string; button: string }
export const shownSlides = async (lang: "ar" | "en"): Promise<{ items: ShownSlide[]; look: SlideLook } | null> => {
  const now = await stored().catch(() => EMPTY); // the page is worth more than its slides
  const say = (own: string, english: string) => (lang === "en" && english) || own;
  const items = now.on ? now.items.filter((s) => s.on).map((s) => ({ id: s.id, image: s.image, still: s.still, width: s.width, height: s.height, alt: say(s.alt, s.altEn), title: s.showTitle ? say(s.title, s.titleEn) : "", text: s.showText ? say(s.text, s.textEn) : "", link: s.link, button: s.link && s.showButton ? say(s.button, s.buttonEn) : "" })) : [];
  return items.length ? { items, look: now.look } : null;
};
export const slidesPage = async (ctx: Ctx) => { await mustSuper(ctx); stored.forget(); return { ...(await stored()), max: SLIDES_MAX, maxMb: SLIDE_MB }; };

/** Addresses for a picture and, for a moving one, its still: that is shown to people who do not want motion. */
export const slideUpload = async (ctx: Ctx, type: string, size: number, still: { type: string; size: number } | null): Promise<Did & { files?: (Place & { name: string })[] }> => {
  await mustSuper(ctx);
  const wanted = [{ type, size }, ...(still ? [still] : [])];
  if (wanted.some((x) => !Object.hasOwn(PICTURES, x.type)) || still?.type === "image/gif") return no("slideType");
  if (wanted.some((x) => !Number.isInteger(x.size) || x.size < 1 || x.size > SLIDE_MB * 1024 * 1024)) return no("slideSize", { max: SLIDE_MB });
  return { files: await Promise.all(wanted.map(async (x) => { const name = `${newName()}.${PICTURES[x.type]}`; return { name, ...(await placeFor("slides", name, x.type, x.size)) }; })) };
};

/** A page of this site, or a safe address elsewhere. Nothing that could run a script. */
export const slideLink = (raw: string): string | null => {
  const value = raw.trim();
  if (!value) return "";
  if (value.length > 500 || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  if (value.startsWith("/")) return value.startsWith("//") ? null : value;
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password ? url.href : null;
};
const line = (value: unknown, max: number, lines = false) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const whole = (value: unknown) => Math.min(10_000, Math.max(1, Math.round(Number(value)) || 1));
export const saveSlides = async (ctx: Ctx, wanted: { on?: unknown; items?: unknown; look?: Partial<Record<keyof SlideLook, unknown>> }): Promise<Did> => {
  const me = await mustSuper(ctx);
  const raw = Array.isArray(wanted?.items) ? (wanted.items as Partial<Record<keyof Slide, unknown>>[]) : [];
  if (raw.length > SLIDES_MAX) return no("slidesMany", { max: SLIDES_MAX });
  const problems: Said[] = [];
  const items = raw.map((s, i): Slide => {
    const n = i + 1;
    const link = slideLink(String(s.link ?? ""));
    if (link === null) problems.push(["slideLink", { n }]);
    const image = String(s.image ?? ""), still = s.still ? String(s.still) : null;
    if (!SLIDE_FILE.test(image) || (still && !SLIDE_FILE.test(still))) problems.push(["slideFile", { n }]);
    const slide = { id: /^[a-z0-9]{6,16}$/.test(String(s.id)) ? String(s.id) : newName().slice(0, 10), on: s.on === true, image, still, width: whole(s.width), height: whole(s.height), alt: line(s.alt, 160), altEn: line(s.altEn, 160), title: line(s.title, 100), titleEn: line(s.titleEn, 100), text: line(s.text, 400, true), textEn: line(s.textEn, 400, true), showTitle: s.showTitle === true, showText: s.showText === true, link: link ?? "", showButton: s.showButton === true, button: line(s.button, 40), buttonEn: line(s.buttonEn, 40) };
    if (slide.showTitle && !slide.title) problems.push(["slideTitle", { n }]);
    if (slide.showText && !slide.text) problems.push(["slideText", { n }]);
    if (slide.showButton && (!slide.button || !String(s.link ?? "").trim())) problems.push(["slideButton", { n }]);
    // A picture that leads somewhere needs a name for people who cannot see it.
    if (slide.link && !(slide.showTitle && slide.title) && !(slide.showButton && slide.button) && !slide.alt) problems.push(["slideAlt", { n }]);
    return slide;
  });
  const look = wanted.look ?? {};
  const seconds = Number(look.seconds);
  if (!Number.isInteger(seconds) || seconds < SECONDS[0] || seconds > SECONDS[1]) problems.push(["slideSeconds", { min: SECONDS[0], max: SECONDS[1] }]);
  if (problems.length) return { problems };
  const known = new Set((await stored()).items.flatMap((s) => [s.image, s.still]));
  const there = await Promise.all(items.map(async (s) => (await Promise.all([s.image, ...(s.still ? [s.still] : [])].map(async (name) => known.has(name) || isThere("slides", name)))).every(Boolean)));
  if (there.includes(false)) return no("slideFile", { n: there.indexOf(false) + 1 });
  const now = new Date();
  await (await c("settings")).updateOne({ key: "slides" }, { $set: { on: wanted.on === true, items, look: { auto: look.auto === true, seconds, loop: look.loop === true, arrows: look.arrows === true, dots: look.dots === true, shape: look.shape === "normal" ? "normal" : "wide" }, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  stored.forget();
  background("adminDid", () => adminDid(me, "slides_changed", { target: items.map((s) => s.title || s.alt).filter(Boolean).join("، ") }));
  return { note: "slidesSaved" };
};
export const cleanSlides = () => cleanFolder("slides", async () => { stored.forget(); const names = new Set((await stored()).items.flatMap((s) => [s.image, s.still])); return (name) => names.has(name); });
