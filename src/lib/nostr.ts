import { NPool, NRelay1, NSchema, type NostrEvent, type NostrFilter, type NRelay } from "@nostrify/nostrify";
import { nip19, verifyEvent } from "nostr-tools";

const verifiedEventSchema = NSchema.event().refine(verifyEvent, "Invalid event signature");

/** Decode an npub to its hex public key. Reject other NIP-19 entity types. */
export function decodeNpub(npub: string): string {
  const decoded = nip19.decode(npub);
  if (decoded.type !== "npub") throw new Error("Expected an npub");
  return decoded.data;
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
