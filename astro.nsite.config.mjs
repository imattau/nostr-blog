import { defineConfig } from "astro/config";
import tailwind from "@astrojs/tailwind";

export default defineConfig({
  srcDir: "./nsite-src",
  outDir: "./dist-nsite",
  integrations: [tailwind()],
  build: { format: "file" },
  output: "static",
  trailingSlash: "never",
});
