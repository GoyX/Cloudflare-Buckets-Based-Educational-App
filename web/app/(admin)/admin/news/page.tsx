import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { NewsForm } from "@/ui/admin/news-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).news.title });
export default async function Page() {
  const [now, { lang, t }] = await Promise.all([get("newsPage"), words()]);
  const all = adminText(lang);
  const n = all.news;
  return (
    <main id="main" className="wrap">
      <Head title={n.title} up={[{ href: "/dashboard", label: all.back }]} />
      <Panel id="news" title={n.window} wide={false} beside={now.live ? <Badge kind="ok">{n.on}</Badge> : <Badge>{n.off}</Badge>}>
        <p className="muted small">{fill(n.about, { days: now.days })}</p>
        <NewsForm now={now} t={n} words={t.news} lang={lang} />
      </Panel>
    </main>
  );
}
