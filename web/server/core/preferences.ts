/** Which push messages a student wants, and when. The list in the app always shows everything. */
import { type Notice, type User, c } from "./db";
import { type Ctx, must } from "./session";
import { settings } from "./site";

export const CATEGORIES = ["files", "lecture", "status", "support", "payment"] as const;
type Reader = Pick<User, "quiet"> | null | undefined;
/** "What's new" is one of the announcements: whoever wants none of those is not disturbed by it either. */
export const wants = (reader: Reader, kind: Notice["kind"]) => !reader?.quiet?.categories?.includes(kind === "news" ? "status" : kind);
/** Quiet hours are whole hours in Baghdad time; "22 to 7" runs over midnight. */
export const isQuiet = (reader: Reader, now = new Date()) => {
  const { from, to } = reader?.quiet ?? {};
  if (from === undefined || to === undefined || from === to) return false;
  const hour = new Date(now.getTime() + 3 * 3_600_000).getUTCHours();
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
};
export const preferences = async (ctx: Ctx) => {
  const me = await must(ctx);
  const quiet = (await (await c("users")).findOne({ _id: me._id }, { projection: { quiet: 1 } }))?.quiet;
  return { open: (await settings()).pushOpen, off: quiet?.categories ?? [], from: quiet?.from ?? null, to: quiet?.to ?? null };
};
const hour = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) < 24 ? (value as number) : undefined);
export const savePreferences = async (ctx: Ctx, wanted: { off: string[]; from: number | null; to: number | null }) => {
  const me = await must(ctx);
  const [from, to] = [hour(wanted.from), hour(wanted.to)];
  const quiet = { categories: CATEGORIES.filter((k) => wanted.off.includes(k)), ...(from !== undefined && to !== undefined ? { from, to } : {}) };
  await (await c("users")).updateOne({ _id: me._id }, { $set: { quiet } });
};
