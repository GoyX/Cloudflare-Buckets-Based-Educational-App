import type { Metadata } from "next";
import { words } from "@/server/page";
import { OpenFinder } from "@/ui/finder";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.search.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ t }, { q }] = await Promise.all([words(), searchParams]);
  return (
    <main id="main" className="wrap-narrow">
      <header className="page-head"><h1>{t.search.title}</h1><p className="lede">{t.search.label}</p></header>
      <div className="cluster"><OpenFinder words={typeof q === "string" ? q.slice(0, 80) : ""} label={t.search.title} /><Go className="btn btn-line" href="/courses">{t.account.browse}</Go></div>
    </main>
  );
}
