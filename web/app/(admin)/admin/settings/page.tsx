import type { Metadata } from "next";
import { FEATURES } from "@/server/core/features";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Drawer, Group, Head } from "@/ui/admin/bits";
import { IconForm } from "@/ui/admin/icon-form";
import { MarkForm } from "@/ui/admin/mark-form";
import { OpenAt } from "@/ui/admin/open-at";
import { SplashForm } from "@/ui/admin/splash-form";
import { VideoForm } from "@/ui/admin/video-form";
import { changeFeatures, changeMark, changePrivacy, changeSettings, changeVideo } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).settings.title });
const RANGES = { maxUploadMb: [1, 500], loginMaxFailures: [3, 50], loginLockMinutes: [1, 1440] } as const;
export default async function Page() {
  const [{ values, fileTypes, privacy, mark, video, icon }, splash, { lang }] = await Promise.all([get("settingsPage"), get("splashPage"), words()]);
  const all = adminText(lang);
  const t = all.settings;
  const Whole = ({ name, label }: { name: keyof typeof RANGES; label: string }) => <div className="field"><label htmlFor={name}>{label}</label><input type="number" name={name} id={name} className="input" required step={1} min={RANGES[name][0]} max={RANGES[name][1]} defaultValue={values[name]} inputMode="numeric" /></div>;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      <div className="stack settings groups">
        <OpenAt />
        <Group id="g-app" title={t.groups.app}>
          <Drawer id="features" icon="sliders" title={t.features} hint={t.hints.features} beside={<Badge>{fill(t.onCount, { n: FEATURES.filter((name) => values[name]).length, total: FEATURES.length })}</Badge>}>
            <p className="muted small">{t.featuresAbout}</p>
            <Ask action={changeFeatures}>
              {FEATURES.map((name) => <div key={name} className="stack" style={{ gap: "0.375rem" }}><label className="check"><input type="checkbox" name={name} className="switch" defaultChecked={values[name]} aria-describedby={`${name}-hint`} />{t.switches[name].name}</label><p className="muted small" id={`${name}-hint`}>{t.switches[name].hint}</p></div>)}
              <Press>{t.featuresSave}</Press>
            </Ask>
          
          </Drawer>
          <Drawer id="access" icon="user" title={t.access} hint={t.hints.access}>
              <Ask action={changeSettings} hidden={{ part: "access" }}>
            <label className="check"><input type="checkbox" name="signupsOpen" className="switch" defaultChecked={values.signupsOpen} />{t.signups}</label>
            <label className="check"><input type="checkbox" name="oneDeviceLimit" className="switch" defaultChecked={values.oneDeviceLimit} aria-describedby="one-device" />{t.oneDevice}</label>
            <p className="muted small" id="one-device">{t.oneDeviceHint}</p>
            <Whole name="loginMaxFailures" label={t.failures} />
            <Whole name="loginLockMinutes" label={t.minutes} />
          
                <Press>{t.save}</Press>
              </Ask>
          </Drawer>
        </Group>
        <Group id="g-content" title={t.groups.content}>
          <Drawer id="new-videos" icon="video" title={t.video.title} hint={t.hints.video}><VideoForm action={changeVideo} rules={video} t={t.video} /></Drawer>
          <Drawer id="video" icon="shield" title={t.mark.title} hint={t.hints.mark}><MarkForm action={changeMark} look={mark} t={t.mark} /></Drawer>
          <Drawer id="files" icon="paperclip" title={t.files} hint={t.hints.files}>
              <Ask action={changeSettings} hidden={{ part: "files" }}>
            <Whole name="maxUploadMb" label={t.maxMb} />
            <fieldset className="field plain"><legend className="label">{t.types}</legend><div className="cluster" style={{ columnGap: "1.25rem" }}>{fileTypes.map((type) => <label className="check" key={type}><input type="checkbox" name="fileTypes" value={type} defaultChecked={!values.disabledFileTypes.includes(type)} /><span dir="ltr">{type}</span></label>)}</div><span className="hint">{t.typesHint}</span></fieldset>
          
                <Press>{t.save}</Press>
              </Ask>
          </Drawer>
        </Group>
        <Group id="g-look" title={t.groups.look}>
          <Drawer id="icon" icon="globe" title={t.icon.title} hint={t.hints.icon}><IconForm icon={icon} t={t.icon} /></Drawer>
          <Drawer id="splash-screen" icon="play-circle" title={t.splash.title} hint={t.hints.splash}><SplashForm now={splash} icon={icon} t={t.splash} /></Drawer>
          <Drawer id="look" icon="eye" title={t.look} hint={t.hints.look}>
              <Ask action={changeSettings} hidden={{ part: "look" }}>
            <label className="check"><input type="checkbox" name="coversOn" className="switch" defaultChecked={values.coversOn} aria-describedby="covers-hint" />{t.covers}</label>
            <p className="muted small" id="covers-hint">{t.coversHint}</p>
            <div className="field"><label htmlFor="creditUrl">{t.creditUrl}</label><input type="url" name="creditUrl" id="creditUrl" className="input" dir="ltr" maxLength={200} defaultValue={values.creditUrl} placeholder="https://" aria-describedby="credit-hint" /><span className="hint" id="credit-hint">{t.creditHint}</span></div>
            <div className="field"><label htmlFor="creditText">{t.creditText}</label><input name="creditText" id="creditText" className="input" dir="auto" maxLength={60} defaultValue={values.creditText} /></div>
          
                <Press>{t.save}</Press>
              </Ask>
          </Drawer>
        </Group>
        <Group id="g-words" title={t.groups.words}>
          <Drawer id="support" icon="help" title={t.support} hint={t.hints.support}>
              <Ask action={changeSettings} hidden={{ part: "support" }}>
<div className="field"><label htmlFor="supportTelegramUrl">{t.telegram}</label><input type="url" name="supportTelegramUrl" id="supportTelegramUrl" className="input" dir="ltr" required maxLength={200} defaultValue={values.supportTelegramUrl} aria-describedby="telegram-hint" /><span className="hint" id="telegram-hint">{t.telegramHint}</span></div>
                <Press>{t.save}</Press>
              </Ask>
          </Drawer>
          <Drawer id="privacy" icon="lock" title={t.privacy} hint={t.hints.privacy}>
            <p className="muted small">{t.privacyAbout}</p>
            <Ask action={changePrivacy}>
              <div className="field"><label htmlFor="privacyAr">{t.privacyAr}</label><textarea name="privacyAr" id="privacyAr" className="textarea" dir="rtl" rows={10} maxLength={20000} defaultValue={privacy.ar} aria-describedby="privacy-marks" /></div>
              <div className="field"><label htmlFor="privacyEn">{t.privacyEn}</label><textarea name="privacyEn" id="privacyEn" className="textarea" dir="ltr" rows={6} maxLength={20000} defaultValue={privacy.en} /></div>
              <span className="hint" id="privacy-marks">{all.news.marks}</span>
              <Press>{t.privacySave}</Press>
            </Ask>
          
          </Drawer>
        </Group>
      </div>
    </main>
  );
}
