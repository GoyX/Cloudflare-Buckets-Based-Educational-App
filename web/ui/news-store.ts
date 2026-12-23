/** The id of news the server says this person has not closed yet. */
let waiting: string | null = null;
const closed = new Set<string>();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
export const announce = (id: string) => { if (waiting === id || closed.has(id)) return; waiting = id; tell(); };
export const newsWaiting = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  now: () => waiting,
  none: () => null,
  close: () => { if (waiting) closed.add(waiting); waiting = null; tell(); },
};
