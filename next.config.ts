import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  /* config options here */
  // cacheComponents disabled for Cloudflare: OpenNext warns it is not fully
  // supported yet and the home page hung (500) in wrangler dev with it on.
  cacheComponents: false,
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

// Cloudflare bindings in `next dev` (no-op in production build)
initOpenNextCloudflareForDev();
