import type { Metadata } from "next";
import { report } from "@/app/actions";
import { words } from "@/server/page";
import { load } from "./load";
import { fill } from "@/text/fill";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Notice } from "@/ui/parts";
import { SupportForm } from "@/ui/support-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.support.title, alternates: { canonical: "/support" }, robots: { index: true, follow: true } });
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ me, telegram, open }, { t }, asked] = await Promise.all([load(), words(), searchParams]);
  const one = (key: string) => (typeof asked[key] === "string" ? (asked[key] as string) : "");
  const s = t.support;
  const sent = /^[A-F0-9]{6}$/.test(one("sent")) ? one("sent") : null;
  const { help, steps, ...words2 } = s;
  return (
    <main id="main" className="wrap-narrow">
      <header className="page-head"><h1>{s.title}</h1><p className="lede">{s.lede}</p></header>
      <nav className="cluster" aria-label={s.sections} style={{ marginBottom: "1.5rem" }}><a className="btn btn-quiet btn-sm" href="#video-help">{s.videoLink}</a><a className="btn btn-quiet btn-sm" href="#subscribe">{s.subscribeLink}</a><a className="btn btn-quiet btn-sm" href="#report">{s.reportLink}</a></nav>
      <div className="stack" style={{ gap: "2.5rem" }}>
        <section className="stack" id="video-help" aria-labelledby="video-help-title" style={{ gap: ".875rem" }}>
          <div><h2 className="section-title" id="video-help-title">{s.videoTitle}</h2><p className="muted">{s.videoLede}</p></div>
          <div className="chapters">{help.map((x, i) => <details className="chapter" key={i} open={i === 0}><summary><span>{x.title}<span className="chapter-sub">{x.hint}</span></span><Icon name="chevron-down" /></summary><div className="help-body"><ul>{x.steps.map((line) => <li key={line}>{line}</li>)}</ul></div></details>)}</div>
          <p className="muted small">{s.stillBroken} <Go className="link" href="/support?page=watch&issue=video-not-playing#report">{s.stillBrokenLink}</Go></p>
        </section>
        <section className="stack" id="subscribe" aria-labelledby="subscribe-title" style={{ gap: ".875rem" }}>
          <h2 className="section-title" id="subscribe-title">{s.subscribeTitle}</h2>
          <div className="panel stack"><ol className="steps">{steps.map((x) => <li key={x.title}><div><strong>{x.title}</strong><span className="muted">{x.body}</span></div></li>)}</ol><a href={telegram} target="_blank" rel="noopener noreferrer" className="btn btn-telegram btn-block"><Icon name="send" />{s.telegram}</a></div>
        </section>
        <section className="stack" id="report" aria-labelledby="report-title" style={{ gap: ".875rem" }}>
          <div><h2 className="section-title" id="report-title">{s.reportTitle}</h2>{open && <p className="muted">{s.reportLede}</p>}</div>
          {sent && <Notice kind="ok">{fill(s.sent, { ref: sent })}</Notice>}
          {!open ? <Notice>{s.closed}</Notice> : me ? <p className="small muted">{fill(s.sentAs, { name: me.name, id: me.userId ?? "" })}</p> : <Notice><span>{s.guest} <Go className="link" href="/login">{t.auth.login}</Go></span></Notice>}
          {open && <SupportForm t={words2} guest={!me} action={report} start={{ page: one("page"), issue: one("issue"), from: one("from") }} />}
        </section>
      </div>
    </main>
  );
}
