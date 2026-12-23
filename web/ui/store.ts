/** Small values kept on this device. Never anything secret; a full or blocked storage is not an error. */
export const store = {
  get<T>(key: string): T | null { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } },
  set(key: string, value: unknown) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode or full */ } },
};
/** Progress that the earlier app kept only here: `ohs:v1:<student>:progress`. */
export const keyOf = (code: string) => `ohs:v1:${code}:progress`;
export const oldProgress = () => { try { return Object.keys(localStorage).flatMap((k) => /^ohs:v1:([0-9a-f]{12}):progress$/.exec(k)?.[1] ?? []); } catch { return []; } };
