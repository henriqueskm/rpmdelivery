// iFood's own call (webhook): one POST per event, signed in X-IFood-Signature (developer.ifood.com.br →
// Events → Webhook). No acknowledgment: 202 Accepted is the receipt, anything else makes iFood send it
// again (for up to 15 min). Every 30 s iFood also sends a KEEPALIVE (presence): only a 202 keeps the
// stores online on iFood; any other answer or a timeout turns them offline.
import { parseEvents, type IfoodConfig, type IfoodEvent } from "./ifood.ts";

/**
 * Null when the call is not iFood's presence check. Otherwise the answer's body: none in the portal's
 * "por aplicativo" mode (the 202 alone keeps every store online); in "por merchant" mode, the listed
 * merchants this platform serves (IFOOD_MERCHANTS), since stores left out of the answer go offline.
 */
export function keepAlive(payload: unknown, config: IfoodConfig): { merchantIds?: string[] } | null {
  const event = payload as { code?: unknown; fullCode?: unknown; merchantIds?: unknown } | null;
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  if (event.code !== "KEEPALIVE" && event.fullCode !== "KEEPALIVE") return null;
  if (!Array.isArray(event.merchantIds)) return {};
  const ours = new Set([...config.merchants.values()].map(merchant => merchant.toLowerCase()));
  return { merchantIds: event.merchantIds.filter((id): id is string => typeof id === "string" && ours.has(id.toLowerCase())) };
}

const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");

/** Same length and content, without stopping at the first difference. */
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * HMAC-SHA256 of the raw body with the app's client secret. Written as hex by iFood; base64 of the
 * same HMAC is accepted too (and an optional "sha256=" prefix), since only the bytes matter.
 */
export async function validSignature(body: Uint8Array<ArrayBuffer>, signature: string | null, secret: string): Promise<boolean> {
  const given = signature?.trim().replace(/^sha256=/i, "");
  if (!given || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, body));
  return sameText(given.toLowerCase(), hex(mac)) || sameText(given, btoa(String.fromCharCode(...mac)));
}

/** The call's events (one object, or a list), each with the RpmDelivery store it belongs to. */
export function webhookEvents(payload: unknown, config: IfoodConfig): { store: string; merchant: string; events: IfoodEvent[] }[] {
  const events = parseEvents(Array.isArray(payload) ? payload : [payload]);
  const byMerchant = new Map<string, string>();
  for (const [store, merchant] of config.merchants) byMerchant.set(merchant.toLowerCase(), store);
  const groups = new Map<string, { store: string; merchant: string; events: IfoodEvent[] }>();
  for (const event of events) {
    const merchant = event.merchantId?.toLowerCase();
    const store = merchant ? byMerchant.get(merchant) : undefined;
    if (!merchant || !store) continue; // Another app's or an unlinked store's: nothing to do here.
    const group = groups.get(store) ?? { store, merchant, events: [] };
    group.events.push(event);
    groups.set(store, group);
  }
  return [...groups.values()];
}
