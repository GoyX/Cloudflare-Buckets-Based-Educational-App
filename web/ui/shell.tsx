"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Text } from "@/text";
import { fill } from "@/text/fill";
import { Go } from "./go";
import { Icon, type IconName } from "./icon";
import { diary } from "./diary";
import { returnTo } from "./place";

type Tab = { key: string; href: string; label: string; icon: IconName; on: boolean };
const under = (path: string, ...roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));
/** Where a student was in each tab, so that coming back continues there, as in an installed app. */
const places = new Map<string, { url: string; y: number }>();

export function Shell({ signedIn, t }: { signedIn: boolean; t: Text["shell"] }) {
  const path = usePathname();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const tabs: Tab[] = [
    { key: "home", href: "/", label: t.home, icon: "home", on: path === "/" },
    { key: "courses", href: "/courses", label: t.courses, icon: "book", on: under(path, "/courses", "/course", "/payment", "/watch") },
    ...(signedIn ? [{ key: "notices", href: "/notifications", label: t.notifications, icon: "bell" as const, on: under(path, "/notifications") }, { key: "account", href: "/profile", label: t.account, icon: "user" as const, on: under(path, "/profile", "/support", "/change-password", "/dashboard", "/admin", "/manage", "/privacy") }] : [{ key: "account", href: "/login", label: t.login, icon: "login" as const, on: under(path, "/login", "/signup", "/forgot-password", "/reset-password", "/verify") }]),
    { key: "search", href: "/search", label: t.search, icon: "search", on: under(path, "/search") },
  ];

  /* ---------- a tab remembers its place ---------- */
  const wanted = useRef<{ url: string; y: number } | null>(null);
  const leave = (event: React.MouseEvent, tab: Tab) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    const active = tabs.find((x) => x.on);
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
    const ask = async () => {
      if (document.visibilityState === "hidden") return;
      const answer = await fetch("/notifications/unread-count").catch(() => null);
      if (gone || !answer) return;
      if (answer.status === 401) { window.dispatchEvent(new Event("ohs:signed-out")); return void router.refresh(); }
      if (!answer.ok) return;
      const { count } = await answer.json();
      setUnread(count);
      void (count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch(() => {});
    };
    void ask();
    const timer = setInterval(ask, 120_000);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("ohs:notices", ask);
    return () => { gone = true; clearInterval(timer); document.removeEventListener("visibilitychange", ask); window.removeEventListener("ohs:notices", ask); };
  }, [signedIn, router]);
  const noticesLabel = unread ? fill(t.unreadCount, { n: unread }) : t.notifications;
  const badge = unread > 99 ? "99+" : unread;

  /* ---------- keys ---------- */
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !typing)) { e.preventDefault(); router.push("/search"); }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [router]);

  return (
    <>
      <a className="skip-link" href="#main">{t.skip}</a>
      <Travel path={path} label={t.loading} />
      <header className="topbar">
        <div className="wrap topbar-in">
          <Go className="brand" href="/" aria-label={t.brandHome}><img src="/icons/favicon-96x96.png" width={32} height={32} alt="" /><span>OHS Academy</span></Go>
          <nav className="topnav" aria-label={t.mainNav}>
            {tabs.filter((x) => x.key !== "notices" && x.key !== "search").map((x) => <Go key={x.key} href={x.href} aria-current={x.on ? "page" : undefined}><Icon name={x.icon} flip={x.icon === "login"} />{x.label}</Go>)}
          </nav>
          <div className="topbar-actions">
            <Go className="top-search" href="/search"><Icon name="search" />{t.search}<kbd className="num">Ctrl K</kbd></Go>
            {signedIn ? (
              <Go className="bell" href="/notifications" aria-label={noticesLabel} aria-current={under(path, "/notifications") ? "page" : undefined}><Icon name="bell" />{unread > 0 && <span className="bell-badge num" aria-hidden="true">{badge}</span>}</Go>
            ) : (
              <Go className="btn btn-sm btn-quiet" href="/signup">{t.signup}</Go>
            )}
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label={t.bottomNav}>
        {tabs.map((x) => (
          <Go key={x.key} className="tab" href={x.href} aria-current={x.on ? "page" : undefined} onClick={(e) => leave(e, x)}>
            <span className="tab-icon"><Icon name={x.icon} flip={x.icon === "login"} fill={x.on} />{x.key === "notices" && unread > 0 && <span className="bell-badge num" aria-hidden="true">{badge}</span>}</span>
            <span>{x.label}{x.key === "notices" && unread > 0 && <span className="sr-only">{noticesLabel.slice(t.notifications.length)}</span>}</span>
          </Go>
        ))}
      </nav>
      <Connection t={t} />
    </>
  );
}

/** The thin line at the top while a page is on its way. */
function Travel({ path, label }: { path: string; label: string }) {
  const [from, setFrom] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a");
      if (!link || e.defaultPrevented === false || e.button || e.metaKey || e.ctrlKey || link.target === "_blank" || link.origin !== location.origin) return;
      if (link.pathname === location.pathname) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setFrom(location.pathname), 120);
    };
    document.addEventListener("click", click);
    return () => { clearTimeout(timer.current); document.removeEventListener("click", click); };
  }, []);
  // The body tells the design which light is on: lectures are always watched in the dark.
  useEffect(() => {
    clearTimeout(timer.current); // it was there before the line had to show
    if (path.startsWith("/watch/")) document.body.dataset.mode = "theatre"; else delete document.body.dataset.mode;
    diary.note("info", `opened ${path}`);
  }, [path]);
  return from === path ? <div className="loader" role="status"><span /><b className="sr-only">{label}</b></div> : null;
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
