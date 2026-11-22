import { defineConfig } from "astro/config";
import tailwind from "@astrojs/tailwind";
import sitemap from "@astrojs/sitemap";

const site = process.env.NSITE_SITE_URL;

export default defineConfig({
  srcDir: "./nsite-src",
  outDir: "./dist-nsite",
  integrations: [
    tailwind(),
    ...(site ? [sitemap()] : []),
  ],
  build: { format: "file" },
  output: "static",
  site,
  trailingSlash: "never",
});
