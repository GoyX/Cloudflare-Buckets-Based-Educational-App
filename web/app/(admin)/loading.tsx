import { words } from "@/server/page";
import { Bones } from "@/ui/parts";
export default async function Loading() { return <Bones kind="list" label={(await words()).t.shell.loading} />; }
