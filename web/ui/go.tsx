"use client";
import Link from "next/link";
import { type ComponentProps, useState } from "react";

/** Set by a tap that means "play this", and used up by the player it leads to. A page that is only opened never starts by itself. */
export const playWanted = { now: false };

/**
 * A link inside the app. What it leads to is asked for when a finger or pointer reaches it, not for every
 * link on the page: students pay for that traffic. "Data saver" turns even this off.
 */
export function Go({ now = false, play = false, onClick, ...props }: Omit<ComponentProps<typeof Link>, "prefetch"> & { now?: boolean; play?: boolean }) {
  const [near, setNear] = useState(now);
  const reach = () => { if (!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) setNear(true); };
  return <Link {...props} prefetch={near ? null : false} onPointerEnter={reach} onTouchStart={reach} onFocus={reach} onClick={(e) => { if (play) playWanted.now = true; onClick?.(e); }} />;
}
