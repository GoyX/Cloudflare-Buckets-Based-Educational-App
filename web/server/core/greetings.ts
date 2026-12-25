/** The first line of the home page, in the super admin's own words for each part of the day. Where nothing is written, the plain greeting of the app stands (text/). */
import { type Part, PARTS } from "@/text/parts-of-day";
import { adminDid } from "./activity";
import { type Did, type Said } from "./admin/common";
import { c } from "./db";
import { changed } from "./live";
import { background } from "./log";
import { type Ctx, mustSuper } from "./session";
import { remembered } from "./site";

export const GREETING_MAX = 80;
export const GREETINGS_MAX = 20;
const LANGS = ["ar", "en"] as const;
export type Greetings = Record<Part, string[]>;
type Stored = Record<(typeof LANGS)[number], Greetings>;

const read = (raw: unknown): Greetings => Object.fromEntries(PARTS.map((part) => { const list = (raw as Partial<Greetings> | undefined)?.[part]; return [part, Array.isArray(list) ? list.filter((x) => typeof x === "string" && x) : []]; })) as Greetings;
const stored = remembered(15_000, async (): Promise<Stored> => { const row = await (await c("settings")).findOne({ key: "greetings" }); return { ar: read(row?.ar), en: read(row?.en) }; });
/** Only the parts that are written. The page is worth more than its first line. */
export const greetings = async (lang: "ar" | "en"): Promise<Partial<Greetings>> => { const now = await stored().catch(() => null); return now ? Object.fromEntries(Object.entries(now[lang]).filter(([, list]) => list.length)) : {}; };

export const greetingsPage = async (ctx: Ctx) => { await mustSuper(ctx); stored.forget(); return { ...(await stored()), max: GREETING_MAX }; };
/** One greeting for each line, as they are typed. */
export const saveGreetings = async (ctx: Ctx, wanted: Record<string, unknown>): Promise<Did> => {
  const me = await mustSuper(ctx);
  const problems: Said[] = [];
  const lines = (value: unknown) => [...new Set((typeof value === "string" ? value : "").split("\n").map((line) => line.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim()).filter(Boolean))];
  const values = Object.fromEntries(LANGS.map((lang) => [lang, Object.fromEntries(PARTS.map((part) => [part, lines(wanted[`${lang}-${part}`])]))])) as Stored;
  const all = LANGS.flatMap((lang) => Object.values(values[lang]));
  if (all.some((list) => list.length > GREETINGS_MAX)) problems.push(["greetingMany", { max: GREETINGS_MAX }]);
  if (all.flat().some((line) => line.length > GREETING_MAX)) problems.push(["greetingLong", { max: GREETING_MAX }]);
  if (problems.length) return { problems };
  const now = new Date();
  await (await c("settings")).updateOne({ key: "greetings" }, { $set: { ...values, updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } }, { upsert: true });
  stored.forget();
  changed("settings");
  background("adminDid", () => adminDid(me, "greetings_changed"));
  return { note: "saved" };
};
