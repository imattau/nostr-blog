import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Post, Profile } from "../../src/lib/normalize";

export interface NsiteContent {
  npub: string;
  pubkey: string;
  profile: Profile;
  relays: string[];
  posts: Post[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const content = JSON.parse(readFileSync(path.join(root, "data/nsite-content.json"), "utf8")) as NsiteContent;
