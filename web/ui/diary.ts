/**
 * The last errors and pages of this tab. It stays in the tab, and is sent only together with a support
 * message the student writes, where the form says so.
 */
interface Entry { t: string; l: string; p: string; m: string }
const KEY = "ohs:v1:log";
const MAX = 60;
let entries: Entry[] | null = null;
let last = { sign: "", text: "", times: 1 };
const all = () => { if (!entries) { try { const raw = JSON.parse(sessionStorage.getItem(KEY) ?? "[]"); entries = Array.isArray(raw) ? raw : []; } catch { entries = []; } } return entries; };
const pathOf = (address: string) => { try { const url = new URL(address, location.href); return (url.origin === location.origin ? "" : url.origin) + url.pathname; } catch { return address.split("?")[0]!.slice(0, 200); } };
const textOf = (value: unknown) => { if (value instanceof Error) return `${value.name}: ${value.message}`; if (typeof value === "string") return value; try { return JSON.stringify(value) ?? String(value); } catch { return String(value); } };

const note = (level: "info" | "warn" | "error" | "network", message: string) => {
  try {
    const text = message.replace(/\s+/g, " ").replace(/(password|token|secret|authorization|cookie)\s*[=:]\s*\S+/gi, "$1=[hidden]").slice(0, 280);
    const list = all();
    const sign = `${level}|${location.pathname}|${text}`;
    const newest = list.at(-1);
    if (sign === last.sign && newest) { last.times++; newest.m = `${last.text} (x${last.times})`; } else { last = { sign, text, times: 1 }; list.push({ t: new Date().toISOString(), l: level, p: location.pathname.replace(/^\/(verify|reset-password)\/.*/, "/$1"), m: text }); }
    list.splice(0, list.length - MAX);
    sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* a diary must never break the page */ }
};

let started = false;
const start = () => {
  if (started) return;
  started = true;
  for (const level of ["error", "warn"] as const) {
    const original = console[level];
    console[level] = (...args: unknown[]) => { note(level, args.map(textOf).join(" ")); original.apply(console, args); };
  }
  addEventListener("error", (e) => {
    const target = e.target as (HTMLElement & { src?: string; href?: string }) | null;
    if (target && target !== (window as unknown) && target.tagName) note("error", `failed to load <${target.tagName.toLowerCase()}> ${pathOf(target.src || target.href || "")}`);
    else note("error", `${e.message || "script error"} @${pathOf(e.filename ?? "")}:${e.lineno ?? 0}`);
  }, true);
  addEventListener("unhandledrejection", (e) => note("error", `unhandled promise rejection: ${textOf(e.reason)}`));
  addEventListener("offline", () => note("network", "browser went offline"));
  addEventListener("online", () => note("network", "browser is back online"));
  // Requests that failed, seen from the browser's own list instead of wrapping fetch.
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries() as PerformanceResourceTiming[]) if (e.responseStatus >= 400) note("network", `${pathOf(e.name)} -> ${e.responseStatus}`); }).observe({ type: "resource", buffered: true });
  } catch { /* older browsers */ }
};
export const diary = { note, start, entries: () => all().slice() };
