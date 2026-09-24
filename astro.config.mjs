import { defineConfig } from "astro/config";
import tailwind from "@astrojs/tailwind";
import node from "@astrojs/node";
import sitemap from "@astrojs/sitemap";

// The sitemap embeds absolute URLs derived from `site` below, which is a
// build-time constant. The YunoHost package rewrites `site` to the real
// domain before building. Domain-agnostic builds (NostrHost .npk, built
// off-target with no install domain) set NOSTRBLOG_SITEMAP=0 and skip the
// integration instead of shipping placeholder-domain URLs. Page canonical,
// og and JSON-LD URLs do not use `site` at all - they come from the request
// origin at render time (requestOrigin in src/lib/seo.ts).
const sitemapEnabled = process.env.NOSTRBLOG_SITEMAP !== "0";

export default defineConfig({
  integrations: [
    tailwind(),
    ...(sitemapEnabled
      ? [
          sitemap({
            filter: (page) => !page.includes("/api/"),
          }),
        ]
      : []),
  ],
  output: "server",
  adapter: node({ mode: "standalone" }),
  site: "https://nostr-blog.example.com",
  trailingSlash: "never",
});
