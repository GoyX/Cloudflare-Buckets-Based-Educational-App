import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { NewsForm } from "@/ui/admin/news-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).news.title });
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const [now, { lang, t }] = await Promise.all([get("newsOne", key), words()]);
  if (!now) notFound();
  const all = adminText(lang);
  const n = all.news;
  return (
    <main id="main" className="wrap">
      <Head title={now.key ? n.window : n.add} up={[{ href: "/dashboard", label: all.back }, { href: "/admin/news", label: n.title }]} />
      <Panel id="news" title={now.titleAr || n.window} wide={false} beside={now.live ? <Badge kind="ok">{n.on}</Badge> : <Badge>{n.off}</Badge>}>
        <p className="muted small">{fill(n.about, { days: now.days })}</p>
        <NewsForm key={now.id} now={now} t={n} words={t.news} lang={lang} />
      </Panel>
    </main>
  );
}
