"use client";
import { Name } from "@/ui/name";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Entry, type Hit, type Index, type Kind, build, find, marks } from "@/search/engine";
import type { Text } from "@/text";
import { type Forms, clock, count, fill } from "@/text/fill";
import { Go } from "./go";
import { Icon, type IconName } from "./icon";
import { Empty, Notice } from "./parts";
import { RECENT, loadIndex } from "./search-index";
import { store } from "./store";

const ICONS: Record<Kind, IconName> = { course: "book", chapter: "list", lecture: "play-circle", file: "paperclip", place: "arrow" };
const FILTERS = ["all", "lecture", "file", "course"] as const;
type Filter = (typeof FILTERS)[number];
const SHOWN = 5;

export function Finder({ t, signedIn, start, retry, browse }: { t: Text["search"]; signedIn: boolean; start: string; retry: string; browse: string; lectures: Forms }) {
  const [question, setQuestion] = useState(start);
  const [filter, setFilter] = useState<Filter>("all");
  const [index, setIndex] = useState<Index | null>(null);
  const [failed, setFailed] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [open, setOpen] = useState<Partial<Record<Kind, boolean>>>({});
  const field = useRef<HTMLInputElement>(null);
  const places = useMemo<Entry[]>(() => {
    const list: [keyof typeof t.places, string][] = signedIn ? [["mine", "/profile"], ["courses", "/courses"], ["notifications", "/notifications"], ["settings", "/profile?tab=settings"], ["password", "/change-password"], ["support", "/support"]] : [["courses", "/courses"], ["login", "/login"], ["signup", "/signup"], ["support", "/support"]];
    return list.map(([key, href]) => ({ kind: "place", key, title: t.places[key], where: "", href, owned: false }));
  }, [t, signedIn]);

  const load = useMemo(() => () => { setFailed(false); loadIndex((data) => setIndex(build(data, places))).catch(() => setFailed(true)); }, [places]);
  useEffect(() => {
    load();
    setRecent(store.get<string[]>(RECENT) ?? []);
    // With a keyboard at hand the field is ready at once. On a phone the recent searches and places stay visible until the field is tapped.
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) field.current?.focus();
  }, [load]);

  const words = question.trim();
  const { hits, instead } = useMemo(() => (index && words ? find(index, words) : { hits: [] as Hit[], instead: undefined }), [index, words]);
  // Nothing here fits the words well: ask the server what is close in meaning. Its answers come below and move nothing.
  const [close, setClose] = useState<{ words: string; keys: string[] }>({ words: "", keys: [] });
  const unsure = !!index?.meaning && words.length > 2 && !(hits.length > 2 && hits.some((h) => h.score >= 50));
  useEffect(() => {
    if (!unsure) return;
    const stop = new AbortController();
    const timer = setTimeout(() => fetch(`/search/meaning?q=${encodeURIComponent(words)}`, { signal: stop.signal }).then((r) => (r.ok ? r.json() : [])).then((keys: string[]) => setClose({ words, keys })).catch(() => {}), 450);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [unsure, words]);
  const alsoClose = useMemo(() => {
    if (!index || !unsure || close.words !== words) return [];
    const have = new Set(hits.map((h) => h.key));
    return close.keys.filter((key) => !have.has(key)).flatMap((key) => index.rows.find((r) => r.entry.key === key)?.entry ?? []).filter((e) => filter === "all" || e.kind === filter || (filter === "course" && e.kind === "chapter")).slice(0, SHOWN);
  }, [index, unsure, close, words, hits, filter]);
  const visible = filter === "all" ? hits : hits.filter((h) => h.kind === filter || (filter === "course" && h.kind === "chapter"));
  // Groups follow their best result, so the likeliest thing is at the top whatever it is.
  const groups = [...Map.groupBy(visible, (h) => h.kind)];

  // The address keeps the question: "back" from a result returns to it.
  useEffect(() => {
    const timer = setTimeout(() => history.replaceState(history.state, "", words ? `/search?q=${encodeURIComponent(words)}` : "/search"), 300);
    return () => clearTimeout(timer);
  }, [words]);
  // Asked, waited, nothing found: that is worth knowing, without knowing who.
  const none = !!index && words.length > 2 && hits.length === 0;
  useEffect(() => {
    if (!none) return;
    const timer = setTimeout(() => navigator.sendBeacon?.("/search/miss", JSON.stringify({ q: words })), 2500);
    return () => clearTimeout(timer);
  }, [none, words]);

  const remember = () => { if (!words) return; const next = [words, ...recent.filter((r) => r !== words)].slice(0, 8); store.set(RECENT, next); setRecent(next); };
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Escape") return;
    if (e.key === "Escape") { if (e.target === field.current) setQuestion(""); else field.current?.focus(); return; }
    const all = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a.row-link")];
    const at = all.indexOf(document.activeElement as HTMLAnchorElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault();
    if (at < 0) field.current?.focus(); else all[Math.min(at, all.length - 1)]?.focus();
  };
  const line = (h: Entry & { related?: string }, marked?: string) => (
    <li key={h.kind + h.key}>
      <Go className="row-link" href={h.href} play={h.kind === "lecture" && h.owned} onClick={remember}>
        <Icon name={h.kind === "lecture" && !h.owned ? "lock" : ICONS[h.kind]} flip={h.kind === "place"} />
        <span className="grow"><strong><Name>{marked ? marks(h.title, marked).map((m, i) => (m.hit ? <mark key={i}>{m.text}</mark> : m.text)) : h.title}</Name></strong>{h.where && <span className="small muted" style={{ display: "block" }}><Name>{h.where}</Name></span>}{h.related && <span className="small faint" style={{ display: "block" }}>{fill(t.related, { word: h.related })}</span>}</span>
        {h.locked && <span className="badge"><Icon name="lock" size="sm" />{t.locked}</span>}
        {!!h.seconds && <span className="num small faint">{clock(h.seconds)}</span>}
      </Go>
    </li>
  );
  return (
    <main id="main" className="wrap-narrow finder" onKeyDown={move}>
      <h1 className="sr-only">{t.title}</h1>
      <div className="finder-bar">
        <form role="search" className="search" action="/search" onSubmit={(e) => { e.preventDefault(); remember(); field.current?.blur(); }}>
          <label htmlFor="q" className="sr-only">{t.label}</label>
          <Icon name="search" />
          <input ref={field} id="q" name="q" type="search" enterKeyHint="search" className="input" placeholder={t.placeholder} autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={80} value={question} onChange={(e) => setQuestion(e.target.value)} dir="auto" />
        </form>
        {words && (
          <fieldset className="seg"><legend className="sr-only">{t.filters}</legend>{FILTERS.map((f) => <label key={f}><input type="radio" name="kind" checked={filter === f} onChange={() => setFilter(f)} />{f === "all" ? t.all : t.kinds[f]}</label>)}</fieldset>
        )}
      </div>
      <p className="sr-only" role="status">{words && index ? (visible.length ? count(visible.length, t.found) : fill(t.noneTitle, { words })) : ""}</p>
      {failed && <Notice kind="error"><span>{t.failed} <button type="button" className="link" onClick={load}>{retry}</button></span></Notice>}
      {!words ? (
        <>
          {recent.length > 0 && (
            <section className="finder-group" aria-labelledby="recent">
              <div className="between"><h2 id="recent" className="section-title">{t.recent}</h2><button type="button" className="link small" onClick={() => { store.set(RECENT, null); setRecent([]); }}>{t.clearRecent}</button></div>
              <ul className="list-rows">{recent.map((r) => <li key={r}><a className="row-link" href={`/search?q=${encodeURIComponent(r)}`} onClick={(e) => { e.preventDefault(); setQuestion(r); }}><Icon name="clock" /><span className="grow"><Name>{r}</Name></span></a></li>)}</ul>
            </section>
          )}
          <section className="finder-group" aria-labelledby="go"><h2 id="go" className="section-title">{t.go}</h2><ul className="list-rows">{places.map((p) => <li key={p.key}><Go className="row-link" href={p.href}><span className="grow">{p.title}</span><Icon name="arrow" flip /></Go></li>)}</ul></section>
        </>
      ) : !index ? (failed ? null : <p className="muted" role="status">{t.preparing}</p>) : visible.length === 0 ? alsoClose.length === 0 && (
        <Empty icon="search" title={fill(t.noneTitle, { words })} body={t.noneBody}><Go className="btn btn-quiet" href="/courses">{browse}</Go></Empty>
      ) : (
        <>
          {instead && <p className="muted small">{fill(t.instead, { words: instead })}</p>}
          {groups.map(([kind, list]) => {
            const all = open[kind] || filter !== "all" || list.length <= SHOWN + 1;
            return (
              <section className="finder-group" key={kind} aria-labelledby={`g-${kind}`}>
                <h2 id={`g-${kind}`}>{t.kinds[kind]}</h2>
                <ul className="list-rows">
                  {(all ? list.slice(0, 100) : list.slice(0, SHOWN)).map((h) => line(h, instead ?? words))}
                </ul>
                {!all && <button type="button" className="btn btn-quiet btn-sm" style={{ justifySelf: "start" }} onClick={() => setOpen({ ...open, [kind]: true })}>{t.more} ({list.length - SHOWN})</button>}
              </section>
            );
          })}
        </>
      )}
      {alsoClose.length > 0 && (
        <section className="finder-group" aria-labelledby="close">
          {visible.length === 0 && <p className="muted">{fill(t.noneTitle, { words })}</p>}
          <h2 id="close">{t.closeTitle}</h2><ul className="list-rows">{alsoClose.map((e) => line(e))}</ul>
        </section>
      )}
    </main>
  );
}
