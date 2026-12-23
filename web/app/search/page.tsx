import type { Metadata } from "next";
import { looksSignedIn, words } from "@/server/page";
import { Finder } from "@/ui/finder";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.search.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ t }, signedIn, { q }] = await Promise.all([words(), looksSignedIn(), searchParams]);
  return <Finder t={t.search} signedIn={signedIn} start={typeof q === "string" ? q.slice(0, 80) : ""} retry={t.states.retry} browse={t.account.browse} lectures={t.units.lectures} />;
}
