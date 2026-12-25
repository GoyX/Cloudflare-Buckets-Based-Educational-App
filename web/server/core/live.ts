/**
 * Who has the app open right now, and how they are told that something changed: one open connection for each open app, held
 * by the host (host/node.ts, host/worker.ts). Nothing asks "is there anything new?" any more. A message that cannot be
 * delivered is lost on purpose: whoever connects again is told how things stand (core/lines.ts).
 */
export interface Who { id: string; sid: string; ip: string; /** the sign-in ends then, in ms */ until: number; admin: boolean; superAdmin: boolean; /** the app is on the screen, not behind another one */ on: boolean; /** whose chat is on the screen */ with: string }
/** One open connection. `keep` writes down a changed `who`; the host may forget everything else about it. */
export interface Wire { who: Who; keep(): void; send(message: string): void; close(code: number): void; /** ms since anything was heard */ silent(): number }
/** Told when a connection is ended. After "again" the app connects anew at once, after "out" it shows that it was signed out. */
export const ENDED = { out: 4401, again: 4000 } as const;

let open: () => Iterable<Wire> = () => [];
export const useWires = (fn: typeof open) => { open = fn; };
export const wires = (test: (who: Who) => boolean = () => true) => [...open()].filter((wire) => test(wire.who));

export type Told =
  /** Numbers and news; only what is named has changed. `about` says what it was, so that a page that shows it can fetch itself anew. */
  | { t: "pulse"; count?: number; chats?: number; desk?: number; news?: string | null; about?: string }
  | { t: "changed"; what: string }
  | { t: "chat"; with: string; person: unknown; thread: unknown; chats: number }
  | { t: "typing"; with: string }
  | { t: "person"; id: string; online: boolean; seenAt: string }
  | { t: "answer"; n: number; status: number; body: object };
const say = (wire: Wire, message: Told) => { try { wire.send(JSON.stringify(message)); } catch { /* it is just closing */ } };
export const tellWire = say;
export const tell = (to: (who: Who) => boolean, message: Told) => { for (const wire of wires(to)) say(wire, message); };
/** Which of these people have the app open. Nothing is asked of the database for the others. */
export const connected = (ids?: readonly string[]) => { const all = new Set(wires().map((wire) => wire.who.id)); return ids ? [...new Set(ids)].filter((id) => all.has(id)) : [...all]; };
export const isHere = (id: string) => wires((who) => who.on && who.id === id).length > 0;
export const isReading = (id: string, partner: string) => wires((who) => who.on && who.id === id && who.with === partner).length > 0;
export const end = (test: (who: Who) => boolean, code: number) => { for (const wire of wires(test)) wire.close(code); };
/** Something changed for everybody who has the app open, such as the notice on the home page. */
export const changed = (what: string, to: (who: Who) => boolean = () => true) => tell(to, { t: "changed", what });
