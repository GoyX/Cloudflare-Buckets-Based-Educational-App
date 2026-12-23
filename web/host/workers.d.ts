/** The few parts of the Workers runtime this app uses. */
declare module "cloudflare:workers" {
  export class DurableObject { constructor(ctx: never, env: never); protected ctx: { storage: { getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void> } } }
  export const env: Record<string, unknown>;
  export const waitUntil: (work: Promise<unknown>) => void;
}
