import type { MetadataRoute } from "next";
import { env } from "@/server/core/env";
import { get } from "@/server/page";
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { cards } = await get("courses");
  return ["/", "/courses", ...cards.map((card) => `/course/${card.id}`), "/support", "/privacy"].map((path) => ({ url: env().baseUrl + path }));
}
