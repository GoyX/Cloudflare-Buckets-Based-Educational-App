import { redirect } from "next/navigation";
import { get } from "@/server/page";
export const GET = async (_: Request, { params }: { params: Promise<{ id: string }> }) => redirect((await get("openNotification", (await params).id)));
