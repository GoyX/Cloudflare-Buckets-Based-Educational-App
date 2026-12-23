import type { Metadata } from "next";
import { verifyAgain } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";
import { Notice } from "@/ui/parts";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.verifyTitle });
export default async function Page({ params }: { params: Promise<{ id: string; otp: string }> }) {
  const { id, otp } = await params;
  const [told, { t }] = await Promise.all([get("verify", id, otp), words()]);
  const a = t.auth;
  return (
    <AuthCard title={a.verifyTitle} icon="mail-open">
      {told.problem && <Notice kind="error">{t.say[told.problem]}</Notice>}
      {told.note && <Notice kind="ok">{t.say[told.note]}</Notice>}
      {(told.note || told.problem === "verifiedAlready") && <Go href="/login" className="btn btn-block">{a.loginNow}</Go>}
      {told.again && <Fields action={verifyAgain} hidden={{ id: told.again }} fields={[]} button={a.resend} words={{ show: "", hide: "" }} />}
    </AuthCard>
  );
}
