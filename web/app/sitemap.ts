import type { MetadataRoute } from "next";
import { env } from "@/server/core/env";
import { get } from "@/server/page";
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [{ cards }, { text }] = await Promise.all([get("courses"), get("privacyPage")]);
  return ["/", "/courses", ...cards.map((card) => `/course/${card.id}`), "/support", ...(text ? ["/privacy"] : [])].map((path) => ({ url: env().baseUrl + path }));
}
