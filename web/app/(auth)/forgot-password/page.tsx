import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { forgot } from "@/app/actions";
import { env } from "@/server/core/env";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";
import { Human } from "@/ui/human";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.forgotTitle });
export default async function Page() {
  if (await get("signedIn")) redirect("/change-password");
  const { t, lang } = await words();
  const a = t.auth;
  return (
    <AuthCard title={a.forgotTitle} lede={a.forgotLede} icon="key">
      <Fields action={forgot} button={a.sendLink} words={{ show: "", hide: "" }} fields={[{ name: "email", type: "email", label: a.forgotEmail, auto: "email" }]} between={<Human siteKey={env().turnstile.siteKey} lang={lang} />} />
      <p className="auth-foot"><Go href="/login" className="link">{a.codeBack}</Go></p>
    </AuthCard>
  );
}
