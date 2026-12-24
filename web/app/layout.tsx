import "@/ui/styles/fonts.css";
import "@/ui/styles/ohs.css";
import "@/ui/styles/app.css";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { env } from "@/server/core/env";
import { look, around, looks, siteIcon, words } from "@/server/page";
import { SPLASH, splashInside, splashOn, splashScript } from "@/splash/look";
import { direction } from "@/text";
import { Questions } from "@/ui/dialog";
import { Credit } from "@/ui/credit";
import { DownloadsPanel } from "@/ui/downloads-panel";
import { SPRITE } from "@/ui/generated";
import { News } from "@/ui/news";
import { Shell } from "@/ui/shell";
import { iconAt } from "@/ui/site-icon";
import { Startup } from "@/ui/startup";

export const generateMetadata = async (): Promise<Metadata> => {
  const [{ t }, own] = await Promise.all([words(), siteIcon()]);
  return {
    metadataBase: new URL(env().baseUrl), title: { default: "OHS Academy", template: "%s | OHS Academy" }, description: t.app.description, applicationName: "OHS Academy",
    manifest: own ? `/site.webmanifest?v=${own.slice(0, 8)}` : "/manifest.json", robots: { index: false, follow: true }, formatDetection: { telephone: false, email: false, address: false },
    icons: { icon: [{ url: iconAt(own, 96), type: "image/png", sizes: "96x96" }], shortcut: own ? iconAt(own, 96) : "/icons/favicon.ico", apple: { url: iconAt(own, 180), sizes: "180x180" } },
    appleWebApp: { title: "OHS", capable: true, statusBarStyle: "default" },
  };
};
const [LIGHT, DARK] = ["#e9eef2", "#050b12"];
export const generateViewport = async (): Promise<Viewport> => {
  const chosen = await look();
  return {
    width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content",
    ...(chosen === "device" ? { colorScheme: "light dark", themeColor: [{ media: "(prefers-color-scheme: light)", color: LIGHT }, { media: "(prefers-color-scheme: dark)", color: DARK }] } : { colorScheme: chosen, themeColor: chosen === "light" ? LIGHT : DARK }),
  };
};
/** The names the design has for its two lights: the bright ward and the darkened theatre. */
const LIGHTS = { light: "ward", dark: "theatre", device: undefined } as const;

export default async function Layout({ children }: { children: ReactNode }) {
  const [{ lang, t }, { signedIn, admin }, head, chosen, { icon: own, splash }] = await Promise.all([words(), looks(), headers(), look(), around()]);
  const path = head.get("x-ohs-path") ?? "";
  const watching = path.startsWith("/watch/");
  const play = !!splash && splashOn(splash, path);
  return (
    <html lang={lang} dir={direction(lang)} data-mode={LIGHTS[chosen]} suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/v2/ibm-plex-sans-arabic-arabic-400-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href={SPRITE} as="image" type="image/svg+xml" />
      </head>
      <body data-mode={watching ? "theatre" : undefined} suppressHydrationWarning>
        {/* First in the page, so that it is there before anything else is drawn. The script decides whether it plays. */}
        <div id="splash" className="splash" aria-hidden="true" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: play ? splashInside(splash, iconAt(own, 192)) : "" }} />
        <script nonce={head.get("x-ohs-nonce") ?? undefined} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: splashScript(String(play), splash ?? SPLASH) }} />
        <Shell icon={iconAt(own, 96)} signedIn={signedIn} admin={admin} t={t.shell} search={t.search} words={{ retry: t.states.retry, browse: t.account.browse }} />
        {children}
        {splash && splash.where !== "splash" && <Credit look={splash} />}
        <DownloadsPanel t={t.downloads} />
        <Questions t={t.ask} />
        <News t={t.news} />
        <Startup signedIn={signedIn} />
      </body>
    </html>
  );
}
