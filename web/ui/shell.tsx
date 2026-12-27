"use client";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Text } from "@/text";
import { fill } from "@/text/fill";
import { Go } from "./go";
import { Icon, type IconName } from "./icon";
import { diary } from "./diary";
import { Finder, finder, useFinder } from "./finder";
import { Menu } from "./menu";
import { lens, refract } from "./glass";
import { live } from "./live";
import { announce } from "./news-store";
import { returnTo } from "./place";
import { working } from "./working";

type Tab = { key: string; href: string; label: string; icon: IconName; on: boolean };
const under = (path: string, ...roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));
/** Where a student was in each tab, so that coming back continues there, as in an installed app. */
const places = new Map<string, { url: string; y: number }>();

/** Whether a page shows what has just changed somewhere else. Never while a lecture plays or something is being written. */
const shows = (path: string, what: string) => {
  if (what === "desk") return under(path, "/dashboard", "/admin/payments", "/admin/support") && !/^\/admin\/support\/./.test(path);
  if (what === "chats") return path === "/dashboard";
  if (what === "settings") return !/^\/(watch|admin|manage|dashboard|login|signup|payment|support)(\/|$)/.test(path) || path === "/admin/chat" || path.startsWith("/admin/chat/");
  if (what === "status") return path === "/";
  if (what === "course") return path === "/" || under(path, "/courses", "/course", "/payment", "/notifications", "/profile");
  return path === "/notifications" || (/^(files|lecture)$/.test(what) && (path === "/" || under(path, "/course"))); // the list itself, and what is new
};

