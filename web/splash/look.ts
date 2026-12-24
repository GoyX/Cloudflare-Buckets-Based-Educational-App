/** The splash screen: what it may look like, where it opens, and its one piece of HTML, used by the pages, the offline page and the preview alike. */
export const SCREENS = ["home", "courses", "watch", "account", "door", "admin"] as const;
export type Screen = (typeof SCREENS)[number];
const PATHS: Record<Screen, string> = { home: "$", courses: "(?:courses?|search)(?:/|$)", watch: "watch/", account: "(?:profile|notifications|support|payment|privacy)(?:/|$)", door: "(?:login|signup|forgot-password|reset-password|change-password|verify)(?:/|$)", admin: "(?:dashboard|admin|manage)(?:/|$)" };
export const WHERE = ["splash", "some", "all"] as const;
export const SIZES = ["small", "normal", "large"] as const;
export const SIDES = ["start", "center", "end"] as const;
export const KINDS = ["text", "picture", "none"] as const;
export const LINES_MAX = 4;
export const LINE_MAX = 60;
export const LIMITS = { seconds: [0.5, 4], lift: [0, 40], wide: [40, 280] } as const;
export const PICTURE_KB = 300;
export interface Line { text: string; size: (typeof SIZES)[number] }
export interface Splash {
  on: boolean; seconds: number;
  /** Where the app has to be opened for the splash to play. */ everywhere: boolean; screens: Screen[];
  /** What stands at the bottom, and whether it is also at the end of pages. */ kind: (typeof KINDS)[number]; lines: Line[]; picture: string | null; alt: string;
  side: (typeof SIDES)[number]; /** per cent of the screen's height */ lift: number; /** the picture's width in pixels */ wide: number;
  where: (typeof WHERE)[number]; whereScreens: Screen[];
}
export const SPLASH: Splash = { on: true, seconds: 1.2, everywhere: false, screens: ["home"], kind: "text", lines: [{ text: "from", size: "small" }, { text: "Westkern Productions", size: "normal" }], picture: null, alt: "", side: "center", lift: 4, wide: 120, where: "splash", whereScreens: [] };

const pattern = (screens: readonly Screen[]) => (screens.length ? `^/(?:${screens.map((s) => PATHS[s]).join("|")})` : "^$");
/** As text, so that the service worker can ask the same question. */
export const splashPattern = (look: Splash) => (look.on ? (look.everywhere ? "^/" : pattern(look.screens)) : "^$");
export const splashOn = (look: Splash, path: string) => new RegExp(splashPattern(look)).test(path);
export const creditOn = (look: Splash, path: string) => look.where === "all" || (look.where === "some" && new RegExp(pattern(look.whereScreens)).test(path));

const safe = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** The words or picture at the bottom; empty when there is nothing to show. */
export const creditHtml = (look: Splash, picture = look.picture && `/splash/${look.picture}`) =>
  look.kind === "picture" ? (picture ? `<img src="${safe(picture)}" alt="${safe(look.alt)}" style="width:${look.wide}px">` : "")
  : look.kind === "text" ? look.lines.map((line) => `<span dir="auto" data-size="${line.size}">${safe(line.text)}</span>`).join("") : "";
export const splashHtml = (look: Splash, logo: string, picture?: string | null) => {
  const credit = creditHtml(look, picture);
  return `<img class="splash-logo" src="${safe(logo)}" alt="" width="96" height="96" fetchpriority="high">${credit && `<div class="credit splash-credit" data-side="${look.side}" style="--lift:${look.lift}">${credit}</div>`}`;
};
/** In a page it waits in a template: its pictures are only fetched when it plays. */
export const splashInside = (...of: Parameters<typeof splashHtml>) => `<template>${splashHtml(...of)}</template>`;

/**
 * Runs before the first drawing. Without scripts nothing is shown, so nobody is ever stuck behind it. It plays once when the app
 * is opened, not at every page: this tab remembers that, and nothing about the person. It leaves when the pictures have been
 * seen long enough and the page is there; however slow the network, 2.5 seconds later at the latest.
 */
export const splashScript = (play: string, look: Splash) => `(function(play,hold){var d=document,h=d.documentElement,s=d.getElementById("splash"),seen;try{seen=sessionStorage.getItem("ohs:v1:opened");sessionStorage.setItem("ohs:v1:opened","1")}catch(e){return}
if(!play||!s||seen||(d.referrer&&d.referrer.indexOf(location.origin+"/")===0))return;s.innerHTML=s.firstChild.innerHTML;h.setAttribute("data-splash","on");
var wait=function(ms){return new Promise(function(r){setTimeout(r,ms)})},there=new Promise(function(r){if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",r);else r()}),drawn=[].map.call(s.querySelectorAll("img"),function(i){return i.decode().catch(function(){})});
Promise.race([Promise.all([there,Promise.race([Promise.all(drawn),wait(1000)]).then(function(){return wait(hold)})]),wait(hold+2500)]).then(function(){h.setAttribute("data-splash","out");return wait(600)}).then(function(){h.removeAttribute("data-splash");dispatchEvent(new Event("ohs:splash"))})})(${play},${Math.round(look.seconds * 1000)})`;

const between = (value: unknown, [min, max]: readonly [number, number]) => { const n = Number(value); return value !== "" && Number.isFinite(n) && n >= min && n <= max ? n : null; };
const oneOf = <T extends string>(all: readonly T[], value: unknown): T | null => all.find((x) => x === value) ?? null;
const some = (value: unknown) => SCREENS.filter((s) => Array.isArray(value) && value.includes(s));
export type Wrong = "splash_seconds" | "splash_lift" | "splash_wide" | "splash_text" | "splash_picture" | "splash_screens" | "splash_choice";
/** What was sent, made whole; what is not allowed is named. */
export const splashOf = (raw: Partial<Record<keyof Splash, unknown>>, file: RegExp): { look: Splash; wrong: Wrong[] } => {
  const wrong: Wrong[] = [];
  const need = <T>(value: T | null, name: Wrong, other: T): T => { if (value === null && !wrong.includes(name)) wrong.push(name); return value ?? other; };
  const kind = need(oneOf(KINDS, raw.kind), "splash_choice", SPLASH.kind);
  const lines = (Array.isArray(raw.lines) ? (raw.lines as Partial<Line>[]) : []).slice(0, LINES_MAX).map((line) => ({ text: String(line?.text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim(), size: oneOf(SIZES, line?.size) ?? "normal" })).filter((line) => line.text);
  if (lines.some((line) => line.text.length > LINE_MAX) || (kind === "text" && !lines.length)) wrong.push("splash_text");
  const picture = file.test(String(raw.picture ?? "")) ? String(raw.picture) : null;
  if (kind === "picture" && !picture) wrong.push("splash_picture");
  const look: Splash = {
    on: raw.on === true, seconds: need(between(raw.seconds, LIMITS.seconds), "splash_seconds", SPLASH.seconds), everywhere: raw.everywhere === true, screens: some(raw.screens), kind, lines, picture, alt: String(raw.alt ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100),
    side: need(oneOf(SIDES, raw.side), "splash_choice", SPLASH.side), lift: need(between(raw.lift, LIMITS.lift), "splash_lift", SPLASH.lift), wide: need(between(raw.wide, LIMITS.wide), "splash_wide", SPLASH.wide), where: need(oneOf(WHERE, raw.where), "splash_choice", SPLASH.where), whereScreens: some(raw.whereScreens),
  };
  if ((look.on && !look.everywhere && !look.screens.length) || (look.where === "some" && !look.whereScreens.length)) wrong.push("splash_screens");
  return { look, wrong };
};
