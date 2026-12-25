import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Badge, Head } from "@/ui/admin/bits";
import { NewsMenu } from "@/ui/admin/news-menu";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Empty } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).news.title });
export default async function Page() {
  const [{ items, days, max }, { lang }] = await Promise.all([get("newsPage"), words()]);
  const all = adminText(lang);
  const n = all.news;
  const add = <Go className="btn btn-sm" href="/admin/news/new"><Icon name="plus" />{n.add}</Go>;
  return (
    <main id="main" className="wrap">
      <Head title={n.title} up={[{ href: "/dashboard", label: all.back }]} beside={items.length > 0 ? add : undefined}><p className="lede">{fill(n.about, { days })} {fill(n.several, { n: max })}</p></Head>
      {!items.length ? <Empty panel icon="send" title={n.none} body={n.noneBody}>{add}</Empty> : (
        <ul className="list-rows settings" id="news-list">
          {items.map((x) => {
            const title = (lang === "en" && x.titleEn) || x.title;
            return (
              <li key={x.key} className="with-menu">
                <Go className="row-link" href={`/admin/news/${x.key}`}>
                  <Icon name="send" />
                  <span className="grow"><strong><Name>{title}</Name></strong><span className="small muted">{x.at && fill(n.since, { at: when(x.at, lang) })}</span></span>
                  <span className="cluster row-badges">{x.live ? <>{(["students", "admins"] as const).filter((g) => x.to[g].on).map((g) => <Badge key={g} kind="brand">{n[g]}</Badge>)}<Badge kind="ok">{n.on}</Badge></> : <Badge>{n.off}</Badge>}</span>
                </Go>
                <NewsMenu id={x.key} title={title} live={x.live} t={{ options: n.options, stop: n.stop, stopSure: n.stopSure, delete: n.delete, deleteSure: n.deleteSure, deleteBody: n.deleteBody }} />
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