/** `admin` only decides whether the shortcut to the dashboard is drawn. The dashboard checks for itself. */
export function Shell({ icon, signedIn, admin, t, search, words }: { icon: string; signedIn: boolean; admin: boolean; t: Text["shell"]; search: Text["search"]; words: { retry: string; browse: string } }) {
  const path = usePathname();
  const searching = useFinder();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const [chats, setChats] = useState(0);
  const [desk, setDesk] = useState(0);
  const tabs: Tab[] = [
    { key: "home", href: "/", label: t.home, icon: "home", on: path === "/" },
    { key: "courses", href: "/courses", label: t.courses, icon: "book", on: under(path, "/courses", "/course", "/payment", "/watch") },
    ...(signedIn ? [{ key: "notices", href: "/notifications", label: t.notifications, icon: "bell" as const, on: under(path, "/notifications") }, { key: "account", href: "/profile", label: t.account, icon: "user" as const, on: under(path, "/profile", "/support", "/change-password", "/dashboard", "/admin", "/manage", "/privacy") }] : [{ key: "account", href: "/login", label: t.login, icon: "login" as const, on: under(path, "/login", "/signup", "/forgot-password", "/reset-password", "/verify") }]),
    { key: "search", href: "/search", label: t.search, icon: "search", on: searching || under(path, "/search") },
  ];
  const here = (tab: Tab) => (tab.on && (tab.key === "search" || !searching) ? "page" : undefined);

  /* ---------- a tab remembers its place ---------- */
  const wanted = useRef<{ url: string; y: number } | null>(null);
  const leave = (event: React.MouseEvent, tab: Tab) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    // The first tap opens the search, the next one empties it and brings the keyboard back.
    if (tab.key === "search") { event.preventDefault(); return finder.open(); }
    const active = tabs.find((x) => x.on && x.key !== "search");
    if (searching) { if (path === tab.href) { event.preventDefault(); return finder.shut(); } finder.leave(); }
    if (active && active.key !== tab.key) {
      places.set(active.key, { url: location.pathname + location.search, y: scrollY });
      const place = places.get(tab.key);
      if (place) { event.preventDefault(); wanted.current = place; router.push(place.url, { scroll: false }); }
    } else if (path === tab.href) { event.preventDefault(); scrollTo({ top: 0, behavior: "smooth" }); }
  };
  useEffect(() => { const place = wanted.current; if (place && place.url.split("?")[0] === path) { wanted.current = null; returnTo(place.y); } }, [path]);

  /* ---------- the badges, news, and noticing that this device was signed out: all of it comes over the open connection ---------- */
  const at = useRef(path);
  at.current = path;
  /** Something changed that a page seen earlier, and still in memory, does not show yet. */
  const old = useRef(false);
  useEffect(() => {
    if (!signedIn) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let missed = false;
    const take = (now: { count?: number; chats?: number; desk?: number; news?: string | null }) => {
      if (now.chats !== undefined) setChats(now.chats);
      if (now.desk !== undefined) setDesk(now.desk);
      if (now.news !== undefined) announce(now.news);
      if (now.count === undefined) return;
      setUnread(now.count);
      void (now.count ? navigator.setAppBadge?.(now.count) : navigator.clearAppBadge?.())?.catch(() => {});
    };
    /** The page on the screen shows this: it is fetched again and changes in place. Not all phones at the same moment. */
    const redraw = (what: string) => {
      if (!shows(at.current, what)) { old.current = true; return; }
      if (document.visibilityState === "hidden") { missed = true; return; }
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 200 + Math.random() * 1800);
    };
    const out = () => { if (!under(at.current, "/watch")) router.refresh(); }; // the player says it itself, over the lecture
    /** Only while no connection can be had. */
    const ask = async () => {
      const answer = await fetch("/notifications/unread-count").catch(() => null);
      if (gone || !answer) return;
      if (answer.status === 401) return void window.dispatchEvent(new Event("ohs:signed-out"));
      if (answer.ok) take(await answer.json());
    };
    const stopHearing = live.subscribe((heard) => {
      if (heard.t === "pulse") { take(heard); if (heard.about) redraw(heard.about); }
      else if (heard.t === "chat") { setChats(heard.chats); redraw("chats"); }
      else if (heard.t === "changed") redraw(heard.what);
      else if (heard.t === "lost") old.current = true; // what happens now is not heard
    });
    const stop = live.start(() => void ask());
    const back = () => { if (document.visibilityState === "visible" && missed) { missed = false; router.refresh(); } };
    // From the service worker: for an app whose connection is just being made again.
    const pushed = () => { if (!live.isOpen() && document.visibilityState === "visible") void ask(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("ohs:notices", pushed);
    window.addEventListener("ohs:signed-out", out);
    return () => { gone = true; clearTimeout(timer); stop(); stopHearing(); document.removeEventListener("visibilitychange", back); window.removeEventListener("ohs:notices", pushed); window.removeEventListener("ohs:signed-out", out); };
  }, [signedIn, router]);
  /* A page from memory is shown at once, and asked for again behind it when it may be behind: after a change, or after a lecture. */
  const last = useRef(path);
  useEffect(() => {
    const from = last.current;
    last.current = path;
    if (under(from, "/watch")) old.current = true;
    if (!old.current || from === path || under(path, "/watch", "/admin", "/manage")) return;
    old.current = false;
    router.refresh();
  }, [path, router]);
  const noticesLabel = unread ? fill(t.unreadCount, { n: unread }) : t.notifications;
  const badge = unread > 99 ? "99+" : unread;

  /* ---------- keys ---------- */
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
      if (document.querySelector("dialog[open]")) return;
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) { e.preventDefault(); finder.open(); }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  /* ---------- the glass of the bar on phones ---------- */
  const pill = useRef<HTMLDivElement>(null);
  const round = useRef<HTMLDivElement>(null);
  const pillFilter = useRef<SVGFilterElement>(null);
  const roundFilter = useRef<SVGFilterElement>(null);
  useEffect(() => {
    const stops = [lens(pill.current!), refract(pill.current!, pillFilter.current!), refract(round.current!, roundFilter.current!)];
    return () => stops.forEach((stop) => stop());
  }, []);

  const open = (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); finder.open(); };
  const tab = (x: Tab) => (
    <Go key={x.key} className="tab" whole={x.key !== "search"} href={x.href} aria-current={here(x)} data-stays={x.key === "search" ? "" : undefined} onClick={(e) => leave(e, x)} onTouchStart={x.key === "search" ? finder.near : undefined}>
      <span className="tab-icon"><Icon name={x.icon} flip={x.icon === "login"} fill={!!here(x)} />{x.key === "notices" && unread > 0 && <span className="bell-badge num" aria-hidden="true">{badge}</span>}</span>
      <span className="sr-only">{x.label}{x.key === "notices" && unread > 0 && noticesLabel.slice(t.notifications.length)}</span>
    </Go>
  );
  return (
    <>
      <a className="skip-link" href="#main">{t.skip}</a>
      <Travel path={path} label={t.loading} />
      <header className="topbar">
        <div className="wrap topbar-in">
          <Go className="brand" href="/" aria-label={t.brandHome}><img src={icon} width={32} height={32} alt="" /><span>OHS Academy</span></Go>
          <nav className="topnav" aria-label={t.mainNav}>
            {tabs.filter((x) => x.key !== "notices" && x.key !== "search").map((x) => { const link = <Go key={x.key} href={x.href} aria-current={x.on ? "page" : undefined}><Icon name={x.icon} flip={x.icon === "login"} />{x.label}</Go>; return x.key === "account" && admin ? <More key={x.key} t={t} chats={chats} desk={desk}>{link}</More> : link; })}
          </nav>
          <div className="topbar-actions">
            <Go className="top-search" href="/search" data-stays="" onClick={open} onPointerEnter={finder.near}><Icon name="search" /><span className="grow">{t.search}</span><Keys /></Go>
            {signedIn ? (
              <Go className="bell" href="/notifications" aria-label={noticesLabel} aria-current={under(path, "/notifications") ? "page" : undefined}><Icon name="bell" />{unread > 0 && <span className="bell-badge num" aria-hidden="true">{badge}</span>}</Go>
            ) : (
              <Go className="btn btn-sm btn-quiet" href="/signup">{t.signup}</Go>
            )}
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label={t.bottomNav}>
        {/* Icons alone, as on the phone's own bar: the names stay for screen readers. The search stands by itself. */}
        <div ref={pill} className="glass tab-pill">
          <span className="tab-lens" aria-hidden="true" />
          {tabs.filter((x) => x.key !== "search").map((x) => (x.key === "account" && admin ? <More key={x.key} t={t} chats={chats} desk={desk}>{tab(x)}</More> : tab(x)))}
        </div>
        <div ref={round} className="glass tab-round">{tabs.filter((x) => x.key === "search").map(tab)}</div>
      </nav>
      <svg className="glass-filters" aria-hidden="true" focusable="false">
        {([["glass-pill", pillFilter], ["glass-round", roundFilter]] as const).map(([id, ref]) => (
          <filter key={id} ref={ref} id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage result="map" x="0" y="0" preserveAspectRatio="none" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale="36" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        ))}
      </svg>
      <Finder t={search} signedIn={signedIn} words={words} />
      <Connection t={t} />
    </>
  );
}

