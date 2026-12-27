import type { NextConfig } from "next";

const YEAR = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
export default {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  typedRoutes: false,
  // A tab fetched as a finger touches it is shown again at once for two minutes. Kept in the memory of the open app
  // alone, never on the device; ui/shell.tsx asks again when something has changed meanwhile. Not `dynamic`: with it,
  // a screen did not show what one of its own actions had just done.
  experimental: { staleTimes: { static: 120 } },
  images: { unoptimized: true }, // covers are made in their sizes once, when they are uploaded
  outputFileTracingRoot: import.meta.dirname,
  serverExternalPackages: ["mongodb"],
  ...(process.env.BUILD_ID ? { deploymentId: process.env.BUILD_ID } : {}),
  headers: async () => [...["/icons/:file", "/images/:file"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=2592000" }] })), ...["/fonts/v2/:file", "/player/:file", "/encoder/:file", "/icons/sprite-:file.svg"].map((source) => ({ source, headers: YEAR }))],
} satisfies NextConfig;
