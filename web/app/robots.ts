import type { MetadataRoute } from "next";
import { env } from "@/server/core/env";
export const dynamic = "force-dynamic";
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/dashboard", "/manage", "/watch", "/stream", "/documents", "/payment", "/profile", "/notifications", "/verify", "/reset-password"] }, sitemap: `${env().baseUrl}/sitemap.xml` };
}
