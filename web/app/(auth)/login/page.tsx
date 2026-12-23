import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { login } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.loginTitle });
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await get("signedIn")) redirect("/");
  const { t } = await words();
  const { next } = await searchParams;
  return (
    <AuthCard title={t.auth.loginTitle} lede={t.auth.loginLede}>
      <Fields action={login} hidden={typeof next === "string" ? { next } : undefined} button={t.auth.login} words={{ show: t.auth.showPassword, hide: t.auth.hidePassword }}
        fields={[{ name: "email", type: "email", label: t.auth.email, auto: "username" }, { name: "password", type: "password", label: t.auth.password, auto: "current-password" }]}
        between={<Go href="/forgot-password" className="link small" style={{ justifySelf: "start" }}>{t.auth.forgot}</Go>}
        steps={{ code: { lede: t.auth.codeLede, button: t.auth.codeSend, fields: [{ name: "code", label: t.auth.code, auto: "one-time-code", ltr: true, max: 40 }] } }} />
      <p className="auth-foot">{t.auth.noAccount} <Go href="/signup" className="link">{t.auth.signup}</Go></p>
    </AuthCard>
  );
}
