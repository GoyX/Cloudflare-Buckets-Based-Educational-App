"use client";
/**
 * Private chat between a super admin and an admin. While the page is seen it asks for what is new every few seconds, less
 * often when nothing happens, and not at all in the background. A message is on the screen before it is sent; it carries a
 * key, so that sending it again after a lost answer never makes two of it.
 */
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Bubble, Person, Thread } from "@/server/core/chat";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { Go } from "../go";
import { Icon } from "../icon";
import { Menu, MenuItem } from "../menu";
import { Name } from "../name";
import { Empty } from "../parts";
import { say } from "./act";

type Words = AdminText["chat"];
interface Waiting { key: string; text: string; at: string; failed: boolean }
/** What was typed and not sent, for as long as this tab lives. It is never written to the device. */
const drafts = new Map<string, string>();
const ask = async (verb: string, body: object) => {
  const answer = await fetch(`/admin/chat/${verb}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (answer?.status === 401) window.dispatchEvent(new Event("ohs:signed-out"));
  return { status: answer?.status ?? 0, body: (await answer?.json().catch(() => ({}))) ?? {} };
};
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, "0")).join("");
const useMounted = () => { const [on, set] = useState(false); useEffect(() => set(true), []); return on; };
const locale = (lang: "ar" | "en") => (lang === "ar" ? "ar-u-nu-latn" : "en");
const hourOf = (at: string, lang: "ar" | "en") => new Intl.DateTimeFormat(locale(lang), { hour: "numeric", minute: "2-digit" }).format(new Date(at));
const dayOf = (at: string) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const daysAgo = (at: string) => Math.round((dayOf(new Date().toISOString()) - dayOf(at)) / 86_400_000);
const dayName = (at: string, lang: "ar" | "en", t: Words) => { const n = daysAgo(at); return n === 0 ? t.today : n === 1 ? t.yesterday : new Intl.DateTimeFormat(locale(lang), { day: "numeric", month: "long", ...(n > 300 ? { year: "numeric" } : {}) }).format(new Date(at)); };
const shortTime = (at: string, lang: "ar" | "en", t: Words) => { const n = daysAgo(at); return n === 0 ? hourOf(at, lang) : n === 1 ? t.yesterday : new Intl.DateTimeFormat(locale(lang), { day: "numeric", month: "numeric" }).format(new Date(at)); };
const seenText = (p: Person, lang: "ar" | "en", t: Words) => {
  if (p.typing) return t.typing;
  if (p.online) return t.online;
  if (!p.seenAt) return t.never;
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(p.seenAt)) / 60_000));
  const ago = new Intl.RelativeTimeFormat(locale(lang), { numeric: "auto" });
  return `${t.seen} ${minutes < 60 ? ago.format(-minutes, "minute") : minutes < 1440 && daysAgo(p.seenAt) === 0 ? hourOf(p.seenAt, lang) : `${dayName(p.seenAt, lang, t)} ${hourOf(p.seenAt, lang)}`}`;
};
/** Text stays text; only whole https addresses become links. */
const Said = ({ text }: { text: string }) => text.split(/(https:\/\/[^\s<>"]+[^\s<>".,;:!?)\]»،؛؟])/g).map((part, i) => (i % 2 && URL.canParse(part) ? <a key={i} className="link anywhere" href={part} target="_blank" rel="noopener noreferrer" dir="ltr">{part}</a> : part));
const Face = ({ p, small }: { p: Person; small?: boolean }) => <span className={`avatar av-${(p.number ?? 0) % 6} chat-face`} data-small={small || undefined} data-online={p.online || undefined} aria-hidden="true">{(Array.from(p.name.trim())[0] ?? "?").toUpperCase()}</span>;

export function Chat({ superAdmin, people: first, thread: start, max, t, lang }: { superAdmin: boolean; people: Person[]; thread: Thread | null; max: number; t: Words; lang: "ar" | "en" }) {
  const router = useRouter();
  const mounted = useMounted();
  const who = start?.with ?? null;
  const [people, setPeople] = useState(first);
  const [messages, setMessages] = useState(start?.messages ?? []);
  const [state, setState] = useState({ locked: !!start?.locked, started: !!start?.started, read: start?.read ?? 0, more: !!start?.more });
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [offline, setOffline] = useState(false);
  const [draft, setDraft] = useState(() => (who && typeof window !== "undefined" && drafts.get(who)) || "");
  const [low, setLow] = useState(true);
  const [find, setFind] = useState("");
  const [older, setOlder] = useState(false);
  const other = people.find((p) => p.id === who) ?? null;
  // Where the unread ones began when this chat was opened; the line stays there while one reads.
  const [freshFrom] = useState(() => { const unread = first.find((p) => p.id === who)?.unread ?? 0; return unread ? (start?.messages.filter((m) => !m.mine).at(-unread)?.seq ?? 0) : 0; });

  const room = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef(Math.max(0, ...(start?.messages ?? []).map((m) => m.rev)));
  const live = useRef({ low: true, active: 0, typed: 0, messages });
  live.current.low = low;
  live.current.messages = messages;
  const hold = useRef<number | null>(null);

  const take = useCallback((fresh: Bubble[]) => {
    if (!fresh.length) return;
    for (const m of fresh) cursor.current = Math.max(cursor.current, m.rev);
    setMessages((all) => {
      const by = new Map(all.map((m) => [m.id, m]));
      for (const m of fresh) if (m.removed) by.delete(m.id); else if (!by.get(m.id) || by.get(m.id)!.rev <= m.rev) by.set(m.id, m);
      return [...by.values()].sort((a, b) => a.seq - b.seq);
    });
    const mine = new Set(fresh.flatMap((m) => m.key ?? []));
    if (mine.size) setWaiting((all) => (all.some((w) => mine.has(w.key)) ? all.filter((w) => !mine.has(w.key)) : all));
  }, []);

  /* ---------- asking for what is new ---------- */
  const sync = useRef<() => void>(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let running = false, again = false, over = false;
    live.current.active = Date.now();
    const next = () => { clearTimeout(timer); if (over || document.visibilityState !== "visible") return; const quiet = Date.now() - live.current.active; timer = setTimeout(() => void run(), quiet < 60_000 ? 3000 : quiet < 300_000 ? 8000 : 20_000); };
    const run = async () => {
      clearTimeout(timer);
      if (over || document.visibilityState !== "visible") return;
      if (running) { again = true; return; }
      running = true;
      const last = live.current.messages.findLast((m) => !m.mine)?.seq;
      const seen = live.current.low && document.hasFocus() ? last : undefined;
      const { status, body } = await ask("sync", who ? { with: who, after: cursor.current, ...(seen ? { read: seen } : {}), ...(Date.now() - live.current.typed < 4000 ? { typing: true } : {}) } : {});
      running = false;
      if (over) return;
      setOffline(status === 0 || status >= 500);
      if (status === 404 || (status === 409 && body.code === "off")) return router.refresh(); // turned off, or no longer someone to talk to
      if (status === 200) {
        setPeople(body.people);
        const now = body.thread as Thread | null;
        if (now) {
          if (now.messages.length) live.current.active = Date.now();
          const whole = cursor.current === 0;
          take(now.messages);
          setState((old) => ({ locked: now.locked, started: now.started, read: Math.max(old.read, now.read), more: whole ? now.more : old.more }));
          if (now.messages.length >= 200) again = true;
        }
      }
      if (again) { again = false; return void run(); }
      next();
    };
    sync.current = () => void run();
    const back = () => { if (document.visibilityState === "visible") { live.current.active = Date.now(); void run(); } else clearTimeout(timer); };
    void run();
    document.addEventListener("visibilitychange", back);
    addEventListener("focus", back);
    addEventListener("online", back);
    return () => { over = true; clearTimeout(timer); document.removeEventListener("visibilitychange", back); removeEventListener("focus", back); removeEventListener("online", back); };
  }, [who, router, take]);

  /* ---------- sending: one after the other, in the order they were written ---------- */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const post = (one: Waiting) => {
    queue.current = queue.current.then(async () => {
      let answer = await ask("send", { with: who, text: one.text, key: one.key });
      if (answer.status === 0 || answer.status >= 500) { await new Promise((r) => setTimeout(r, 1500)); answer = await ask("send", { with: who, text: one.text, key: one.key }); }
      if (answer.status === 200) {
        // Not through the cursor: something of the other one may lie before it that has not been asked for yet.
        const { message } = answer.body as { message: Bubble };
        setMessages((all) => (all.some((m) => m.id === message.id) ? all : [...all, message].sort((a, b) => a.seq - b.seq)));
        setWaiting((all) => all.filter((w) => w.key !== one.key));
        setState((old) => ({ ...old, started: true }));
        return sync.current();
      }
      setWaiting((all) => all.map((w) => (w.key === one.key ? { ...w, failed: true } : w)));
      if (answer.body.code === "locked") setState((old) => ({ ...old, locked: true }));
      if (answer.status === 429) say(t.tooMany);
      if (answer.status === 0) setOffline(true);
    });
  };
  const write = (value: string) => { setDraft(value); if (who) { if (value) drafts.set(who, value); else drafts.delete(who); } };
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    if (text.length > max) return say(fill(t.long, { max }));
    const one = { key: newKey(), text, at: new Date().toISOString(), failed: false };
    live.current.active = Date.now();
    live.current.typed = 0;
    write("");
    setWaiting((all) => [...all, one]);
    setLow(true);
    field.current?.focus();
    post(one);
  };
  const again = (one: Waiting) => { setWaiting((all) => all.map((w) => (w.key === one.key ? { ...w, failed: false } : w))); post(one); };
  const remove = async (m: Bubble) => {
    if (!(await sure({ title: t.removeSure, yes: t.remove }))) return;
    const { status } = await ask("remove", { with: who, id: m.id });
    if (status !== 200) return say(t.failed);
    setMessages((all) => all.filter((x) => x.id !== m.id));
    sync.current();
  };
  const lock = async (locked: boolean) => {
    if (locked && !(await sure({ title: fill(t.lockSure, { name: other!.name }), body: t.lockBody, yes: t.lock, danger: false }))) return;
    const { status } = await ask("lock", { with: who, locked });
    if (status !== 200) return say(t.failed);
    setState((old) => ({ ...old, locked }));
    sync.current();
  };
  const loadOlder = async () => {
    const before = messages[0]?.seq;
    if (!before || older) return;
    setOlder(true);
    const { status, body } = await ask("older", { with: who, before });
    setOlder(false);
    if (status !== 200) return say(t.failed);
    hold.current = log.current!.scrollHeight - log.current!.scrollTop;
    setMessages((all) => [...(body.messages as Bubble[]).filter((m) => !all.some((x) => x.id === m.id)), ...all]);
    setState((old) => ({ ...old, more: body.more }));
  };

  /* ---------- where one is in the conversation ---------- */
  useLayoutEffect(() => {
    const box = log.current;
    if (!box) return;
    if (hold.current !== null) { box.scrollTop = box.scrollHeight - hold.current; hold.current = null; } else if (live.current.low) box.scrollTop = box.scrollHeight;
  }, [messages, waiting, mounted, state.locked]);
  useEffect(() => { if (low) sync.current(); }, [low]); // now they are really seen
  const scrolled = () => { const box = log.current!; setLow(box.scrollHeight - box.scrollTop - box.clientHeight < 60); };
  // On a phone the chat fills what the keyboard leaves free. Safari does not shrink the page for it, so it is measured.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view || !who) return;
    const fit = () => {
      if (view.scale > 1.05 || !room.current) return;
      room.current.style.setProperty("--free", `${view.height}px`);
      room.current.style.setProperty("--above", `${view.offsetTop}px`);
      if (live.current.low && log.current) log.current.scrollTop = log.current.scrollHeight;
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => { view.removeEventListener("resize", fit); view.removeEventListener("scroll", fit); };
  }, [who]);

  const wanted = find.trim().toLocaleLowerCase();
  const listed = wanted ? people.filter((p) => p.name.toLocaleLowerCase().includes(wanted) || String(p.number ?? "") === wanted) : people;
  const mayWrite = superAdmin || (state.started && !state.locked);
  return (
    <div className="chat" data-open={who ? "" : undefined}>
      <nav className="chat-people" aria-label={superAdmin ? t.people : t.supers}>
        {people.length > 8 && <div className="search chat-find"><label htmlFor="chat-find" className="sr-only">{t.find}</label><Icon name="search" /><input id="chat-find" type="search" className="input" placeholder={t.find} autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} dir="auto" /></div>}
        {!people.length ? <Empty icon="chat" title={superAdmin ? t.nobody : t.waiting} body={superAdmin ? t.nobodyBody : t.waitingBody} /> : !listed.length ? <p className="muted chat-none">{t.noMatch}</p> : (
          <ul>
            {listed.map((p) => (
              <li key={p.id}>
                <Go className="chat-person" href={`/admin/chat/${p.id}`} aria-current={p.id === who ? "page" : undefined}>
                  <Face p={p} />
                  <span className="grow">
                    <span className="chat-line"><strong><Name>{p.name}</Name></strong>{p.locked && <><Icon name="lock" size="sm" /><span className="sr-only">{t.locked}</span></>}{p.online && <span className="sr-only">{t.online}</span>}{mounted && p.last && <time className="faint small" dateTime={p.last.at}>{shortTime(p.last.at, lang, t)}</time>}</span>
                    <span className="chat-line small muted">{p.typing ? <span className="chat-typing">{t.typing}</span> : <span className="chat-last">{p.last ? <>{p.last.mine && t.you}<bdi>{p.last.text}</bdi></> : p.number !== null && <span className="num">{p.number}</span>}</span>}{p.unread > 0 && !(p.id === who && low) ? <span className="chat-count num" aria-label={fill(t.unread, { n: p.unread })}>{p.unread}</span> : p.last?.mine && <Icon name={p.last.read ? "checks" : "check"} size="sm" />}</span>
                  </span>
                </Go>
              </li>
            ))}
          </ul>
        )}
      </nav>
      {!who || !other ? <div className="chat-empty"><Empty icon="chat" title={t.pick} body={t.pickBody} /></div> : (
        <section ref={room} className="chat-room" aria-labelledby="chat-with">
          <header className="chat-head">
            <Go className="doc-tool chat-back" href="/admin/chat" aria-label={t.back}><Icon name="arrow" className="i-back" /></Go>
            <Face p={other} small />
            <div className="grow"><h2 id="chat-with"><Name>{other.name}</Name></h2><p className={other.online || other.typing ? "small chat-on" : "small muted"} role="status">{mounted ? seenText(other, lang, t) : other.online ? t.online : "\u00a0"}</p></div>
            {state.locked && <span className="badge"><Icon name="lock" size="sm" />{t.locked}</span>}
            {superAdmin && <Menu label={t.options}><MenuItem icon={state.locked ? "unlock" : "lock"} onClick={() => void lock(!state.locked)}>{state.locked ? t.unlock : t.lock}</MenuItem></Menu>}
          </header>
          {offline && <p className="chat-offline small" role="status"><Icon name="wifi-off" size="sm" />{t.offline}</p>}
          <div className="chat-area">
            <div ref={log} className="chat-log" role="log" aria-label={fill(t.messages, { name: other.name })} tabIndex={0} onScroll={scrolled}>
              {state.more && <button type="button" className="btn btn-sm btn-line chat-older" aria-busy={older || undefined} onClick={() => void loadOlder()}>{t.older}</button>}
              {!messages.length && !waiting.length && <p className="chat-note muted">{superAdmin ? fill(t.begin, { name: other.name }) : t.waitingBody}</p>}
              {messages.map((m, i) => {
                const before = messages[i - 1];
                const day = mounted && (!before || dayOf(before.at) !== dayOf(m.at));
                const joined = !!before && !day && before.mine === m.mine && Date.parse(m.at) - Date.parse(before.at) < 300_000;
                const read = m.mine && m.seq <= state.read;
                return (
                  <Fragment key={m.id}>
                    {day && <p className="chat-note"><span className="chip">{dayName(m.at, lang, t)}</span></p>}
                    {m.seq === freshFrom && <p className="chat-note chat-fresh"><span>{t.fresh}</span></p>}
                    <div className="msg" data-mine={m.mine || undefined} data-joined={joined || undefined}>
                      <div className="msg-in"><span className="msg-text" dir="auto"><Said text={m.text} /></span><span className="msg-meta">{mounted && <time dateTime={m.at}>{hourOf(m.at, lang)}</time>}{m.mine && <><Icon name={read ? "checks" : "check"} size="sm" className={read ? "is-read" : ""} /><span className="sr-only">{read ? t.states.read : t.states.sent}</span></>}</span></div>
                      <Menu label={t.more}><MenuItem icon="copy" onClick={() => void navigator.clipboard?.writeText(m.text).then(() => say(t.copied), () => say(t.failed))}>{t.copy}</MenuItem>{m.mine && <MenuItem icon="trash" danger onClick={() => void remove(m)}>{t.remove}</MenuItem>}</Menu>
                    </div>
                  </Fragment>
                );
              })}
              {waiting.map((w) => (
                <div key={w.key} className="msg" data-mine data-failed={w.failed || undefined}>
                  <div className="msg-in"><span className="msg-text" dir="auto">{w.text}</span><span className="msg-meta">{w.failed ? <><Icon name="alert" size="sm" />{t.states.failed}</> : <><Icon name="clock" size="sm" /><span className="sr-only">{t.states.sending}</span></>}</span></div>
                  {w.failed && <span className="msg-again"><button type="button" className="btn btn-sm btn-quiet" onClick={() => again(w)}><Icon name="refresh" />{t.again}</button><button type="button" className="btn btn-sm btn-line" onClick={() => setWaiting((all) => all.filter((x) => x.key !== w.key))}>{t.discard}</button></span>}
                </div>
              ))}
            </div>
            <button type="button" className="chat-end" data-on={!low || undefined} inert={low} aria-label={t.end} onClick={() => { log.current!.scrollTo({ top: log.current!.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }}><Icon name="chevron-down" />{other.unread > 0 && <span className="chat-count num">{other.unread}</span>}</button>
          </div>
          {superAdmin && state.locked && <p className="chat-lock small muted"><Icon name="lock" size="sm" />{t.lockedOwn}</p>}
          {!mayWrite ? <p className="chat-lock muted"><Icon name="lock" size="sm" />{state.locked ? t.lockedYou : t.waitingBody}</p> : (
            <form className="chat-write" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <label htmlFor="chat-text" className="sr-only">{t.write}</label>
              <textarea ref={field} id="chat-text" className="textarea" rows={1} dir="auto" placeholder={t.write} value={draft} maxLength={max} enterKeyHint={undefined}
                onChange={(e) => { write(e.target.value); live.current.typed = live.current.active = Date.now(); }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); send(); } }} />
              <button type="submit" className="btn chat-send" aria-label={t.send} disabled={!draft.trim()}><Icon name="send" flip /></button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
