/** Counts what is being saved or fetched, so the thin line at the top can show it wherever it was started. */
let count = 0;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
export const working = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  now: () => count > 0,
  none: () => false,
  /** Shows the line for as long as the work takes. */
  during: async <R,>(work: Promise<R>): Promise<R> => {
    count++;
    tell();
    try { return await work; } finally { count--; tell(); }
  },
};
