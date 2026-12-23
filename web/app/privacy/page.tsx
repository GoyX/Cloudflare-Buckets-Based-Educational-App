import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { Go } from "@/ui/go";
import { Empty } from "@/ui/parts";
import { RichSections } from "@/ui/rich";

export const generateMetadata = async (): Promise<Metadata> => { const [{ t }, { text }] = await Promise.all([words(), get("privacyPage")]); return { title: t.privacy.title, alternates: { canonical: "/privacy" }, robots: { index: !!text, follow: true } }; };
export default async function Page() {
  const [{ t }, { text }] = await Promise.all([words(), get("privacyPage")]);
  const p = t.privacy;
  return (
    <main id="main" className="wrap-narrow">
      <header className="page-head"><h1>{p.title}</h1></header>
      <div className="stack" style={{ gap: "1.75rem" }}>
        {text ? <RichSections text={text} /> : <Empty panel icon="lock" title={p.emptyTitle} body={p.emptyBody} />}
        <Go href="/support#report" className="btn btn-quiet" style={{ justifySelf: "start" }}>{p.ask}</Go>
      </div>
    </main>
  );
}
