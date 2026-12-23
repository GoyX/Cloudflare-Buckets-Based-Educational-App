/** One JSON line per event. Never pass passwords, tokens, cookies, e-mails, IP addresses or raw URLs. */
import { env } from "./env";

const ORDER = ["debug", "info", "warn", "error"];
const write = (level: string, msg: string, fields: Record<string, unknown> = {}) => {
  if (ORDER.indexOf(level) < ORDER.indexOf(env().logLevel)) return;
  const { err, ...rest } = fields;
  const error = err instanceof Error ? { error: `${err.name}: ${err.message}`.slice(0, 300), stack: level === "error" ? err.stack?.split("\n").slice(1, 5).map((l) => l.trim()) : undefined } : err ? { error: String(err).slice(0, 300) } : {};
  console[level === "error" ? "error" : "log"](JSON.stringify({ ts: new Date().toISOString(), level, msg, ...rest, ...error }));
};
export const log = {
  info: (msg: string, fields?: Record<string, unknown>) => write("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write("error", msg, fields),
};

/** Work that must neither delay nor fail the request that caused it. The host keeps the process alive until it is done. */
const running = new Set<Promise<unknown>>();
let keepAlive: (work: Promise<unknown>) => void = () => {};
export const onBackgroundWork = (fn: typeof keepAlive) => { keepAlive = fn; };
export const background = (label: string, work: () => Promise<unknown>) => {
  const job = Promise.resolve().then(work).catch((err) => log.warn("background.failed", { label, err })).finally(() => running.delete(job));
  running.add(job);
  keepAlive(job);
};
export const settled = async () => { while (running.size) await Promise.all([...running]); };
