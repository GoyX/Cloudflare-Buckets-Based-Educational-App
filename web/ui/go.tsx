"use client";
import Link from "next/link";
import { type ComponentProps, useEffect, useRef, useState } from "react";

/** Set by a tap that means "play this", and used up by the player it leads to. A page that is only opened never starts by itself. */
export const playWanted = { now: false };

/** A finger or pointer that stays this long means the link. One that only passes over a list on its way, or scrolls it, asks for nothing. */
const MEANT_MS = 80;
/**
 * `whole` (the tabs) asks for the page with what is in it once the app is in use, so that a tap shows it at once.
 * A link inside the app. What it leads to is asked for when a finger or pointer rests on it, not for every
 * link on the page: students pay for that traffic. "Data saver" turns even this off.
 */
export function Go({ now = false, play = false, whole = false, onClick, ...props }: Omit<ComponentProps<typeof Link>, "prefetch"> & { now?: boolean; play?: boolean; whole?: boolean }) {
  const [near, setNear] = useState(now);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pass = () => clearTimeout(timer.current);
  const reach = () => { pass(); if (!near && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) timer.current = setTimeout(() => setNear(true), MEANT_MS); };
  // The tabs are few and always in sight: from the first tap on, they are asked for without waiting for a
  // finger on them. Not before, so that opening the app, or only scrolling in it, costs no more than it did.
  useEffect(() => {
    if (!whole || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const stop = new AbortController();
    const used = () => { stop.abort(); setNear(true); };
    for (const what of ["click", "keydown"]) addEventListener(what, used, { signal: stop.signal, passive: true });
    return () => stop.abort();
  }, [whole]);
  useEffect(() => pass, []);
  return <Link {...props} prefetch={near ? whole || null : false} onPointerEnter={(e) => { if (e.pointerType === "mouse") reach(); }} onPointerLeave={pass} onTouchStart={reach} onTouchMove={pass} onTouchCancel={pass} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) reach(); }} onClick={(e) => { pass(); if (play) playWanted.now = true; onClick?.(e); }} />;
}
