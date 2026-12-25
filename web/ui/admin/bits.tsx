import { Name } from "@/ui/name";
import Form from "next/form";
import type { ReactNode } from "react";
import type { AdminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Go } from "../go";
import { Icon, type IconName } from "../icon";

export const Head = ({ title, up, children, beside }: { title: ReactNode; up?: { href: string; label: string }[]; children?: ReactNode; beside?: ReactNode }) => (
  <header className="page-head">
    {!!up?.length && <p className="small">{up.map((x, i) => <span key={x.href}>{i > 0 && " · "}<Go href={x.href} className="link"><Name>{x.label}</Name></Go></span>)}</p>}
    {beside ? <div className="between"><h1>{title}</h1>{beside}</div> : <h1>{title}</h1>}
    {children}
  </header>
);
export const Panel = ({ id, title, beside, children, className = "panel stack", wide = true }: { id: string; title: ReactNode; beside?: ReactNode; children: ReactNode; className?: string; wide?: boolean }) => (
  <section className={className} id={id} aria-labelledby={`${id}-title`} style={wide ? undefined : { maxWidth: "34rem" }}>
    {beside ? <div className="between"><h2 className="panel-title" id={`${id}-title`}>{title}</h2>{beside}</div> : <h2 className="panel-title" id={`${id}-title`}>{title}</h2>}
    {children}
  </section>
);
/** A part of a long page that is opened when it is wanted. It works without the script, and ui/admin/open-at.tsx opens the one an address names. */
export const Drawer = ({ id, icon, title, hint, beside, open, level = 3, children }: { level?: 2 | 3; id: string; icon: IconName; title: string; hint?: string; beside?: ReactNode; open?: boolean; children: ReactNode }) => (
  <details className="chapter drawer" id={id} open={open}>
    <summary><span className="tile-icon"><Icon name={icon} /></span><span className="grow"><span className="drawer-title" role="heading" aria-level={level} id={`${id}-title`}>{title}</span>{hint && <span className="chapter-sub">{hint}</span>}</span>{beside}<Icon name="chevron-down" /></summary>
    <div className="drawer-in stack">{children}</div>
  </details>
);
export const Group = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => <section aria-labelledby={id} className="stack group"><h2 className="section-title" id={id}>{title}</h2><div className="drawers">{children}</div></section>;
export const Meter = ({ percent, label }: { percent: number; label?: string }) => <span className="meter" role={label ? "img" : undefined} aria-label={label}><span style={{ width: `${percent}%` }} /></span>;
export const Mail = ({ children }: { children: string }) => <p className="small muted"><bdi dir="ltr" className="anywhere">{children}</bdi></p>;
export const Badge = ({ kind, icon, children }: { kind?: "ok" | "warn" | "brand"; icon?: IconName; children: ReactNode }) => <span className={kind ? `badge badge-${kind}` : "badge"}>{icon && <Icon name={icon} size="sm" />}{children}</span>;
/** Older and newer. The address holds the page, so "back" works. */
export const Pager = ({ page, more, href, t }: { page: number; more: boolean; href: (page: number) => string; t: Pick<AdminText, "more" | "less" | "pages" | "page"> }) => (page === 1 && !more ? null : (
  <nav className="between pager" aria-label={t.pages}>
    {page > 1 ? <Go className="btn btn-sm btn-line" href={href(page - 1)} rel="prev">{t.less}</Go> : <span />}
    <span className="small muted" aria-current="page">{fill(t.page, { n: page })}</span>
    {more ? <Go className="btn btn-sm btn-line" href={href(page + 1)} rel="next">{t.more}</Go> : <span />}
  </nav>
));
/** A choice of views as buttons, each with its own address. */
export const Views = ({ label, items }: { label: string; items: { href: string; label: string; count?: number; on: boolean }[] }) => (
  <nav className="cluster views" aria-label={label}>{items.map((x) => <Go key={x.href} className={x.on ? "btn btn-sm" : "btn btn-sm btn-line"} href={x.href} aria-current={x.on ? "page" : undefined}>{x.label}{x.count !== undefined && <span className="num">({x.count})</span>}</Go>)}</nav>
);
/** A search that is an ordinary address, so it can be shared, reloaded and gone back to. */
export const Find = ({ action, value, label, t, hint, id = "q" }: { action: string; value: string; label: string; t: { search: string }; hint?: string; id?: string }) => (
  <Form action={action} prefetch={false} className="form" role="search">
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="cluster joined"><input id={id} name="q" type="search" className="input grow" defaultValue={value} maxLength={80} autoComplete="off" aria-describedby={hint ? `${id}-hint` : undefined} /><button type="submit" className="btn"><Icon name="search" />{t.search}</button></div>
      {hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}
    </div>
  </Form>
);
