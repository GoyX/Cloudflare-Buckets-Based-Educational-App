import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { language, logout, savePush, theme } from "@/app/actions";
import { get, look, words } from "@/server/page";
import { fill } from "@/text/fill";
import { CopyId } from "@/ui/copy";
import { Send } from "@/ui/form";
import { Go } from "@/ui/go";
import { Icon, type IconName } from "@/ui/icon";
import { InstallTip } from "@/ui/install-tip";
import { LogoutForm } from "@/ui/logout";
import { Cover, Empty, Notice, Stitch } from "@/ui/parts";
import { PushPanel } from "@/ui/push";
import { PushKinds } from "@/ui/push-kinds";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.account.title });
const Row = ({ href, icon, title, body }: { href: string; icon: IconName; title: string; body?: string }) => <li><Go className="row-link" href={href}><Icon name={icon} /><span className="grow"><strong>{title}</strong>{body && <span className="small muted">{body}</span>}</span><Icon name="arrow" flip /></Go></li>;
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; failed?: string }> }) {
  const [me, { t, lang }, { tab, failed }] = await Promise.all([get("profile"), words(), searchParams]);
  const a = t.account;
  const settings = tab === "settings";
  const [quiet, chosen] = await Promise.all([settings ? get("preferences") : null, look()]);
  return (
    <main id="main" className="wrap-narrow">
      <header className="profile-head">
        <span className={`avatar av-${(me.userId ?? 0) % 6}`} aria-hidden="true">{(Array.from(me.name.trim())[0] ?? "?").toUpperCase()}</span>
        <div className="grow"><h1 style={{ fontSize: "1.5rem" }}><Name>{me.name}</Name></h1><p className="muted small">{me.superAdmin ? a.superRole : me.admin ? a.adminRole : a.role}</p></div>
      </header>
      <nav className="seg profile-tabs" aria-label={a.tabs}>
        <Go href="/profile" aria-current={settings ? undefined : "page"}>{a.title}</Go>
        <Go href="/profile?tab=settings" aria-current={settings ? "page" : undefined}>{a.settings}</Go>
      </nav>
      {failed && <Notice kind="error">{t.say.unavailable}</Notice>}
      {settings ? (
        <div className="stack">
          {quiet!.open ? <><PushPanel t={t.push} /><PushKinds t={t.push} quiet={quiet!} action={savePush} /></> : <Notice>{t.push.closed}</Notice>}
          <section className="panel stack" aria-labelledby="theme">
            <div><h2 className="panel-title" id="theme">{a.theme}</h2><p className="muted small">{a.themeBody}</p></div>
            <form action={theme} className="cluster">
              {(["device", "light", "dark"] as const).map((x) => <button key={x} type="submit" name="theme" value={x} className={x === chosen ? "btn btn-sm btn-quiet" : "btn btn-sm btn-line"} aria-pressed={x === chosen}>{x === chosen && <Icon name="check" />}{a.themes[x]}</button>)}
            </form>
          </section>
          <section className="panel stack" aria-labelledby="language">
            <div><h2 className="panel-title" id="language">{a.language}</h2><p className="muted small">{a.languageBody}</p></div>
            <form action={language} className="cluster">
              {(["ar", "en"] as const).map((l) => <button key={l} type="submit" name="lang" value={l} lang={l} className={l === lang ? "btn btn-sm btn-quiet" : "btn btn-sm btn-line"} aria-pressed={l === lang}>{l === lang && <Icon name="check" />}{l === "ar" ? "العربية" : "English"}</button>)}
            </form>
          </section>
          <ul className="list-rows"><Row href="/change-password" icon="key" title={a.changePassword} />{me.admin && <Row href="/admin/two-step" icon="shield" title={a.mfa} />}{me.privacy && <Row href="/privacy" icon="lock" title={a.privacy} />}</ul>
        </div>
      ) : (
        <div className="stack" style={{ gap: "1.75rem" }}>
          <section className="panel" aria-label={a.facts}>
            <div className="facts-list">
              <div><Icon name="mail" /><div className="grow"><span className="k">{a.email}</span><span className="v" style={{ display: "block" }}><bdi dir="ltr">{me.email}</bdi></span></div></div>
              {me.userId !== null && <div><Icon name="id" /><div className="grow"><span className="k">{a.id}</span><div className="idrow v"><CopyId id={me.userId} t={{ copy: a.copy, copied: a.copied }} /></div></div></div>}
              <div><Icon name="key" /><div className="grow"><Go href="/change-password" className="link">{a.changePassword}</Go></div></div>
            </div>
          </section>
          <section aria-labelledby="mine-title" className="stack" style={{ gap: ".875rem" }}>
            <h2 className="section-title" id="mine-title">{a.mine}</h2>
            {me.courses.length === 0 ? <Empty panel icon="book" title={a.emptyTitle} body={a.emptyBody}><Go href="/courses" className="btn btn-quiet">{a.browse}</Go></Empty> : (
              <ul className="stack" style={{ gap: ".75rem" }}>
                {me.courses.map((course) => {
                  const label = fill(t.home.done, { done: course.done, total: course.total });
                  return <li className="mine" key={course.id}><Cover name={course.cover} sizes="84px" /><div className="grow"><p style={{ fontWeight: 600, lineHeight: 1.5 }}><Name>{course.title}</Name></p>{course.total > 0 && <><Stitch done={course.done} total={course.total} label={label} /><p className="small muted">{label}</p></>}</div><Go href={`/watch/${course.id}`} className="btn btn-sm">{a.watch}<Icon name="play" /></Go></li>;
                })}
              </ul>
            )}
          </section>
          <ul className="list-rows">{me.admin && <Row href="/dashboard" icon="grid" title={a.admin} body={a.adminBody} />}<Row href="/support" icon="help" title={a.support} body={a.supportBody} /></ul>
          <InstallTip t={t.install} />
          <LogoutForm action={logout}><input type="hidden" name="logout" value="1" /><Send className="btn btn-danger btn-sm" icon="logout">{a.logout}</Send></LogoutForm>
        </div>
      )}
      {me.credit && <p className="credit"><a href={me.credit.url} target="_blank" rel="noopener noreferrer"><bdi>{me.credit.text}</bdi></a></p>}
    </main>
  );
}