/** The keys that open the search, as they are written on this computer. Nothing on a device without a keyboard. */
function Keys() {
  const mac = useSyncExternalStore(() => () => {}, () => /Mac/.test(navigator.platform), () => false);
  return <kbd className="num" aria-hidden="true">{mac ? "⌘K" : "Ctrl K"}</kbd>;
}
/** The dashboard and the private chat, one step nearer for admins: a small arrow beside the account opens them. */
function More({ t, chats, desk, children }: { t: Text["shell"]; chats: number; desk: number; children: ReactNode }) {
  const all = chats + desk;
  const Row = ({ href, icon, label, n }: { href: string; icon: IconName; label: string; n: number }) => <Go className="menu-item" href={href}><Icon name={icon} /><span className="grow">{label}</span>{n > 0 && <span className="badge badge-brand num" aria-label={fill(t.waiting, { n })}>{n}</span>}</Go>;
  return (
    <span className="nav-more">
      {children}
      <Menu label={all ? `${t.accountMore}, ${fill(t.waiting, { n: all })}` : t.accountMore} className="menu-roomy" button={{ className: "nav-arrow", inside: <><Icon name="chevron-down" size="sm" />{all > 0 && <span className="nav-dot" aria-hidden="true" />}</> }}>
        <Row href="/dashboard" icon="grid" label={t.dashboard} n={desk} />
        <Row href="/admin/chat" icon="chat" label={t.chat} n={chats} />
      </Menu>
    </span>
  );
}
/** The thin line at the top while a page is on its way, or something is being saved. */
function Travel({ path, label }: { path: string; label: string }) {
  const [going, setGoing] = useState(false);
  const saving = useSyncExternalStore(working.subscribe, working.now, working.none);
  const [slow, setSlow] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const arrived = useCallback(() => { timers.current.forEach(clearTimeout); timers.current = []; setGoing(false); }, []);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a");
      if (!link || e.defaultPrevented === false || e.button || e.metaKey || e.ctrlKey || link.dataset.stays !== undefined || link.target === "_blank" || link.origin !== location.origin) return;
      if (link.pathname === location.pathname) return;
      arrived();
      // Not for a page that is there at once, and never for good: a page that sends back to this one changes no address.
      timers.current = [setTimeout(() => setGoing(true), 120), setTimeout(arrived, 12_000)];
    };
    document.addEventListener("click", click);
    addEventListener("pageshow", arrived);
    return () => { arrived(); document.removeEventListener("click", click); removeEventListener("pageshow", arrived); };
  }, [arrived]);
  useEffect(() => { if (!saving) return setSlow(false); const timer = setTimeout(() => setSlow(true), 200); return () => clearTimeout(timer); }, [saving]);
  // The body tells the design which light is on: lectures are always watched in the dark.
  useEffect(() => {
    arrived();
    if (path.startsWith("/watch/")) document.body.dataset.mode = "theatre"; else delete document.body.dataset.mode;
    diary.note("info", `opened ${path}`);
  }, [path, arrived]);
  return going || slow ? <div className="loader" role="status"><span /><b className="sr-only">{label}</b></div> : null;
}

function Connection({ t }: { t: Text["shell"] }) {
  const [state, setState] = useState<"offline" | "online" | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const off = () => { clearTimeout(timer); setState("offline"); };
    const on = () => { setState("online"); timer = setTimeout(() => setState(null), 2500); };
    if (navigator.onLine === false) off();
    addEventListener("offline", off);
    addEventListener("online", on);
    return () => { clearTimeout(timer); removeEventListener("offline", off); removeEventListener("online", on); };
  }, []);
  return <div className="net-banner" role="status" aria-live="polite" data-kind={state ?? "online"} data-visible={state ? "true" : "false"}>{state && t[state]}</div>;
}
