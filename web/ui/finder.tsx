"use client";
/**
 * The search, opened over whatever page one is on. The field is at the bottom, by the thumb, and gets the focus inside
 * the tap itself: only then does a phone open its keyboard. "Back" closes it, and "back" from a result returns to it.
 */
import { usePathname, useRouter } from "next/navigation";
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { Text } from "@/text";
import { Icon } from "./icon";

export const FILTERS = ["all", "lecture", "file", "course"] as const;
export type Filter = (typeof FILTERS)[number];
const load = () => import("./finder-results");
const Results = lazy(load);

type Stage = "shut" | "open" | "leaving";
let stage: Stage = "shut";
const listeners = new Set<() => void>();
const set = (next: Stage) => { stage = next; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
let open: (words?: string) => void = () => {};
const flagged = () => !!(history.state as { ohsSearch?: boolean } | null)?.ohsSearch;
const unflag = () => { if (flagged()) history.replaceState({ ...history.state, ohsSearch: undefined }, "", location.href); };
export const finder = {
  /** Fetches the results part ahead, when a finger or pointer comes near. */
  near: () => void load(),
  open: (words?: string) => open(words),
  shut: () => { if (flagged()) history.back(); else set(stage === "open" ? "leaving" : stage); },
  /** Going somewhere else by a tab: "back" then leads to the page, not to the search. */
  leave: unflag,
};
export const useFinder = () => useSyncExternalStore(subscribe, () => stage === "open", () => false);

export function Finder({ t, signedIn, words }: { t: Text["search"]; signedIn: boolean; words: { retry: string; browse: string } }) {
  const now = useSyncExternalStore(subscribe, () => stage, () => "shut" as const);
  const path = usePathname();
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(null);
  const page = path === "/search"; // opened by its address
  // Typing is drawn first and the results right after it, so a slow phone never holds a letter back.
  const asked = useDeferredValue(question);
  const list = useRef<HTMLDivElement>(null);
  const first = useRef(false);
  const again = useCallback((q: string) => { setQuestion(q); field.current?.focus(); }, []);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [asked, filter]);
  useEffect(() => { if (first.current && asked === question) { first.current = false; box.current?.querySelector<HTMLAnchorElement>("a.row-link")?.click(); } }, [asked, question]);

  /* On a phone the sheet follows a finger that pulls it down by its top, and goes when it was pulled far or quickly. */
  const pull = useRef<{ y: number; at: number } | null>(null);
  const pulled = (e: React.PointerEvent) => { const from = pull.current; if (from) box.current!.style.setProperty("--drag", `${Math.max(0, e.clientY - from.y)}px`); };
  const release = (e: React.PointerEvent, leave: () => void) => {
    const from = pull.current;
    pull.current = null;
    if (!from) return;
    delete box.current!.dataset.held;
    const far = e.type === "pointerup" ? e.clientY - from.y : 0;
    if (far > 140 || (far > 30 && far / Math.max(1, e.timeStamp - from.at) > 0.5)) leave(); else box.current!.style.removeProperty("--drag");
  };

  const show = useCallback((start?: string) => {
    if (stage === "open" && start === undefined) { setQuestion(""); setFilter("all"); }
    else {
      before.current = document.activeElement;
      // Drawn before this tap ends, so that the field is there to be focused.
      flushSync(() => { set("open"); setFilter("all"); setQuestion(start ?? ""); });
      if (location.pathname !== "/search" && !flagged()) history.pushState({ ...history.state, ohsSearch: true }, "", location.href);
    }
    field.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => { open = show; return () => { open = () => {}; }; }, [show]);
  /* What the sheet shows is fetched once the app is in use, so that the first opening moves as smoothly as the next. */
  useEffect(() => {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const ahead = () => void load().catch(() => {});
    addEventListener("click", ahead, { once: true });
    return () => removeEventListener("click", ahead);
  }, []);

  useEffect(() => {
    unflag(); // after a reload the search is shut
    const moved = (e: PopStateEvent) => { if ((e.state as { ohsSearch?: boolean } | null)?.ohsSearch) set("open"); else if (stage === "open") set("leaving"); };
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);
  useEffect(() => { if (stage === "open" && location.pathname !== "/search" && !flagged()) set("leaving"); }, [path]);
  useEffect(() => {
    if (now === "leaving") {
      if (before.current?.isConnected && document.activeElement && box.current?.contains(document.activeElement)) (before.current as HTMLElement).focus({ preventScroll: true });
      const timer = setTimeout(() => { if (stage === "leaving") set("shut"); }, 370);
      return () => clearTimeout(timer);
    }
    if (now !== "open") return;
    // Everything but the search and the tabs rests meanwhile.
    const rest = [...document.body.children].filter((el) => !el.matches(".finder, .tabbar, dialog, script, [inert]"));
    for (const el of rest) el.setAttribute("inert", "");
    // The part of the screen that the keyboard leaves free. Safari does not shrink the page for it, so it is measured.
    const view = window.visualViewport;
    const full = innerHeight;
    const fit = () => {
      const { style, dataset } = box.current!;
      if (!view || view.scale > 1.05) return;
      style.setProperty("--free", `${view.height}px`);
      style.setProperty("--above", `${view.offsetTop}px`);
      if (Math.max(full, innerHeight) - view.height > 140) dataset.keys = ""; else delete dataset.keys;
    };
    fit();
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    return () => { for (const el of rest) el.removeAttribute("inert"); view?.removeEventListener("resize", fit); view?.removeEventListener("scroll", fit); };
  }, [now]);

  // On its own address the question is kept there, so that it can be shared and come back to.
  const text = question.trim();
  useEffect(() => {
    if (!page || now !== "open") return;
    const timer = setTimeout(() => history.replaceState(history.state, "", text ? `/search?q=${encodeURIComponent(text)}` : "/search"), 300);
    return () => clearTimeout(timer);
  }, [page, now, text]);

  if (now === "shut") return null;
  const shut = () => { if (page) { set("leaving"); router.push("/"); } else finder.shut(); };
  const links = () => [...box.current!.querySelectorAll<HTMLAnchorElement>("a.row-link")];
  const press = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); if (question) { setQuestion(""); field.current?.focus(); } else shut(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if ((e.target as Element).matches('[type="radio"]')) return;
    const all = links();
    const at = all.indexOf(document.activeElement as HTMLAnchorElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault();
    if (at < 0) field.current?.focus(); else all[Math.min(at, all.length - 1)]?.focus();
  };
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) { if (text) { if (asked === question) links()[0]?.click(); else first.current = true; } } else field.current?.blur(); // the keyboard goes, the results stay
  };
  return (
    <div ref={box} className="finder" role="dialog" aria-labelledby="finder-title" data-leaving={now === "leaving" || undefined} onKeyDown={press} onClick={(e) => { if (e.target === e.currentTarget) return shut(); const link = (e.target as Element).closest("a"); if (link && !page && !e.metaKey && !e.ctrlKey && link.pathname === location.pathname) set("leaving"); }}>
      <div className="finder-in">
        <div className="finder-grip" onPointerDown={(e) => { if (e.button || !matchMedia("(max-width: 53.99rem)").matches) return; pull.current = { y: e.clientY, at: e.timeStamp }; e.currentTarget.setPointerCapture(e.pointerId); box.current!.dataset.held = ""; }} onPointerMove={pulled} onPointerUp={(e) => release(e, shut)} onPointerCancel={(e) => release(e, shut)}><h2 id="finder-title" className="finder-title">{t.title}</h2></div>
        <div ref={list} className="finder-body">
          <Suspense fallback={<Bones />}><Results t={t} signedIn={signedIn} question={asked} filter={filter} ask={again} {...words} /></Suspense>
        </div>
        <div className="finder-bar">
          <div className="finder-kinds" data-on={text ? "" : undefined} inert={!text}><fieldset className="seg"><legend className="sr-only">{t.filters}</legend>{FILTERS.map((f) => <label key={f}><input type="radio" name="kind" checked={filter === f} onChange={() => setFilter(f)} />{f === "all" ? t.all : t.kinds[f]}</label>)}</fieldset></div>
          <form role="search" className="finder-form" action="/search" onSubmit={send}>
            <div className="search">
              <label htmlFor="find" className="sr-only">{t.label}</label>
              <Icon name="search" />
              <input ref={field} id="find" name="q" type="search" enterKeyHint="search" className="input" placeholder={t.placeholder} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={80} value={question} onChange={(e) => setQuestion(e.target.value)} dir="auto" />
              {question && <button type="button" className="finder-clear" aria-label={t.clear} onClick={() => { setQuestion(""); field.current?.focus(); }}><Icon name="x" size="sm" /></button>}
            </div>
            <button type="button" className="finder-x" aria-label={t.close} onClick={shut}><Icon name="chevron-down" /></button>
          </form>
        </div>
      </div>
    </div>
  );
}
/** The shape of a few results, until they are there. */
export const Bones = () => <div className="finder-bones" aria-hidden="true">{[0, 1, 2, 3].map((n) => <span key={n} className="bone" />)}</div>;
/** The page /search, for its own address, the app's shortcut and shared links: it only opens the search. */
export function OpenFinder({ words, label }: { words: string; label: string }) {
  useEffect(() => { finder.open(words); }, [words]);
  return <button type="button" className="btn btn-quiet" onClick={() => finder.open()}><Icon name="search" />{label}</button>;
}
