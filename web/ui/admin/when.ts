/** Times and sizes as the admin area writes them: Baghdad time, Latin digits. */
import type { AdminText } from "@/text/admin";
import { clock, fill } from "@/text/fill";

export type Lang = "ar" | "en";
const place = (lang: Lang) => (lang === "ar" ? "ar-IQ-u-nu-latn" : "en-GB");
export const date = (value: string | null, lang: Lang) => (value ? new Date(value).toLocaleDateString(place(lang), { timeZone: "Asia/Baghdad", year: "numeric", month: "short", day: "numeric" }) : "—");
export const when = (value: string | null, lang: Lang) => (value ? new Date(value).toLocaleString(place(lang), { timeZone: "Asia/Baghdad", dateStyle: "medium", timeStyle: "short" }) : "—");
export const number = (value: number, lang: Lang) => new Intl.NumberFormat(place(lang), { maximumFractionDigits: 2 }).format(value);
/** 5400 -> "1 h 30 min"; under a minute still says something. */
export const spent = (seconds: number, t: Pick<AdminText["reports"], "under" | "hm" | "m">) => {
  const minutes = Math.round((seconds || 0) / 60);
  if (!minutes) return seconds ? t.under : fill(t.m, { m: 0 });
  return minutes >= 60 ? fill(t.hm, { h: Math.floor(minutes / 60), m: minutes % 60 }) : fill(t.m, { m: minutes });
};
/** "iPhone · Safari" is what an admin needs from a browser's long name. */
export const device = (ua: string, t: Pick<AdminText["record"], "unknownDevice" | "otherDevice">) => {
  if (!ua) return t.unknownDevice;
  const system = ["iPhone", "iPad", "Android", "Windows"].find((s) => ua.includes(s)) ?? (/Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : t.otherDevice);
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /OPR\//.test(ua) ? "Opera" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  return browser ? `${system} · ${browser}` : system;
};
/** Where each equal part of a lecture begins. */
export const placeLabels = (parts: number, duration: number) => Array.from({ length: parts }, (_, i) => clock((i * duration) / parts));
