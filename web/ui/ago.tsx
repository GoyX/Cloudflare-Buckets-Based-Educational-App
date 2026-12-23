"use client";
import { useEffect, useState } from "react";

/** The date first, the same for server and browser; "3 hours ago" once the browser's clock is known. */
export function Ago({ at, lang, now }: { at: string; lang: "ar" | "en"; now: string }) {
  const [text, setText] = useState(at.slice(0, 10));
  useEffect(() => {
    const seconds = Math.min(0, (Date.parse(at) - Date.now()) / 1000);
    if (-seconds > 30 * 86_400) return;
    const say = new Intl.RelativeTimeFormat(lang === "ar" ? "ar-u-nu-latn" : "en", { numeric: "auto" });
    const step = ([["day", 86_400], ["hour", 3600], ["minute", 60]] as const).find(([, size]) => -seconds >= size);
    setText(step ? say.format(Math.round(seconds / step[1]), step[0]) : now);
  }, [at, lang, now]);
  return <time className="faint small" dateTime={at}>{text}</time>;
}
