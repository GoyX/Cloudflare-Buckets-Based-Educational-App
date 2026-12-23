import "@/ui/styles/fonts.css";
import "@/ui/styles/ohs.css";
import "@/ui/styles/app.css";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { env } from "@/server/core/env";
import { looks, words } from "@/server/page";
import { direction } from "@/text";
import { Questions } from "@/ui/dialog";
import { DownloadsPanel } from "@/ui/downloads-panel";
import { SPRITE } from "@/ui/generated";
import { News } from "@/ui/news";
import { Shell } from "@/ui/shell";
import { Startup } from "@/ui/startup";

export const generateMetadata = async (): Promise<Metadata> => {
  const { t } = await words();
  return {
    metadataBase: new URL(env().baseUrl), title: { default: "OHS Academy", template: "%s | OHS Academy" }, description: t.app.description, applicationName: "OHS Academy",
    manifest: "/manifest.json", robots: { index: false, follow: true }, formatDetection: { telephone: false, email: false, address: false },
    icons: { icon: [{ url: "/icons/favicon-96x96.png", type: "image/png", sizes: "96x96" }], shortcut: "/icons/favicon.ico", apple: { url: "/icons/apple-touch-icon.png", sizes: "180x180" } },
    appleWebApp: { title: "OHS", capable: true, statusBarStyle: "default" },
  };
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", colorScheme: "light dark", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#e9eef2" }, { media: "(prefers-color-scheme: dark)", color: "#050b12" }] };

export default async function Layout({ children }: { children: ReactNode }) {
  const [{ lang, t }, { signedIn, admin }, head] = await Promise.all([words(), looks(), headers()]);
  const watching = (head.get("x-ohs-path") ?? "").startsWith("/watch/");
  return (
    <html lang={lang} dir={direction(lang)}>
      <head>
        <link rel="preload" href="/fonts/v2/ibm-plex-sans-arabic-arabic-400-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href={SPRITE} as="image" type="image/svg+xml" />
      </head>
      <body data-mode={watching ? "theatre" : undefined} suppressHydrationWarning>
        <Shell signedIn={signedIn} admin={admin} t={t.shell} search={t.search} words={{ retry: t.states.retry, browse: t.account.browse }} />
        {children}
        <DownloadsPanel t={t.downloads} />
        <Questions t={t.ask} />
        <News t={t.news} />
        <Startup signedIn={signedIn} />
      </body>
    </html>
  );
}
