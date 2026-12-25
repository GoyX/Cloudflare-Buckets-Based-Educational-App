import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Drawer, Find, Head, Mail, Panel } from "@/ui/admin/bits";
import { OpenAt } from "@/ui/admin/open-at";
import { Go } from "@/ui/go";
import { Icon, type IconName } from "@/ui/icon";
import { Notice } from "@/ui/parts";
import { setStatus } from "../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).desk.title });
type Link = [href: string, icon: IconName, label: string];
const KINDS = [["info", "info"], ["warning", "alert"], ["maintenance", "wrench"]] as const;
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; done?: string }> }) {
  const [{ lang }, asked] = await Promise.all([words(), searchParams]);
  const q = typeof asked.q === "string" ? asked.q : "";
  const [desk, found] = await Promise.all([get("desk"), q ? get("findStudents", q) : null]);
  const t = adminText(lang);
  const d = t.desk;
  const { status } = desk;
  const Tile = ({ href, icon, label, count }: { href: string; icon: IconName; label: string; count?: number }) => <Go href={href} className="tile"><span className="tile-icon"><Icon name={icon} size="lg" /></span><span className="grow">{label}</span>{!!count && <span className="badge badge-warn num">{fill(d.fresh, { n: count })}</span>}</Go>;
  const Links = ({ id, icon, items, open }: { id: keyof typeof d.groups; icon: IconName; items: Link[]; open?: boolean }) => (
    <Drawer id={`desk-${id}`} icon={icon} title={d.groups[id]} hint={d.hints[id]} open={open}>
      <ul className="drawer-links">{items.map(([href, sign, label]) => <li key={href}><Go className="row-link" href={href}><Icon name={sign} /><span className="grow">{label}</span><Icon name="arrow" flip /></Go></li>)}</ul>
    </Drawer>
  );
  return (
    <main id="main" className="wrap">
      <Head title={d.title} />
      <div className="stack" style={{ gap: "1.5rem" }}>
        {asked.done === "erased" && <Notice kind="ok">{d.erased}</Notice>}
        <nav className="tiles" aria-label={d.now}>
          <Tile href="/admin/payments" icon="check-circle" label={d.payments} count={desk.payments} />
          <Tile href="/admin/support" icon="help" label={d.support} count={desk.tickets} />
          <Tile href="/admin/chat" icon="chat" label={d.chat} count={desk.chats} />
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
          <Drawer id="app-status" icon="info" title={d.status} hint={status.active ? status.message : d.statusAbout} beside={status.active ? <Badge kind="ok">{d.statusOn}</Badge> : <Badge>{d.statusOff}</Badge>}>

            <Ask action={setStatus}>
              <fieldset className="field plain"><legend className="label">{d.statusKind}</legend><div className="seg">{KINDS.map(([level, icon]) => <label key={level}><input type="radio" name="level" value={level} defaultChecked={(status.level || "info") === level} /><Icon name={icon} size="sm" />{d[level]}</label>)}</div></fieldset>
              <div className="field"><label htmlFor="statusMessage">{d.statusText}</label><textarea name="message" id="statusMessage" className="textarea" rows={3} maxLength={400} defaultValue={status.message} placeholder={d.statusExample} aria-describedby="status-hint" required /><span className="hint" id="status-hint">{d.statusHint}</span></div>
              <label className="check"><input type="checkbox" className="switch" name="notify" defaultChecked aria-describedby="status-notify" />{d.statusNotify}</label>
              <p className="muted small" id="status-notify">{d.statusNotifyHint}</p>
              <div className="cluster"><Press icon="check" name="action" value="publish">{status.active ? d.update : d.publish}</Press>{status.active && <Press className="btn btn-line" name="action" value="clear" skipChecks>{d.clear}</Press>}</div>
            </Ask>
          </Drawer>
        </div>
        <nav className="drawers drawers-two" aria-label={d.quick}>
          <Links id="teach" icon="book" open items={[["/admin/courses", "list", d.courses], ["/admin/add-course", "plus", d.addCourse], ["/admin/analytics", "chart", d.analytics], ["/admin/words", "search", d.words]]} />
          {desk.superAdmin && <Links id="tell" icon="send" open items={[["/admin/news", "send", d.news], ["/admin/slides", "play-circle", d.slides], ["/admin/greetings", "home", d.greetings], ["/admin/mail/write", "mail-open", d.campaigns], ["/admin/mail", "mail", d.mail]]} />}
          <Links id="people" icon="users" items={[...(desk.superAdmin ? [["/admin/admins", "users", d.team], ["/admin/security", "shield", d.security]] as Link[] : []), ["/admin/two-step", "key", d.twoStep]]} />
          {desk.superAdmin && <Links id="app" icon="sliders" items={[["/admin/settings", "sliders", d.settings], ["/admin/diagnostics", "globe", d.health]]} />}
        </nav>
        <OpenAt />
      </div>
    </main>
  );
}
