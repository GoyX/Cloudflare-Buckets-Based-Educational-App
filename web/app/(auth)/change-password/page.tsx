import type { Metadata } from "next";
import { changePassword } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Fields } from "@/ui/form";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.auth.changeTitle });
export default async function Page() {
  await get("mustBeSignedIn");
  const a = (await words()).t.auth;
  return (
    <AuthCard title={a.changeTitle} lede={a.changeLede} icon="key">
      <Fields action={changePassword} button={a.savePassword} words={{ show: a.showPassword, hide: a.hidePassword }} after={<Go href="/profile" className="btn btn-quiet btn-block">{a.backToAccount}</Go>}
        fields={[{ name: "oldPassword", type: "password", label: a.oldPassword, auto: "current-password" }, { name: "newPassword", type: "password", label: a.newPassword, auto: "new-password", min: 8, max: 128, hint: a.changeHint }]} />
      <p className="small faint">{a.changeForgot}</p>
      <p className="auth-foot"><Go href="/profile" className="link">{a.backToAccount}</Go></p>
    </AuthCard>
  );
}
