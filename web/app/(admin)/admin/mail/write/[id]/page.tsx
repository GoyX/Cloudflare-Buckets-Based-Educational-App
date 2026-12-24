import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { get, words } from "@/server/page";
import { text } from "@/text";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Act } from "@/ui/admin/act";
import { Badge, Head, Meter, Panel } from "@/ui/admin/bits";
import { MailEditor } from "@/ui/admin/mail-editor";
import { MailLook } from "@/ui/admin/mail-look";
import { when } from "@/ui/admin/when";
import { Go } from "@/ui/go";
import { Name } from "@/ui/name";
import { Notice } from "@/ui/parts";
import { copyCampaign, deleteCampaign, steerCampaign } from "../../../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).campaign.title });
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { lang }] = await Promise.all([params, words()]);
  const now = await get("campaign", id === "new" ? "" : id);
  if (!now) notFound();
  const all = adminText(lang);
  const t = all.campaign;
  const up = [{ href: "/admin/mail/write", label: t.title }];
  const foot = { ar: { reason: text("ar").mail.bulkReason, leave: text("ar").mail.bulkLeave }, en: { reason: text("en").mail.bulkReason, leave: text("en").mail.bulkLeave } };
  if (now.status === "draft") return (
    <main id="main" className="wrap">
      <Head title={now.design.subject ? <Name>{now.design.subject}</Name> : t.new} up={up} beside={now.id ? <Act action={deleteCampaign} sure={t.removeSure} hidden={{ id: now.id }} className="btn btn-sm btn-danger" icon="trash">{t.remove}</Act> : undefined} />
      {now.refused && <div style={{ marginBottom: "1.25rem" }}><Notice kind="error">{t.refused}</Notice></div>}
      <MailEditor key={now.id} id={now.id} design={now.design} audience={now.audience} courses={now.courses} maxMb={now.maxMb} t={t} foot={foot} />
    </main>
  );
  const p = now.progress!;
  const steer = (action: string, label: string, className: string, sure?: string) => <Act action={steerCampaign} hidden={{ id: now.id, action }} className={className} sure={sure}>{label}</Act>;
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{now.design.subject}</Name>} up={up} />
      <div className="admin-cols">
        <Panel id="progress" title={fill(t.total, { n: now.total })} beside={<Badge kind={now.status === "done" ? "ok" : now.status === "paused" ? "warn" : now.status === "stopped" ? undefined : "brand"}>{t.status[now.status]}</Badge>}>
          {now.status === "paused" && now.why === "bounces" && <Notice kind="error">{t.whyBounces}</Notice>}
          {now.status === "paused" && now.why === "provider" && <Notice kind="error"><span>{t.whyProvider} <bdi dir="ltr" className="anywhere">{now.detail}</bdi></span></Notice>}
          {now.status === "sending" && now.full && <Notice>{t.full}</Notice>}
          <Meter percent={now.total ? Math.round(((now.total - p.left) / now.total) * 100) : 0} />
          <p>{fill(t.line, { delivered: p.delivered, under: p.under, missed: p.missed, left: p.left })}</p>
          {p.skipped > 0 && <p className="small muted">{fill(t.skipped, { n: p.skipped })}</p>}
          <p className="small faint"><Name>{fill(t.by, { who: now.by, at: when(now.startedAt, lang) })}</Name></p>
          <div className="cluster">
            {(now.status === "sending" || now.status === "preparing") && steer("pause", t.pause, "btn btn-sm")}
            {now.status === "paused" && steer("resume", t.resume, "btn btn-sm")}
            {["sending", "preparing", "paused"].includes(now.status) && steer("stop", t.stop, "btn btn-sm btn-danger", t.stopSure)}
            <Act action={copyCampaign} hidden={{ id: now.id }} className="btn btn-sm btn-quiet" icon="copy">{t.copy}</Act>
            <Go href={`/admin/mail?show=all&campaign=${now.id}`} className="btn btn-sm btn-line">{t.details}</Go>
          </div>
        </Panel>
        <Panel id="look" title={t.preview}><MailLook design={now.design} foot={foot} name={t.previewName} title={t.preview} /></Panel>
      </div>
    </main>
  );
}
