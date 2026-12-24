import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { count, fill } from "@/text/fill";
import { Head } from "@/ui/admin/bits";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { Cover, Empty, Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).courses.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const [courses, open, { lang }, { done }] = await Promise.all([get("adminCourses"), get("adding"), words(), searchParams]);
  const all = adminText(lang);
  const t = all.courses;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} beside={open.courses && <Go href="/admin/add-course" className="btn btn-sm"><Icon name="plus" />{t.add}</Go>} />
      {done === "deleted" && <Notice kind="ok">{t.gone}</Notice>}
      {courses.length === 0 ? <Empty icon="book" title={t.none}>{open.courses && <Go href="/admin/add-course" className="btn">{t.first}</Go>}</Empty> : (
        <ul className="grid">{courses.map((x, i) => (
          <li className="plate" style={{ alignContent: "start" }} key={x.id}>
            <Cover name={x.cover} sizes="(min-width: 64rem) 22rem, (min-width: 40rem) 45vw, 100vw" first={i < 2}><span className="price">{fill(all.currency, { n: x.price })}</span></Cover>
            <div className="plate-body"><h2 className="plate-title"><Name>{x.title}</Name></h2><p className="chip small muted"><Icon name="users" size="sm" />{count(x.students, all.students)} · {count(x.lectures, all.lectures)}</p><Go href={`/manage/${x.id}`} className="btn btn-quiet btn-sm btn-block"><Icon name="sliders" />{t.manage}</Go></div>
          </li>
        ))}</ul>
      )}
    </main>
  );
}
