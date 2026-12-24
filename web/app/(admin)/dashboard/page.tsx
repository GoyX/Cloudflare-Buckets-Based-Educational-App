import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Find, Head, Mail, Panel } from "@/ui/admin/bits";
import { Go } from "@/ui/go";
import { Icon, type IconName } from "@/ui/icon";
import { Notice } from "@/ui/parts";
import { setStatus } from "../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).desk.title });
const KINDS = [["info", "info"], ["warning", "alert"], ["maintenance", "wrench"]] as const;
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; done?: string; status?: string }> }) {
  const [{ lang }, asked] = await Promise.all([words(), searchParams]);
  const q = typeof asked.q === "string" ? asked.q : "";
  const [desk, found] = await Promise.all([get("desk"), q ? get("findStudents", q) : null]);
  const t = adminText(lang);
  const d = t.desk;
  const { status } = desk;
  const Tile = ({ href, icon, label, count }: { href: string; icon: IconName; label: string; count?: number }) => <Go href={href} className="tile"><span className="tile-icon"><Icon name={icon} size="lg" /></span><span className="grow">{label}</span>{!!count && <span className="badge badge-warn num">{fill(d.fresh, { n: count })}</span>}</Go>;
  return (
    <main id="main" className="wrap">
      <Head title={d.title} />
      <div className="stack" style={{ gap: "1.5rem" }}>
        {asked.done === "erased" && <Notice kind="ok">{d.erased}</Notice>}
        <nav className="tiles" aria-label={d.quick}>
          <Tile href="/admin/payments" icon="check-circle" label={d.payments} count={desk.payments} />
          <Tile href="/admin/support" icon="help" label={d.support} count={desk.tickets} />
          <Tile href="/admin/chat" icon="chat" label={d.chat} count={desk.chats} />
          <Tile href="/admin/analytics" icon="chart" label={d.analytics} />
          <Tile href="/admin/add-course" icon="plus" label={d.addCourse} />
          <Tile href="/admin/courses" icon="list" label={d.courses} />
          <Tile href="/admin/words" icon="search" label={d.words} />
          <Tile href="/admin/two-step" icon="key" label={d.twoStep} />
          {desk.superAdmin && <><Tile href="/admin/admins" icon="users" label={d.team} /><Tile href="/admin/slides" icon="play-circle" label={d.slides} /><Tile href="/admin/news" icon="send" label={d.news} /><Tile href="/admin/mail" icon="mail" label={d.mail} /><Tile href="/admin/mail/write" icon="mail-open" label={d.campaigns} /><Tile href="/admin/settings" icon="sliders" label={d.settings} /><Tile href="/admin/security" icon="shield" label={d.security} /><Tile href="/admin/diagnostics" icon="globe" label={d.health} /></>}
        </nav>
        <div className="admin-cols">
          <Panel id="find" title={d.find}>
            <Find action="/dashboard" value={q} label={d.findLabel} hint={d.findHint} t={t} id="findUser" />
            {found?.length === 0 && <Notice>{d.findNone}</Notice>}
            {!!found?.length && (
              <ul className="rows">{found.map((u) => (
                <li key={u.email}><div className="grow" style={{ minWidth: 0 }}><p style={{ fontWeight: 600 }}><Name>{u.name}</Name>{u.admin && <> <Badge kind="brand">{t.roles.admin}</Badge></>}{u.stopped && <> <Badge kind="warn">{t.student.stopped}</Badge></>}</p><Mail>{u.email}</Mail><p className="small faint">{t.number} <span className="num">{u.number}</span></p></div>
                  {u.number !== null && <Go href={`/admin/manage/${u.number}`} className="btn btn-quiet btn-sm">{d.manage}<Icon name="arrow" flip /></Go>}</li>
              ))}</ul>
            )}
          </Panel>
          <Panel id="app-status" title={d.status} beside={status.active ? <Badge kind="ok">{d.statusOn}</Badge> : <Badge>{d.statusOff}</Badge>}>
            <p className="muted small">{d.statusAbout}</p>
            {asked.status === "published" && <Notice kind="ok">{d.published}</Notice>}
            {asked.status === "cleared" && <Notice kind="ok">{d.cleared}</Notice>}
            <Ask action={setStatus}>
              <fieldset className="field plain"><legend className="label">{d.statusKind}</legend><div className="seg">{KINDS.map(([level, icon]) => <label key={level}><input type="radio" name="level" value={level} defaultChecked={(status.level || "info") === level} /><Icon name={icon} size="sm" />{d[level]}</label>)}</div></fieldset>
              <div className="field"><label htmlFor="statusMessage">{d.statusText}</label><textarea name="message" id="statusMessage" className="textarea" rows={3} maxLength={400} defaultValue={status.message} placeholder={d.statusExample} aria-describedby="status-hint" required /><span className="hint" id="status-hint">{d.statusHint}</span></div>
              <label className="check"><input type="checkbox" className="switch" name="notify" defaultChecked aria-describedby="status-notify" />{d.statusNotify}</label>
              <p className="muted small" id="status-notify">{d.statusNotifyHint}</p>
              <div className="cluster"><Press icon="check" name="action" value="publish">{status.active ? d.update : d.publish}</Press>{status.active && <Press className="btn btn-line" name="action" value="clear" skipChecks>{d.clear}</Press>}</div>
            </Ask>
          </Panel>
        </div>
      </div>
    </main>
  );
}
