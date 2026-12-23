"use client";
import { useEffect } from "react";
import { importProgress } from "@/app/actions";
import { diary } from "./diary";
import { checkOwner } from "./search-index";
import { oldProgress, store } from "./store";
import { vitals } from "./vitals";

/** What runs once when the app opens. */
export function Startup({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    diary.start();
    vitals();
    if (!("serviceWorker" in navigator)) return;
    // After the page is usable; the browser itself checks for a new version now and then.
    const register = () => navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch((e: Error) => diary.note("warn", `service worker: ${e.message}`));
    if (document.readyState === "complete") void register(); else addEventListener("load", register, { once: true });
    const heard = (e: MessageEvent) => { if (e.data?.type === "notifications-changed") dispatchEvent(new Event("ohs:notices")); };
    navigator.serviceWorker.addEventListener("message", heard);
    return () => navigator.serviceWorker.removeEventListener("message", heard);
  }, []);
  // Places in lectures that the earlier app kept in this browser move to the account, once.
  useEffect(() => {
    checkOwner(signedIn);
    if (!signedIn) return;
    for (const key of oldProgress()) {
      const entries = store.get<Record<string, { t: number; d: number; done: boolean; u: number }>>(key);
      if (!entries || typeof entries !== "object") { store.set(key, null); continue; }
      void importProgress(entries).then((moved) => { if (moved) { store.set(`${key}:moved`, entries); store.set(key, null); } }).catch(() => {});
    }
  }, [signedIn]);
  return null;
}
