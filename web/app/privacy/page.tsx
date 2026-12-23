import type { Metadata } from "next";
import { words } from "@/server/page";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.privacy.title, alternates: { canonical: "/privacy" }, robots: { index: true, follow: true } });
export default async function Page() {
  const p = (await words()).t.privacy;
  return (
    <main id="main" className="wrap-narrow">
      <header className="page-head"><h1>{p.title}</h1><p className="lede">{p.lede}</p></header>
      <div className="stack" style={{ gap: "1.75rem" }}>
        {p.parts.map((part) => <section key={part.title}><h2 className="section-title">{part.title}</h2><div className="help-body panel"><ul>{part.lines.map((line) => <li key={line}>{line}</li>)}</ul></div></section>)}
        <Go href="/support#report" className="btn btn-quiet" style={{ justifySelf: "start" }}>{p.ask}</Go>
      </div>
    </main>
  );
}
