import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { count, fill } from "@/text/fill";
import { Act, Ask, Fold, Press } from "@/ui/admin/act";
import { Head, Panel } from "@/ui/admin/bits";
import { Go } from "@/ui/go";
import { addMedicalWords, deleteMiss, deleteWords, saveWords } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).words.title });
export default async function Page({ searchParams }: { searchParams: Promise<{ with?: string }> }) {
  const [{ groups, misses }, { lang }, asked] = await Promise.all([get("searchWords"), words(), searchParams]);
  const all = adminText(lang);
  const t = all.words;
  const start = typeof asked.with === "string" ? asked.with.slice(0, 80) : "";
  const comma = lang === "ar" ? "، " : ", ";
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]}><p className="lede">{t.about}</p></Head>
      <div className="admin-cols">
        <div className="stack">
          <Panel id="new" title={t.add}><Ask action={saveWords} clear key={start}><div className="field"><label htmlFor="words">{t.label}</label><textarea id="words" name="words" className="textarea" rows={3} required maxLength={2000} defaultValue={start && start + comma} aria-describedby="words-hint" /><span className="hint" id="words-hint">{t.hint}</span></div><Press icon="plus">{all.save}</Press></Ask></Panel>
          <Panel id="medical" title={t.medical}><p className="muted small">{t.medicalAbout}</p><Ask action={addMedicalWords}><Press className="btn btn-quiet" icon="plus">{t.medicalAdd}</Press></Ask></Panel>
          <Panel id="misses" title={t.misses}><p className="muted small">{t.missesAbout}</p>{misses.length === 0 ? <p className="muted small">{t.noMisses}</p> : <ul className="rows">{misses.map((m) => <li key={m.id}><div className="grow" style={{ minWidth: 0 }}><p><Name className="anywhere">{m.words}</Name></p><p className="small faint">{count(m.count, t.times)}</p></div><Go className="btn btn-sm btn-quiet" href={`/admin/words?with=${encodeURIComponent(m.words)}#new`}>{t.use}</Go><Act action={deleteMiss} hidden={{ id: m.id }} className="btn btn-sm btn-line btn-icon" icon="x" label={fill(t.dismiss, { words: m.words })} /></li>)}</ul>}</Panel>
        </div>
        <Panel id="groups" title={t.groups} beside={<span className="badge num">{groups.length}</span>}>
          {groups.length === 0 ? <p className="muted">{t.none}</p> : (
            <ul className="rows">{groups.map((g) => { const line = g.words.join(comma); return (
              <li key={g.id} style={{ flexWrap: "wrap" }}><p className="grow anywhere" dir="auto" style={{ minWidth: 0 }}>{line}</p>
                <Act action={deleteWords} sure={t.deleteSure} yes={adminText(lang).remove} hidden={{ id: g.id }} className="btn btn-sm btn-danger btn-icon" icon="trash" label={fill(t.deleteLabel, { words: line })} />
                <Fold label={all.edit}><Ask action={saveWords} hidden={{ id: g.id }} key={line}><div className="field"><label htmlFor={`w${g.id}`}>{t.label}</label><textarea id={`w${g.id}`} name="words" className="textarea" rows={3} required maxLength={2000} defaultValue={line} /></div><Press className="btn btn-sm">{all.save}</Press></Ask></Fold></li>
            ); })}</ul>
          )}
        </Panel>
      </div>
    </main>
  );
}
