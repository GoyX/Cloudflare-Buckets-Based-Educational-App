/** What the content checks share: how they refuse a file, and how they read one. */
export type Code = "signature" | "macros" | "script" | "embedded" | "formula" | "corrupt" | "encrypted" | "uninspectable" | "bomb" | "path" | "markup" | "binary";
export class Refused extends Error {
  waivable = false;
  constructor(public code: Code, public detail?: string) { super(code); }
}
export const reject = (code: Code, detail?: string): never => { throw new Refused(code, detail); };
export const codeOf = (error: unknown) => (error as { code?: string })?.code;

/** A file of known size, read in pieces. At its end a piece may be shorter than what was asked for. */
export interface Source { size: number; read: (at: number, length: number) => Promise<Buffer> }
export const fromBuffer = (bytes: Buffer): Source => ({ size: bytes.length, read: async (at, length) => bytes.subarray(at, at + Math.max(0, length)) });
/**
 * A large file, fetched block by block and remembered for the last few, because the checks jump back and forth.
 * Blocks grow with the file: one check may only make a limited number of requests on Workers.
 */
export const fromBlocks = (size: number, load: (at: number, length: number) => Promise<Buffer>): Source => {
  const block = Math.max(4 * 1024 * 1024, Math.ceil(size / 12));
  const kept = new Map<number, Promise<Buffer>>();
  const take = (n: number) => {
    const have = kept.get(n);
    if (have) { kept.delete(n); kept.set(n, have); return have; }
    const bytes = load(n * block, Math.min(block, size - n * block));
    kept.set(n, bytes);
    if (kept.size > 3) kept.delete(kept.keys().next().value!);
    return bytes;
  };
  return {
    size,
    read: async (at, length) => {
      const end = Math.min(size, at + Math.max(0, length));
      const parts: Buffer[] = [];
      for (let from = at; from < end; ) {
        const n = Math.floor(from / block);
        const until = Math.min(end, (n + 1) * block);
        parts.push((await take(n)).subarray(from - n * block, until - n * block));
        from = until;
      }
      return parts.length === 1 ? parts[0]! : Buffer.concat(parts);
    },
  };
};
