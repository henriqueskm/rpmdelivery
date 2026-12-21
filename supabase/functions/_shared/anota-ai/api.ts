// Anota AI (Portal de Integração, integracao.anota.ai): the partner's configuration, the addresses,
// the OAuth token answer, the store's link and the webhook's token. Pure and dependency-free (Web
// Crypto only), so the unit tests import it. Nothing here logs a token or a key.
//
// Docs (login at integracao.anota.ai → Documentação): API de autenticação OAuth, API Integration
// Partner (linkpage-by-token), Webhooks de pedidos, API de Pedidos v2, Headers HTTP (User-Agent).

export type AnotaConfig = {
  /** CLIENT ID and CLIENT SECRET of the partner, from the portal's profile. */
  clientId: string;
  clientSecret: string;
  /** Our webhook, as Anota AI calls it (the same function for the three events). */
  webhookUrl: string;
};

export const GATEWAY = "https://gateway-partners.anota.ai";
export const TOKEN_URL = `${GATEWAY}/integ/integ-oauth-api/oauth-client/token`;
export const LINK_URL = `${GATEWAY}/integ/integ-public-core/v2/integration-partner/linkpage-by-token`;
export const ORDERS_BASE = `${GATEWAY}/api-old/partnerauth/v2`;
/** Anota AI asks every caller to name itself (the WAF treats anonymous traffic as suspicious). */
export const USER_AGENT = "rpmdelivery-anota-ai/1.0 (production; deno)";

/** ANOTA_AI_CLIENT_ID, ANOTA_AI_CLIENT_SECRET and SUPABASE_URL. Null while they are not set. */
export function readAnotaConfig(get: (name: string) => string | undefined): AnotaConfig | null {
  const clientId = get("ANOTA_AI_CLIENT_ID")?.trim();
  const clientSecret = get("ANOTA_AI_CLIENT_SECRET")?.trim();
  const supabaseUrl = get("SUPABASE_URL")?.trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !supabaseUrl) return null;
  return { clientId, clientSecret, webhookUrl: `${supabaseUrl}/functions/v1/anota-ai-webhook` };
}

/** POST /oauth-client/token, as a form (client_credentials). */
export function tokenRequest(config: AnotaConfig): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId,
      client_secret: config.clientSecret }).toString(),
  };
}

export type PartnerToken = { accessToken: string; expiresAt: number };

/** { accessToken, tokenType, expiresIn } → the token and when to stop using it (a minute early). */
export function parseTokenAnswer(payload: unknown, now: number): PartnerToken | null {
  const p = (payload ?? {}) as { accessToken?: unknown; expiresIn?: unknown };
  if (typeof p.accessToken !== "string" || p.accessToken.length < 20 || p.accessToken.length > 8192) return null;
  const seconds = typeof p.expiresIn === "number" && p.expiresIn > 120 ? Math.min(p.expiresIn, 86_400) : 3600;
  return { accessToken: p.accessToken, expiresAt: now + (seconds - 60) * 1000 };
}

const base64url = (bytes: Uint8Array) => {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** The token Anota AI sends back on each of the store's webhooks (32 random bytes → 43 chars). */
export const newWebhookToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Compares two tokens in constant time. False when either is missing. */
export function sameToken(received: string | null | undefined, expected: string | null | undefined): boolean {
  if (!received || !expected) return false;
  const a = new TextEncoder().encode(received), b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * What the link keeps apart (integration_connect's secret): the token Anota AI sends on the store's
 * webhooks, and the store's page id (x-page-id) for the calls that finalize its orders.
 */
export type AnotaSecret = { webhookToken: string; pageId: string | null };
export function readSecret(payload: unknown): AnotaSecret | null {
  const p = (payload ?? {}) as { webhookToken?: unknown; pageId?: unknown };
  if (typeof p.webhookToken !== "string" || p.webhookToken.length < 32) return null;
  return { webhookToken: p.webhookToken, pageId: typeof p.pageId === "string" && p.pageId ? p.pageId : null };
}

/** Anota AI's ids of stores (pages) and orders are MongoDB ids; anything else is refused. */
const PAGE_ID = /^[A-Za-z0-9_-]{6,64}$/;
const PAGE_TOKEN = /^[\x21-\x7e]{16,4096}$/;

/** finalize: tell Anota AI when the order is delivered (off when the store's PDV closes its orders). */
export type ConnectInput = { restaurantId: string; pageId: string; pageToken: string; finalize: boolean };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Integrações page's form: the store, its "ID da loja", its "Chave de integração" and finalize. */
export function readConnectBody(body: unknown): ConnectInput | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const restaurantId = typeof b.restaurantId === "string" && UUID.test(b.restaurantId) ? b.restaurantId : null;
  const pageId = typeof b.pageId === "string" ? b.pageId.trim() : "";
  const pageToken = typeof b.pageToken === "string" ? b.pageToken.trim() : "";
  if (!restaurantId || !PAGE_ID.test(pageId) || !PAGE_TOKEN.test(pageToken)) return null;
  return { restaurantId, pageId, pageToken, finalize: b.finalize !== false };
}

/**
 * The store's page id inside its key, when the key is a JWT (the portal's store token carries it as
 * idpage). Null when it is not one: the store's "ID da loja" is then taken as typed.
 */
export function pageIdInToken(pageToken: string): string | null {
  const parts = pageToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parts[1].length / 4) * 4, "="));
    const claims = JSON.parse(json) as { idpage?: unknown };
    return typeof claims.idpage === "string" && PAGE_ID.test(claims.idpage) ? claims.idpage : null;
  } catch { return null; }
}

/**
 * linkpage-by-token's body: the store's key, our id for it (the RpmDelivery store) and the three
 * webhooks, each to our function with the event in the query, and the token Anota AI sends back.
 */
export function linkBody(config: AnotaConfig, input: ConnectInput, webhookToken: string) {
  const hook = (event: string) => ({ url: `${config.webhookUrl}?event=${event}`, method: "POST" });
  return {
    pageToken: input.pageToken,
    externalId: input.restaurantId,
    externalToken: webhookToken,
    active: true,
    orderAccept: hook("accept"),
    orderUpdated: hook("update"),
    orderCancel: hook("cancel"),
  };
}

/** linkpage-by-token answers business errors with 200 and success: false. */
export function linkAccepted(status: number, payload: unknown): boolean {
  return status >= 200 && status < 300 && (payload as { success?: unknown } | null)?.success === true;
}
