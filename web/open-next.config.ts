import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/** Pages are drawn for each visitor and nothing private may be cached, so no page cache is set up. */
export default { ...defineCloudflareConfig(), buildCommand: "npx next build" };
