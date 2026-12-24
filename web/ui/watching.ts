/**
 * What the player knows and the lecture list shows: which lecture is on, and how far each one is. `marks` are what the server
 * answered when the student set or took back "finished"; they replace what the page was drawn with, `shares` only adds to it.
 */
interface Watching { now: string | null; shares: Record<string, number>; marks: Record<string, number> }
let state: Watching = { now: null, shares: {}, marks: {} };
const START = state;
const listeners = new Set<() => void>();
const put = (next: Watching) => { state = next; for (const tell of listeners) tell(); };
export const watching = {
  subscribe: (tell: () => void) => { listeners.add(tell); return () => void listeners.delete(tell); },
  get: () => state,
  atStart: () => START,
  open: (id: string | null) => put({ ...state, now: id }),
  share: (id: string, share: number) => { if ((state.shares[id] ?? -1) !== share) put({ ...state, shares: { ...state.shares, [id]: share } }); },
  /** Answers how to take it back. */
  mark: (marks: Record<string, number>) => {
    const before = state;
    const shares = Object.fromEntries(Object.entries(state.shares).filter(([id]) => !(id in marks)));
    put({ ...state, shares, marks: { ...state.marks, ...marks } });
    return () => put({ ...state, shares: before.shares, marks: before.marks });
  },
  shareOf: (now: Watching, x: { id: string; share: number }) => Math.max(now.marks[x.id] ?? x.share, now.shares[x.id] ?? 0),
};
