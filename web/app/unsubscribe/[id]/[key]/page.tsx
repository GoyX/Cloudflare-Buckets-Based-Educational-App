import type { Metadata } from "next";
import { mailChoice } from "@/app/actions";
import { get, words } from "@/server/page";
import { AuthCard } from "@/ui/auth-card";
import { Send } from "@/ui/form";
import { Go } from "@/ui/go";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.letters.title });
export default async function Page({ params }: { params: Promise<{ id: string; key: string }> }) {
  const [{ id, key }, { t }] = await Promise.all([params, words()]);
  const now = await get("mailChoice", id, key);
  const l = t.letters;
  if (!now) return <AuthCard title={l.wrong} lede={l.wrongBody} icon="alert"><Go href="/support" className="btn btn-block">{l.help}</Go></AuthCard>;
  return (
    <AuthCard title={l.title} lede={now.off ? l.stopped : l.offer} icon={now.off ? "check-circle" : "mail"}>
      <form action={mailChoice}><input type="hidden" name="id" value={id} /><input type="hidden" name="key" value={key} /><input type="hidden" name="off" value={now.off ? "no" : "yes"} /><Send className={now.off ? "btn btn-block btn-line" : "btn btn-block"}>{now.off ? l.back : l.stop}</Send></form>
    </AuthCard>
  );
}
