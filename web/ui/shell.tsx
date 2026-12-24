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
import { announce } from "./news-store";
import { returnTo } from "./place";
import { working } from "./working";

type Tab = { key: string; href: string; label: string; icon: IconName; on: boolean };
const under = (path: string, ...roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));
/** Where a student was in each tab, so that coming back continues there, as in an installed app. */
const places = new Map<string, { url: string; y: number }>();

/** `admin` only decides whether the shortcut to the dashboard is drawn. The dashboard checks for itself. */
export function Shell({ icon, signedIn, admin, t, search, words }: { icon: string; signedIn: boolean; admin: boolean; t: Text["shell"]; search: Text["search"]; words: { retry: string; browse: string } }) {
  const path = usePathname();
  const searching = useFinder();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const [chats, setChats] = useState(0);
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

  /* ---------- the badge, and noticing that this device was signed out ---------- */
  useEffect(() => {
    if (!signedIn) return;
    let gone = false;
    let askedAt = 0;
    const ask = async () => {
      if (document.visibilityState === "hidden") return;
      askedAt = Date.now();
      const answer = await fetch("/notifications/unread-count").catch(() => null);
      if (gone || !answer) return;
      if (answer.status === 401) { window.dispatchEvent(new Event("ohs:signed-out")); return void router.refresh(); }
      if (!answer.ok) return;
      const { count, news, chats: waiting = 0 } = await answer.json();
      setUnread(count);
      setChats(waiting);
      if (news) announce(news);
      void (count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch(() => {});
    };
    void ask();
    // A push message brings the number at once ("ohs:notices"); this is for those without, and need not be often.
    const timer = setInterval(ask, 5 * 60_000);
    const back = () => { if (Date.now() - askedAt > 60_000) void ask(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("ohs:notices", ask);
    return () => { gone = true; clearInterval(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("ohs:notices", ask); };
  }, [signedIn, router]);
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

  const open = (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); finder.open(); };
  return (
    <>
      <a className="skip-link" href="#main">{t.skip}</a>
      <Travel path={path} label={t.loading} />
      <header className="topbar">
        <div className="wrap topbar-in">
          <Go className="brand" href="/" aria-label={t.brandHome}><img src={icon} width={32} height={32} alt="" /><span>OHS Academy</span></Go>
          <nav className="topnav" aria-label={t.mainNav}>
            {tabs.filter((x) => x.key !== "notices" && x.key !== "search").map((x) => { const link = <Go key={x.key} href={x.href} aria-current={x.on ? "page" : undefined}><Icon name={x.icon} flip={x.icon === "login"} />{x.label}</Go>; return x.key === "account" && admin ? <More key={x.key} t={t} chats={chats}>{link}</More> : link; })}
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
        {tabs.map((x) => { const link = (
          <Go key={x.key} className="tab" href={x.href} aria-current={here(x)} data-stays={x.key === "search" ? "" : undefined} onClick={(e) => leave(e, x)} onTouchStart={x.key === "search" ? finder.near : undefined}>
            <span className="tab-icon"><Icon name={x.icon} flip={x.icon === "login"} fill={!!here(x)} />{x.key === "notices" && unread > 0 && <span className="bell-badge num" aria-hidden="true">{badge}</span>}</span>
            <span>{x.label}{x.key === "notices" && unread > 0 && <span className="sr-only">{noticesLabel.slice(t.notifications.length)}</span>}</span>
          </Go>
        ); return x.key === "account" && admin ? <More key={x.key} t={t} chats={chats}>{link}</More> : link; })}
      </nav>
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
/** The dashboard and the private chat, one step nearer for admins: it shows while a mouse is over the account, or the keyboard is on it. */
function More({ t, chats, children }: { t: Text["shell"]; chats: number; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="nav-more" onPointerEnter={(e) => { if (e.pointerType === "mouse") setShown(true); }} onPointerLeave={() => setShown(false)} onFocus={(e) => { if (e.target.matches(":focus-visible")) setShown(true); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setShown(false); }} onKeyDown={(e) => { if (e.key === "Escape") setShown(false); }} onClick={() => setShown(false)}>
      {children}
      {shown && <span className="nav-list"><Go className="menu-item" href="/dashboard"><Icon name="grid" />{t.dashboard}</Go><Go className="menu-item" href="/admin/chat"><Icon name="chat" />{t.chat}{chats > 0 && <span className="badge badge-brand num">{chats}</span>}</Go></span>}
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
  const opened = useRef(false);
  useEffect(() => {
    arrived();
    if (opened.current) document.documentElement.dataset.moved = ""; // from now on pages appear softly; the first one is simply there
    opened.current = true;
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
