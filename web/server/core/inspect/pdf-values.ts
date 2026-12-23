/** Just enough of PDF's syntax to read one dictionary and the strings in it. */

interface Name { type: "name"; value: string; end: number }
interface Text { type: "string"; value: string; end: number }
export type Entry = [key: string, value: Value, at: number];
export type Value = Name | Text | { type: "dict"; entries: Entry[]; end: number } | { type: "array" | "ref" | "other"; end: number };

export const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = "\0\t\n\f\r ()<>[]{}/%";
const FILLER_MAX = 8 * 1024; // white space and comments between a key and its value
export const GAP = "(?:[\\x00\\t\\n\\f\\r ]|%[^\\r\\n]{0,1024}[\\r\\n])+"; // comments count as space
export const REFERENCE = new RegExp(`\\d{1,10}${GAP}\\d{1,5}${GAP}R`, "y");
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

/** Index of the next token after white space and comments; -1 if there is absurdly much of it. */
export const skipFiller = (text: string, at: number) => {
  const limit = at + FILLER_MAX;
  while (at <= limit) {
    const code = text.charCodeAt(at);
    if (SPACE.has(code)) at += 1;
    else if (code === 37) {
      // a comment runs to the end of its line
      while (at <= limit && at < text.length && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at += 1;
    } else return at;
  }
  return -1;
};

const readName = (text: string, at: number, limit: number): Name => {
  let end = at + 1;
  while (end < limit && !DELIMITERS.includes(text[end]!)) end += 1;
  return { type: "name", value: text.slice(at + 1, end), end };
};

/** A "(literal string)", with its nested brackets and backslash escapes. */
const readLiteral = (text: string, at: number, limit: number): Text | null => {
  let depth = 0;
  let value = "";
  for (let i = at; i < limit; i++) {
    const c = text[i]!;
    if (c === "\\") {
      const next = text[++i];
      const octal = /^[0-7]{1,3}/.exec(text.slice(i, i + 3));
      if (next === undefined) return null;
      if (octal) {
        value += String.fromCharCode(parseInt(octal[0], 8) & 255);
        i += octal[0].length - 1;
      } else if (next === "\r") {
        if (text[i + 1] === "\n") i += 1;
      } else if (next !== "\n") value += ESCAPES[next] ?? next;
    } else if (c === "(") {
      if (depth++) value += c;
    } else if (c === ")") {
      if (!--depth) return { type: "string", value, end: i + 1 };
      value += c;
    } else value += c;
  }
  return null;
};

/**
 * The value starting at or after `at`, or null if it does not end before `limit`.
 * A dictionary lists its entries as [key, value, key position].
 */
export const readValue = (text: string, at: number, limit: number, depth = 0): Value | null => {
  at = skipFiller(text, at);
  if (at < 0 || at >= limit || depth > 16) return null;
  const c = text[at];
  if (c === "<" && text[at + 1] === "<") {
    const entries: Entry[] = [];
    for (let i = at + 2; ; ) {
      i = skipFiller(text, i);
      if (i < 0 || i >= limit) return null;
      if (text.startsWith(">>", i)) return { type: "dict", entries, end: i + 2 };
      if (text[i] !== "/") return null;
      const key = readName(text, i, limit);
      const value = readValue(text, key.end, limit, depth + 1);
      if (!value) return null;
      entries.push([key.value, value, i]);
      i = value.end;
    }
  }
  if (c === "[") {
    for (let i = at + 1; ; ) {
      i = skipFiller(text, i);
      if (i < 0 || i >= limit) return null;
      if (text[i] === "]") return { type: "array", end: i + 1 };
      const item = readValue(text, i, limit, depth + 1);
      if (!item) return null;
      i = item.end;
    }
  }
  if (c === "(") return readLiteral(text, at, limit);
  if (c === "<") {
    const close = text.indexOf(">", at + 1);
    if (close < 0 || close >= limit) return null;
    const hex = text.slice(at + 1, close).replace(/[^0-9A-Fa-f]/g, "");
    return { type: "string", value: Buffer.from(hex.length % 2 ? hex + "0" : hex, "hex").toString("latin1"), end: close + 1 };
  }
  if (c === "/") return readName(text, at, limit);
  REFERENCE.lastIndex = at;
  const reference = REFERENCE.exec(text);
  if (reference) return { type: "ref", end: at + reference[0].length };
  let end = at;
  while (end < limit && !DELIMITERS.includes(text[end]!)) end += 1;
  return end > at ? { type: "other", end } : null;
};

/** A text string's bytes (held as latin1) as text: UTF-16 and UTF-8 marks are honoured. */
export const decodeText = (value: string) => {
  const bytes = Buffer.from(value, "latin1");
  const mark = bytes.toString("hex", 0, 3);
  if (mark.startsWith("feff")) return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2))).swap16().toString("utf16le");
  if (mark.startsWith("fffe")) return bytes.toString("utf16le", 2);
  if (mark === "efbbbf") return bytes.toString("utf8", 3);
  return value;
};
