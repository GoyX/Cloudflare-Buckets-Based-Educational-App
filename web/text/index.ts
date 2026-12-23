import { ar } from "./ar";
import { en } from "./en";

export type Lang = "ar" | "en";
/** The shape both languages must have: the Arabic text is the original. */
type Shape<T> = T extends string ? string : T extends readonly (infer I)[] ? readonly Shape<I>[] : { readonly [K in keyof T]: Shape<T[K]> };
export type Text = Shape<typeof ar>;
export const text = (lang: Lang): Text => (lang === "en" ? en : ar);
export const direction = (lang: Lang) => (lang === "ar" ? "rtl" : "ltr");
