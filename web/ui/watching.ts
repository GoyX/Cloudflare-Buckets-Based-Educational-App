/** What the player knows and the lecture list shows: which lecture is on, and how far each one is. */
interface Watching { now: string | null; shares: Record<string, number> }
let state: Watching = { now: null, shares: {} };
const START = state;
const listeners = new Set<() => void>();
const put = (next: Watching) => { state = next; for (const tell of listeners) tell(); };
export const watching = {
  subscribe: (tell: () => void) => { listeners.add(tell); return () => void listeners.delete(tell); },
  get: () => state,
  atStart: () => START,
  open: (id: string | null) => put({ ...state, now: id }),
  share: (id: string, share: number) => { if ((state.shares[id] ?? -1) !== share) put({ ...state, shares: { ...state.shares, [id]: share } }); },
};
