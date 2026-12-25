"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Icon } from "./icon";

/** Draws the page anew in its place. */
export function Again({ label }: { label: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return <button type="button" className="btn btn-sm btn-quiet" aria-busy={busy || undefined} onClick={() => { if (!busy) start(() => router.refresh()); }}><Icon name="refresh" />{label}</button>;
}
