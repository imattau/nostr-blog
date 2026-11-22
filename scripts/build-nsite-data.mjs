import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NPool, NRelay1, NSchema } from "@nostrify/nostrify";
import { nip19, verifyEvent } from "nostr-tools";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npub = process.env.NSITE_NPUB?.trim();
if (!npub) {
  throw new Error("Set NSITE_NPUB to the npub of the nsyte account before building.");
}

const decoded = nip19.decode(npub);
if (decoded.type !== "npub") throw new Error("NSITE_NPUB must be an npub.");
const pubkey = decoded.data;
const bootstrapRelays = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];
const eventSchema = NSchema.event().refine(verifyEvent);

async function query(relays, filter, timeoutMs = 10_000) {
  const urls = [...new Set(relays)];
  if (urls.length === 0) return [];
  const pool = new NPool({
    open: (url) => new NRelay1(url, { backoff: false, idleTimeout: false }),
    reqRouter: (filters) => new Map(urls.map((url) => [url, filters])),
    eventRouter: () => urls,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const events = await pool.group(urls).query(
      [NSchema.filter().parse(filter)],
      { signal: controller.signal },
    );
    return events.filter((event) => eventSchema.safeParse(event).success);
  } finally {
    clearTimeout(timeout);
    let closeTimeout;
    await Promise.race([
      pool.close(),
      new Promise((resolve) => { closeTimeout = setTimeout(resolve, 1000); }),
    ]);
    clearTimeout(closeTimeout);
  }
}

function findTag(tags, name) {
  return tags.find((tag) => tag[0] === name)?.[1];
}

function normalizeEvent(event) {
  const content = event.content?.trim();
  if (!content) return null;

  if (event.kind === 30023) {
    const publishedAt = findTag(event.tags, "published_at");
    return {
      id: event.id,
      slug: findTag(event.tags, "d") || event.id.slice(0, 8),
      kind: 30023,
      title: findTag(event.tags, "title") || "Untitled",
      summary: findTag(event.tags, "summary") || "",
      image: findTag(event.tags, "image") || null,
      content: event.content,
      publishedAt: publishedAt ? parseInt(publishedAt, 10) : event.created_at,
      pubkey: event.pubkey,
    };
  }

  if (event.kind === 1) {
    const firstLine = content.split("\n")[0].trim();
    const sentenceEnd = firstLine.search(/[.!?](?:\s|$)/);
    const title = sentenceEnd !== -1 && sentenceEnd < 120
      ? firstLine.slice(0, sentenceEnd + 1)
      : firstLine.length > 80 ? `${firstLine.slice(0, 80).trimEnd()}…` : firstLine;
    return {
      id: event.id,
      slug: event.id.slice(0, 8),
      kind: 1,
      title,
      summary: content.length > 200 ? `${content.slice(0, 200).trimEnd()}…` : content,
      image: null,
      content,
      publishedAt: event.created_at,
      pubkey: event.pubkey,
    };
  }
  return null;
}

const [relayListEvents, profileEvents, postEvents] = await Promise.all([
  query(bootstrapRelays, { kinds: [10002], authors: [pubkey], limit: 1 }, 5000),
  query(bootstrapRelays, { kinds: [0], authors: [pubkey], limit: 1 }, 8000),
  query(bootstrapRelays, { kinds: [1, 30023], authors: [pubkey], "#t": ["nostrblog"], limit: 50 }),
]);

const authorRelays = relayListEvents[0]?.tags
  .filter((tag) => tag[0] === "r" && tag[1]?.startsWith("wss://"))
  .map((tag) => tag[1]) ?? [];
const relays = [...new Set([...bootstrapRelays, ...authorRelays])];

// Re-query all data against the author's relay list for better coverage.
const [latestProfile, latestPosts] = authorRelays.length > 0
  ? await Promise.all([
    query(relays, { kinds: [0], authors: [pubkey], limit: 1 }, 8000),
    query(relays, { kinds: [1, 30023], authors: [pubkey], "#t": ["nostrblog"], limit: 50 }),
  ])
  : [profileEvents, postEvents];

let profile = { name: "", displayName: "", picture: "", banner: "", about: "", nip05: "", website: "" };
try {
  const metadata = JSON.parse(latestProfile[0]?.content || "{}");
  profile = {
    name: typeof metadata.name === "string" ? metadata.name : "",
    displayName: typeof metadata.display_name === "string" ? metadata.display_name : (metadata.name || ""),
    picture: typeof metadata.picture === "string" ? metadata.picture : "",
    banner: typeof metadata.banner === "string" ? metadata.banner : "",
    about: typeof metadata.about === "string" ? metadata.about : "",
    nip05: typeof metadata.nip05 === "string" ? metadata.nip05 : "",
    website: typeof metadata.website === "string" ? metadata.website : "",
  };
} catch {
  console.warn("[nsite] Could not parse profile metadata; continuing without it.");
}

const posts = latestPosts
  .map(normalizeEvent)
  .filter(Boolean)
  .filter((post, index, all) => all.findIndex((candidate) => candidate.id === post.id) === index)
  .sort((a, b) => b.publishedAt - a.publishedAt);

if (latestProfile.length === 0 && posts.length === 0 && process.env.NSITE_ALLOW_EMPTY !== "true") {
  throw new Error("No profile or #nostrblog posts were fetched. Check NSITE_NPUB and relay access, or set NSITE_ALLOW_EMPTY=true for an intentionally empty site.");
}

await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(path.join(root, "data/nsite-content.json"), JSON.stringify({
  npub,
  pubkey,
  profile,
  relays,
  posts,
}, null, 2));
console.log(`[nsite] Prepared ${posts.length} posts for ${npub}.`);
