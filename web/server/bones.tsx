/** What is shown between the tap and the page: its shape in grey, with or without covers as the app is set. */
import { Bones } from "@/ui/parts";
import { ask } from "./ask";
import { context, words } from "./page";

export const bones = async (kind: Parameters<typeof Bones>[0]["kind"]) => {
  const [{ t }, look] = await Promise.all([words(), ask("appearance", await context())]);
  return <Bones kind={kind} label={t.shell.loading} covers={"value" in look && look.value.covers} />;
};
