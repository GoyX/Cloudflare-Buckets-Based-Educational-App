"use client";
import { useSyncExternalStore } from "react";
import { fill } from "@/text/fill";
import { Stitch } from "./parts";
import { watching } from "./watching";

/** How much of the course is finished; it moves as soon as a lecture is marked. */
export function Progress({ all, t }: { all: (readonly [id: string, done: 0 | 1])[]; t: { progress: string } }) {
  const now = useSyncExternalStore(watching.subscribe, watching.get, watching.atStart);
  const done = all.filter(([id, was]) => watching.shareOf(now, { id, share: was ? 100 : 0 }) >= 100).length;
  const label = fill(t.progress, { done, total: all.length });
  return <div className="grow pick-progress"><Stitch done={done} total={all.length} label={label} /><p className="small muted">{label}</p></div>;
}
