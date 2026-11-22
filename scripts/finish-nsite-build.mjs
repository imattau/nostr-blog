import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const robotsPath = path.resolve("dist-nsite/robots.txt");
let robots = await readFile(robotsPath, "utf8");
robots = robots.replace(/^Sitemap:.*\r?\n?/gm, "").trimEnd();
const siteUrl = process.env.NSITE_SITE_URL?.replace(/\/$/, "");
if (siteUrl) robots += `\n\nSitemap: ${siteUrl}/sitemap-index.xml`;
await writeFile(robotsPath, `${robots}\n`);
