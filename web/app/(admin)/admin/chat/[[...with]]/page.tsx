import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Head } from "@/ui/admin/bits";
import { Chat } from "@/ui/admin/chat";
import { Go } from "@/ui/go";
import { Empty } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).chat.title });
export default async function Page({ params }: { params: Promise<{ with?: string[] }> }) {
  const [{ with: who }, { lang }] = await Promise.all([params, words()]);
  if (who && who.length > 1) notFound();
  const page = await get("chatPage", who?.[0]);
  if (!page) notFound();
  const all = adminText(lang);
  const t = all.chat;
  return (
    <main id="main" className="wrap chat-page">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      {page.open
        ? <Chat key={who?.[0] ?? ""} superAdmin={page.superAdmin} people={page.people} thread={page.thread} max={page.max} t={t} lang={lang} />
        : <Empty icon="chat" title={t.title} body={t.off}>{page.superAdmin && <Go className="btn btn-quiet" href="/admin/settings#features">{t.offLink}</Go>}</Empty>}
    </main>
  );
}
