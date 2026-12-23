import type { Metadata } from "next";
import { resetPassword } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";
import { Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.resetTitle });
const plain = (value: string) => { try { return decodeURIComponent(value); } catch { return ""; } };
export default async function Page({ params }: { params: Promise<{ email: string; otp: string }> }) {
  const { email, otp } = await params;
  const address = plain(email);
  const [{ problem }, { t }] = await Promise.all([get("resetCheck", address, otp), words()]);
  const a = t.auth;
  return (
    <AuthCard title={a.resetTitle} lede={problem ? undefined : a.resetLede} icon="key">
      {problem ? (
        <><Notice kind="error">{t.say[problem]}</Notice><Go href="/forgot-password" className="btn btn-block">{a.askNewLink}</Go></>
      ) : (
        <Fields action={resetPassword} hidden={{ address, token: otp }} button={a.savePassword} words={{ show: a.showPassword, hide: a.hidePassword }} after={<Go href="/login" className="btn btn-block">{a.loginNew}</Go>}
          fields={[{ name: "password", type: "password", label: a.newPassword, auto: "new-password", min: 8, max: 128, hint: a.passwordHint }]} />
      )}
    </AuthCard>
  );
}
