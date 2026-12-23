/** How pages and endpoints reach the core. Each host puts its own way there on `globalThis` before the first request. */
import type { Answer, Core, Name } from "./core";

type Rest<F> = F extends (ctx: never, ...rest: infer R) => unknown ? R : [];
export type Value<N extends Name> = Awaited<ReturnType<Core[N]>>;
declare global { var __ohsRun: ((name: string, args: unknown[]) => Promise<Answer<unknown>>) | undefined }

export const ask = async <N extends Name>(name: N, ctx: import("./core/session").Ctx, ...args: Rest<Core[N]>): Promise<Answer<Value<N>>> => {
  if (!globalThis.__ohsRun) throw new Error("the host did not connect the core");
  try { return (await globalThis.__ohsRun(name, [ctx, ...args])) as Answer<Value<N>>; } catch { return { failed: true }; }
};
