import { NPool, NRelay1, NSchema, type NostrEvent, type NostrFilter, type NRelay } from "@nostrify/nostrify";
import { nip19, verifyEvent } from "nostr-tools";

const verifiedEventSchema = NSchema.event().refine(verifyEvent, "Invalid event signature");

/** Decode an npub to its hex public key. Reject other NIP-19 entity types. */
export function decodeNpub(npub: string): string {
  const decoded = nip19.decode(npub);
  if (decoded.type !== "npub") throw new Error("Expected an npub");
  return decoded.data;
}

/** Decode the author pubkey from a canonical NIP-5A root or named-site hostname. */
export function pubkeyFromNsiteHostname(hostname: string, siteId?: string): string {
  const label = hostname.toLowerCase().split(".")[0];

  // Root sites use an npub label. Named-site hostnames use a base36 pubkey
  // followed by their d-tag. Some gateways expose a named site under the
  // root npub hostname and put its d-tag in the URL path instead.
  try {
    const decoded = nip19.decode(label);
    if (decoded.type === "npub") return decoded.data;
  } catch {
    // Continue with the canonical named-site hostname format.
  }

  if (!/^[0-9a-z]{50}[a-z0-9-]{1,13}$/.test(label) || label.endsWith("-")) {
    throw new Error("This hostname is not a canonical NIP-5A root or named-site address.");
  }
  const pubkeyB36 = label.slice(0, 50);
  const hostnameSiteId = label.slice(50);
  if (siteId && hostnameSiteId !== siteId) {
    throw new Error("This hostname belongs to a different NIP-5A named site.");
  }

  let value = 0n;
  for (const character of pubkeyB36) value = value * 36n + BigInt(parseInt(character, 36));
  if (value >= (1n << 256n)) throw new Error("The NIP-5A hostname pubkey exceeds 32 bytes.");
  return value.toString(16).padStart(64, "0");
}

export function encodeNpub(pubkey: string): string {
  return nip19.npubEncode(pubkey);
}

/** Parse and verify an untrusted Nostr event. */
export function parseVerifiedEvent(value: unknown): NostrEvent {
  return verifiedEventSchema.parse(value);
}

/** Query an existing relay pool and verify every returned event. */
export async function queryNostrPool(
  pool: NPool<NRelay>,
  relays: string[],
  filter: NostrFilter,
  timeoutMs = 10_000,
): Promise<NostrEvent[]> {
  if (relays.length === 0) return [];

  const uniqueRelays = [...new Set(relays)];
  const events = await pool.group(uniqueRelays).query(
    [NSchema.filter().parse(filter)],
    { signal: AbortSignal.timeout(timeoutMs) },
  );
  const validEvents: NostrEvent[] = [];
  const seen = new Set<string>();

  for (const value of events) {
    const parsed = verifiedEventSchema.safeParse(value);
    if (parsed.success && !seen.has(parsed.data.id)) {
      seen.add(parsed.data.id);
      validEvents.push(parsed.data);
    }
  }

  return validEvents;
}

/** Query a set of relays, returning unique, well-formed, validly signed events. */
export async function queryNostr(
  relays: string[],
  filter: NostrFilter,
  timeoutMs = 10_000,
): Promise<NostrEvent[]> {
  if (relays.length === 0) return [];

  const pool = new NPool({
    open: (url) => new NRelay1(url, { backoff: false, idleTimeout: false }),
    reqRouter: (filters) => new Map(relays.map((url) => [url, filters])),
    eventRouter: () => relays,
  });

  try {
    return await queryNostrPool(pool, relays, filter, timeoutMs);
  } finally {
    let closeTimeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      pool.close(),
      new Promise<void>((resolve) => { closeTimeout = setTimeout(resolve, 1000); }),
    ]);
    if (closeTimeout) clearTimeout(closeTimeout);
  }
}
