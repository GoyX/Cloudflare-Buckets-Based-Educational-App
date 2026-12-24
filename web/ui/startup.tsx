"use client";
import { useEffect } from "react";
import { importProgress } from "@/app/actions";
import { diary } from "./diary";
import { checkOwner } from "./search-index";
import { keyOf, oldProgress, store } from "./store";
import { vitals } from "./vitals";

/** What runs once when the app opens. */
export function Startup({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    diary.start();
    vitals();
    if (!("serviceWorker" in navigator)) return;
    // After the page is usable. The browser looks for a new version at most once an hour (its answer in server/http/front.ts says so), not at every page.
    const register = () => navigator.serviceWorker.register("/sw.js", { updateViaCache: "all" }).catch((e: Error) => diary.note("warn", `service worker: ${e.message}`));
    if (document.readyState === "complete") void register(); else addEventListener("load", register, { once: true });
    const heard = (e: MessageEvent) => { if (e.data?.type === "notifications-changed") dispatchEvent(new Event("ohs:notices")); };
    navigator.serviceWorker.addEventListener("message", heard);
    return () => navigator.serviceWorker.removeEventListener("message", heard);
  }, []);
  // Places in lectures that the earlier app kept in this browser move to the account, once.
  useEffect(() => {
    checkOwner(signedIn);
    if (!signedIn) return;
    const found = Object.fromEntries(oldProgress().map((code) => [code, store.get<Record<string, object>>(keyOf(code)) ?? {}]));
    if (!Object.keys(found).length) return;
    // What another student left on a shared phone stays where it is, for them.
    void importProgress(found).then((code) => { if (code) { store.set(`${keyOf(code)}:moved`, found[code]); store.set(keyOf(code), null); } }).catch(() => {});
  }, [signedIn]);
  return null;
}
