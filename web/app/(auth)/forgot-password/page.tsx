import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { forgot } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.forgotTitle });
export default async function Page() {
  if (await get("signedIn")) redirect("/change-password");
  const a = (await words()).t.auth;
  return (
    <AuthCard title={a.forgotTitle} lede={a.forgotLede} icon="key">
      <Fields action={forgot} button={a.sendLink} words={{ show: "", hide: "" }} fields={[{ name: "email", type: "email", label: a.forgotEmail, auto: "email" }]} />
      <p className="auth-foot"><Go href="/login" className="link">{a.codeBack}</Go></p>
    </AuthCard>
  );
}
