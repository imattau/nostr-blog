import type { APIRoute } from "astro";
import { verifyEvent, getEventHash } from "nostr-tools";
import { NSchema } from "@nostrify/nostrify";
import { consumeChallenge, createSession } from "../../../lib/auth";
import { getAdminPubkeys } from "../../../lib/state";

export const POST: APIRoute = async ({ request }) => {
  let body: { event?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const parsed = NSchema.event().safeParse(body.event);
  if (!parsed.success || parsed.data.kind !== 22242 || !parsed.data.content) {
    return new Response(JSON.stringify({ error: "Invalid auth event" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const event = parsed.data;

  if (!consumeChallenge(event.content)) {
    return new Response(JSON.stringify({ error: "Invalid or expired challenge" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const computedId = getEventHash(event);
  if (computedId !== event.id) {
    return new Response(JSON.stringify({ error: "Event hash mismatch" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const valid = await verifyEvent(event);
    if (!valid) {
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  } catch {
    return new Response(JSON.stringify({ error: "Signature verification failed" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const admins = getAdminPubkeys();
  if (!admins.includes(event.pubkey)) {
    return new Response(JSON.stringify({ error: "Not authorized" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  const token = createSession(event.pubkey);

  return new Response(JSON.stringify({ ok: true, token }), {
    headers: { "Content-Type": "application/json" },
  });
};
