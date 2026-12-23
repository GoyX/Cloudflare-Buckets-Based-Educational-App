"use client";
/**
 * The search, opened over whatever page one is on. The field is at the bottom, by the thumb, and gets the focus inside
 * the tap itself: only then does a phone open its keyboard. "Back" closes it, and "back" from a result returns to it.
 */
import { usePathname, useRouter } from "next/navigation";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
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
      const timer = setTimeout(() => { if (stage === "leaving") set("shut"); }, 240);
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
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) { if (text) links()[0]?.click(); } else field.current?.blur(); // the keyboard goes, the results stay
  };
  return (
    <div ref={box} className="finder" role="dialog" aria-labelledby="finder-title" data-leaving={now === "leaving" || undefined} onKeyDown={press} onClick={(e) => { if (e.target === e.currentTarget) return shut(); const link = (e.target as Element).closest("a"); if (link && !page && !e.metaKey && !e.ctrlKey && link.pathname === location.pathname) set("leaving"); }}>
      <div className="finder-in">
        <div className="finder-body">
          <h2 id="finder-title" className="finder-title">{t.title}</h2>
          <Suspense fallback={null}><Results t={t} signedIn={signedIn} question={question} filter={filter} ask={(q) => { setQuestion(q); field.current?.focus(); }} {...words} /></Suspense>
        </div>
        <div className="finder-bar">
          {text && <fieldset className="seg"><legend className="sr-only">{t.filters}</legend>{FILTERS.map((f) => <label key={f}><input type="radio" name="kind" checked={filter === f} onChange={() => setFilter(f)} />{f === "all" ? t.all : t.kinds[f]}</label>)}</fieldset>}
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
/** The page /search, for its own address, the app's shortcut and shared links: it only opens the search. */
export function OpenFinder({ words, label }: { words: string; label: string }) {
  useEffect(() => { finder.open(words); }, [words]);
  return <button type="button" className="btn btn-quiet" onClick={() => finder.open()}><Icon name="search" />{label}</button>;
}
