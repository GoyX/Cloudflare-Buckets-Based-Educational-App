import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Ask, Press } from "@/ui/admin/act";
import { Head, Panel } from "@/ui/admin/bits";
import { MarkForm } from "@/ui/admin/mark-form";
import { VideoForm } from "@/ui/admin/video-form";
import { changeMark, changePrivacy, changeSettings, changeVideo } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).settings.title });
const RANGES = { maxUploadMb: [1, 500], loginMaxFailures: [3, 50], loginLockMinutes: [1, 1440] } as const;
export default async function Page() {
  const [{ values, fileTypes, privacy, mark, video }, { lang }] = await Promise.all([get("settingsPage"), words()]);
  const all = adminText(lang);
  const t = all.settings;
  const Whole = ({ name, label }: { name: keyof typeof RANGES; label: string }) => <div className="field"><label htmlFor={name}>{label}</label><input type="number" name={name} id={name} className="input" required step={1} min={RANGES[name][0]} max={RANGES[name][1]} defaultValue={values[name]} inputMode="numeric" /></div>;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      <div style={{ maxWidth: "34rem" }}>
        <Ask action={changeSettings}>
          <Panel id="access" title={t.access}>
            <label className="check"><input type="checkbox" name="signupsOpen" className="switch" defaultChecked={values.signupsOpen} />{t.signups}</label>
            <label className="check"><input type="checkbox" name="oneDeviceLimit" className="switch" defaultChecked={values.oneDeviceLimit} aria-describedby="one-device" />{t.oneDevice}</label>
            <p className="muted small" id="one-device">{t.oneDeviceHint}</p>
            <Whole name="loginMaxFailures" label={t.failures} />
            <Whole name="loginLockMinutes" label={t.minutes} />
          </Panel>
          <Panel id="adding" title={t.adding}>
            <label className="check"><input type="checkbox" name="coursesOpen" className="switch" defaultChecked={values.coursesOpen} aria-describedby="courses-open" />{t.coursesOpen}</label>
            <p className="muted small" id="courses-open">{t.coursesOpenHint}</p>
            <label className="check"><input type="checkbox" name="uploadsOpen" className="switch" defaultChecked={values.uploadsOpen} aria-describedby="uploads-open" />{t.uploadsOpen}</label>
            <p className="muted small" id="uploads-open">{t.uploadsOpenHint}</p>
          </Panel>
          <Panel id="support" title={t.support}><div className="field"><label htmlFor="supportTelegramUrl">{t.telegram}</label><input type="url" name="supportTelegramUrl" id="supportTelegramUrl" className="input" dir="ltr" required maxLength={200} defaultValue={values.supportTelegramUrl} aria-describedby="telegram-hint" /><span className="hint" id="telegram-hint">{t.telegramHint}</span></div></Panel>
          <Panel id="files" title={t.files}>
            <Whole name="maxUploadMb" label={t.maxMb} />
            <fieldset className="field plain"><legend className="label">{t.types}</legend><div className="cluster" style={{ columnGap: "1.25rem" }}>{fileTypes.map((type) => <label className="check" key={type}><input type="checkbox" name="fileTypes" value={type} defaultChecked={!values.disabledFileTypes.includes(type)} /><span dir="ltr">{type}</span></label>)}</div><span className="hint">{t.typesHint}</span></fieldset>
          </Panel>
          <Panel id="look" title={t.look}>
            <label className="check"><input type="checkbox" name="coversOn" className="switch" defaultChecked={values.coversOn} aria-describedby="covers-hint" />{t.covers}</label>
            <p className="muted small" id="covers-hint">{t.coversHint}</p>
            <div className="field"><label htmlFor="creditUrl">{t.creditUrl}</label><input type="url" name="creditUrl" id="creditUrl" className="input" dir="ltr" maxLength={200} defaultValue={values.creditUrl} placeholder="https://" aria-describedby="credit-hint" /><span className="hint" id="credit-hint">{t.creditHint}</span></div>
            <div className="field"><label htmlFor="creditText">{t.creditText}</label><input name="creditText" id="creditText" className="input" dir="auto" maxLength={60} defaultValue={values.creditText} /></div>
          </Panel>
          <Press className="btn btn-block">{t.save}</Press>
        </Ask>
        <div style={{ marginTop: "1.75rem" }}><Panel id="new-videos" title={t.video.title}><VideoForm action={changeVideo} rules={video} t={t.video} /></Panel></div>
        <div style={{ marginTop: "1.75rem" }}><Panel id="video" title={t.mark.title}><MarkForm action={changeMark} look={mark} t={t.mark} /></Panel></div>
        <div style={{ marginTop: "1.75rem" }}>
          <Panel id="privacy" title={t.privacy}>
            <p className="muted small">{t.privacyAbout}</p>
            <Ask action={changePrivacy}>
              <div className="field"><label htmlFor="privacyAr">{t.privacyAr}</label><textarea name="privacyAr" id="privacyAr" className="textarea" dir="rtl" rows={10} maxLength={20000} defaultValue={privacy.ar} aria-describedby="privacy-marks" /></div>
              <div className="field"><label htmlFor="privacyEn">{t.privacyEn}</label><textarea name="privacyEn" id="privacyEn" className="textarea" dir="ltr" rows={6} maxLength={20000} defaultValue={privacy.en} /></div>
              <span className="hint" id="privacy-marks">{all.news.marks}</span>
              <Press>{t.privacySave}</Press>
            </Ask>
          </Panel>
        </div>
      </div>
    </main>
  );
}
