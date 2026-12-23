import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signup } from "@/app/actions";
import { env } from "@/server/core/env";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";
import { Human } from "@/ui/human";
import { Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.signupTitle });
export default async function Page() {
  const [signedIn, { open, privacy }, { t, lang }] = await Promise.all([get("signedIn"), get("signupState"), words()]);
  if (signedIn) redirect("/");
  const a = t.auth;
  return (
    <AuthCard title={a.signupTitle} lede={a.signupLede}>
      {open ? (
        <Fields action={signup} button={a.signupButton} words={{ show: a.showPassword, hide: a.hidePassword }} after={<Go href="/login" className="btn btn-quiet btn-block">{a.login}</Go>}
          fields={[{ name: "userName", label: a.name, auto: "name", min: 3, max: 30, hint: a.nameHint }, { name: "email", type: "email", label: a.email, auto: "email" }, { name: "password", type: "password", label: a.password, auto: "new-password", min: 8, max: 128, hint: a.passwordHint }]}
          between={<>{privacy && <p className="small faint">{a.privacy} <Go href="/privacy" className="link">{a.privacyLink}</Go>.</p>}<Human siteKey={env().turnstile.siteKey} lang={lang} /></>} />
      ) : (
        <Notice><span>{a.closed} <Go className="link" href="/support">{a.closedSupport}</Go>.</span></Notice>
      )}
      <p className="auth-foot">{a.hasAccount} <Go href="/login" className="link">{a.login}</Go></p>
    </AuthCard>
  );
}
