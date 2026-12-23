import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Ask, Fold, Press } from "@/ui/admin/act";
import { Badge, Head, Mail, Panel } from "@/ui/admin/bits";
import { Input } from "@/ui/form";
import { Go } from "@/ui/go";
import { addAdmin, removeAdmin } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).team.title });
export default async function Page() {
  const [{ supers, admins }, { lang }] = await Promise.all([get("team"), words()]);
  const all = adminText(lang);
  const t = all.team;
  const step = (on: boolean) => <Badge kind={on ? "ok" : undefined}>{on ? t.twoStep : t.noTwoStep}</Badge>;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      <div className="admin-cols">
        <div className="stack">
          <Panel id="add" title={t.add}><Ask action={addAdmin} clear><Input field={{ name: "userId", label: t.number, hint: t.numberHint, numeric: true, max: 9, placeholder: "123456", auto: "off" }} words={all} /><Press className="btn btn-block">{t.addNow}</Press></Ask></Panel>
          <Panel id="supers" title={t.supers}><ul className="rows">{supers.map((s) => <li key={s.email}><div className="grow" style={{ minWidth: 0 }}><p style={{ fontWeight: 600 }}><Name>{s.name}</Name></p><Mail>{s.email}</Mail></div>{step(s.twoStep)}</li>)}</ul><p className="muted small">{t.supersAbout}</p></Panel>
        </div>
        <Panel id="admins" title={t.title}>
          {admins.length === 0 ? <p className="muted">{t.none}</p> : (
            <ul className="rows">{admins.map((a) => (
              <li key={a.number} style={{ flexWrap: "wrap" }}><div className="grow" style={{ minWidth: 0 }}><p style={{ fontWeight: 600 }}><Go className="link" href={`/admin/manage/${a.number}`}><Name>{a.name}</Name></Go></p><Mail>{a.email}</Mail><p className="small faint">{all.number} <span className="num">{a.number}</span> · {a.twoStep ? t.twoStep : t.noTwoStep}</p></div>
                <Fold label={t.remove} className="btn btn-danger btn-sm"><Ask action={removeAdmin} hidden={{ number: String(a.number) }}><div className="field"><label htmlFor={`p${a.number}`}>{all.yourPassword}</label><input type="password" name="password" id={`p${a.number}`} className="input" required maxLength={128} autoComplete="current-password" /></div><Press className="btn btn-danger btn-sm">{t.removeNow}</Press></Ask></Fold></li>
            ))}</ul>
          )}
        </Panel>
      </div>
    </main>
  );
}
