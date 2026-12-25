/** The id of news the server says this person has not closed yet. There can be several; the next one comes once this one is closed. */
let waiting: string | null = null;
const closed = new Set<string>();
const listeners = new Set<() => void>();
export const announce = (id: string | null) => { const next = id && !closed.has(id) ? id : null; if (waiting === next) return; waiting = next; for (const listener of listeners) listener(); };
export const newsWaiting = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  now: () => waiting,
  none: () => null,
  close: (id: string) => { closed.add(id); if (waiting === id) announce(null); },
};
