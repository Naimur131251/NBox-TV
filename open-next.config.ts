import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// NBox TV has no ISR/revalidate usage (API routes are dynamic, stream proxy is
// no-store), so the read-only static-assets incremental cache is enough and
// needs no R2 bucket.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
