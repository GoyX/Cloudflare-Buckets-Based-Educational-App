import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Act, Ask, Press } from "@/ui/admin/act";
import { Badge, Head, Panel } from "@/ui/admin/bits";
import { device, when } from "@/ui/admin/when";
import { ResetLink } from "@/ui/admin/reset-link";
import { CopyId } from "@/ui/copy";
import { Go } from "@/ui/go";
import { Input } from "@/ui/form";
import { Icon } from "@/ui/icon";
import { Cover } from "@/ui/parts";
import { endSession, eraseStudent, makeResetLink, reviveStudent, setCourse, setExempt, stopStudent, verifyStudent } from "../../../actions";

type Props = { params: Promise<{ number: string }> };
export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).desk.manage });
export default async function Page({ params }: Props) {
  const [{ lang }, { number }] = await Promise.all([words(), params]);
  const user = await get("student", number);
  if (!user) notFound();
  const all = adminText(lang);
  const t = all.student;
  const hidden = { number: String(user.number) };
  const password = <Input field={{ name: "password", label: all.yourPassword, type: "password", auto: "current-password", max: 128 }} words={all} />;
  const courses = [...user.courses].sort((a, b) => Number(b.asked) - Number(a.asked) || Number(b.active) - Number(a.active));
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{user.name}</Name>} up={[{ href: "/dashboard", label: all.back }]} />
      <div className="admin-cols">
        <div className="stack">
          <section className="panel stack" aria-label={t.facts}>
            <div className="facts-list">
              <div><Icon name="id" /><div className="grow idrow"><CopyId id={user.number} t={all} /></div></div>
              <div><Icon name="mail" /><span className="grow v"><bdi dir="ltr" className="anywhere">{user.email}</bdi></span></div>
            </div>
            <div className="cluster" style={{ gap: ".5rem" }}>{user.stoppedAt && <Badge kind="warn">{t.stopped}</Badge>}<Badge kind={user.verified ? "ok" : "warn"}>{user.verified ? t.verified : t.unverified}</Badge><Badge kind={user.role === "student" ? undefined : "brand"}>{all.roles[user.role]}</Badge></div>
            {user.mayManage && !user.verified && <><p className="muted small">{t.verifyAbout}</p><Act action={verifyStudent} hidden={hidden} className="btn btn-quiet btn-sm btn-block" icon="check">{t.verify}</Act></>}
          </section>
          <Go className="btn btn-quiet btn-block" href={`/admin/analytics/users/${user.number}`}><Icon name="chart" />{t.record}</Go>
          <Panel id="sessions" title={t.sessions} beside={<Badge kind={user.role !== "student" || user.exempt ? "ok" : undefined}>{user.role !== "student" ? t.noLimit : user.exempt ? t.exempt : t.limited}</Badge>}>
            {!user.mayManage && <p className="muted small">{t.readOnly}</p>}
            {user.mayManage && user.role === "student" && <Act action={setExempt} hidden={{ ...hidden, exempt: user.exempt ? "no" : "yes" }} className={`btn btn-sm btn-block ${user.exempt ? "btn-danger" : "btn-quiet"}`}>{user.exempt ? t.oneAgain : t.allowMore}</Act>}
            {user.sessions.length === 0 ? <p className="muted small">{t.noSessions}</p> : (
              <ul className="rows">{user.sessions.map((s) => {
                const what = device(s.userAgent, all.record);
                return <li key={s.id}><div className="grow" style={{ minWidth: 0 }}><p className="small">{what}{s.mine && <> <Badge kind="brand">{t.thisOne}</Badge></>}</p><p className="small faint">IP <Name className="mono">{s.ip || t.unknown}</Name> · {fill(t.device, { id: s.device || t.unknown })}<br />{fill(t.last, { at: when(s.at, lang) })}</p></div>{user.mayManage && <Act action={endSession} hidden={{ ...hidden, session: s.id }} className="btn btn-danger btn-sm" label={fill(t.endLabel, { device: what })}>{t.end}</Act>}</li>;
              })}</ul>
            )}
          </Panel>
          {user.mayEnd && user.verified && !user.stoppedAt && <Panel id="reset" title={t.link}><p className="muted small">{t.linkAbout}</p><ResetLink action={makeResetLink} number={hidden.number} t={t} all={all} /></Panel>}
          {user.mayEnd && (
            <Panel id="account" title={t.account}>
              {!user.stoppedAt ? <><p className="muted small">{t.stopAbout}</p><Ask action={stopStudent} hidden={hidden}>{password}<Press className="btn btn-danger btn-sm">{t.stop}</Press></Ask></> : (
                <><Act action={reviveStudent} hidden={hidden} className="btn btn-quiet btn-sm btn-block">{t.revive}</Act><hr className="divider" /><p className="muted small">{t.eraseAbout}</p><Ask action={eraseStudent} hidden={hidden} sure={fill(t.eraseSure, { name: user.name })} yes={t.erase}>{password}<Press className="btn btn-danger btn-sm">{t.erase}</Press></Ask></>
              )}
            </Panel>
          )}
        </div>
        <section className="stack" style={{ gap: ".875rem" }} aria-labelledby="uc-title">
          <h2 className="section-title" id="uc-title">{t.courses}</h2>
          <ul className="stack" style={{ gap: ".75rem" }}>{courses.map((x) => (
            <li className="mine" key={x.id}><Cover name={x.cover} sizes="84px" /><div className="grow"><p style={{ fontWeight: 600, lineHeight: 1.5 }}><Name>{x.title}</Name></p>{x.active && <Badge kind="ok">{t.active}</Badge>}{!x.active && x.asked && <Badge kind="warn">{t.asked}</Badge>}</div>
              {user.mayManage && (x.active ? <Act action={setCourse} sure={fill(t.removeSure, { title: x.title, name: user.name })} hidden={{ ...hidden, courseId: x.id, action: "remove" }} className="btn btn-danger btn-sm" icon="minus" label={fill(t.removeLabel, { title: x.title })}>{t.remove}</Act> : <Act action={setCourse} hidden={{ ...hidden, courseId: x.id, action: "add" }} className="btn btn-quiet btn-sm" icon="plus" label={fill(t.activateLabel, { title: x.title })}>{t.activate}</Act>)}</li>
          ))}</ul>
        </section>
      </div>
    </main>
  );
}
