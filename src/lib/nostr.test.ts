import { describe, expect, it } from "vitest";
import { ErrorRelay, MockRelay } from "@nostrify/nostrify/test";
import { NPool } from "@nostrify/nostrify";
import { finalizeEvent, nip19 } from "nostr-tools";
import { decodeNpub, parseVerifiedEvent, queryNostrPool } from "./nostr";

const relayUrl = "wss://relay.example";
const secretKey = new Uint8Array(32).fill(7);
const validEvent = finalizeEvent({
  kind: 1,
  content: "hello",
  tags: [["t", "nostrblog"]],
  created_at: 1_700_000_000,
}, secretKey);

describe("NIP-19 decoding", () => {
  it("decodes npubs to hex public keys", () => {
    const npub = nip19.npubEncode(validEvent.pubkey);
    expect(decodeNpub(npub)).toBe(validEvent.pubkey);
  });

  it("rejects other NIP-19 entity types", () => {
    expect(() => decodeNpub(nip19.noteEncode(validEvent.id))).toThrow("Expected an npub");
  });
});

describe("verified relay events", () => {
  it("parses and verifies events", () => {
    expect(parseVerifiedEvent(validEvent)).toEqual(validEvent);
    expect(() => parseVerifiedEvent({ ...validEvent, content: "tampered" })).toThrow();
    expect(() => parseVerifiedEvent({ kind: "1" })).toThrow();
  });

  it("queries relays, deduplicates events, and applies filters", async () => {
    const relay = new MockRelay();
    await relay.event(validEvent);
    const pool = new NPool({
      open: () => relay,
      reqRouter: (filters) => new Map([[relayUrl, filters]]),
      eventRouter: () => [relayUrl],
    });

    try {
      const result = await queryNostrPool(pool, [relayUrl, relayUrl], {
        kinds: [1],
        authors: [validEvent.pubkey],
        "#t": ["nostrblog"],
      });
      expect(result.map((event) => event.id)).toEqual([validEvent.id]);
    } finally {
      await pool.close();
    }
  });

  it("returns no events when a relay fails", async () => {
    const relay = new ErrorRelay();
    relay.close = async () => {};
    const pool = new NPool({
      open: () => relay,
      reqRouter: (filters) => new Map([[relayUrl, filters]]),
      eventRouter: () => [relayUrl],
    });

    try {
      await expect(queryNostrPool(pool, [relayUrl], { kinds: [1] }, 20)).resolves.toEqual([]);
    } finally {
      await pool.close();
    }
  });
});
