"use client";
/** The greeting of the home page. It follows the clock of the reader's own device, and changes when the part of the day does. */
import { useEffect, useState } from "react";
import { fill } from "@/text/fill";
import { type Part, partOf } from "@/text/parts-of-day";

type Greetings = Record<Part, readonly string[]>;
/** The same words for a whole hour, so that coming back to the page does not shuffle them. */
const pick = (all: Greetings, day: number, hour: number) => { const list = all[partOf(hour)]; return list[(day * 7 + hour) % list.length]!; };

/** `day` and `hour` are the server's guess for the first drawing: the time in Baghdad, where most students live. */
export function Hello({ name, words, day, hour }: { name: string; words: Greetings; day: number; hour: number }) {
  const [at, setAt] = useState({ day, hour });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const now = new Date();
      const next = { day: Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000), hour: now.getHours() };
      setAt((old) => (old.day === next.day && old.hour === next.hour ? old : next));
      clearTimeout(timer);
      timer = setTimeout(look, (60 - now.getMinutes()) * 60_000 - now.getSeconds() * 1000 + 500);
    };
    look();
    // A phone that slept has missed the timer.
    const back = () => { if (document.visibilityState === "visible") look(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
  }, []);
  return <h1>{fill(pick(words, at.day, at.hour), { name })}</h1>;
}
