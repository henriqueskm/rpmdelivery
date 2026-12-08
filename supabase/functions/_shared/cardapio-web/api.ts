// Cardápio Web (CW App Store, OAuth 2.0 with PKCE): addresses, the token and identity answers, the
// connection's state and verifier. Pure and dependency-free (Web Crypto only), so the unit tests
// import it. Docs: docs.cardapioweb.com → Autenticação → OAuth; CW App Store → Instalação e
// autorização; API de Pedidos and API de Entregadores. Nothing here logs a token.

export type CwConfig = {
  /** The app's public client id (sent by Cardápio Web's support after the app is registered). */
  clientId: string;
  /** The X-Webhook-Token Cardápio Web sends with each order event (one per app). */
  webhookToken: string | null;
  /** https://integracao.cardapioweb.com (or the sandbox), the API and the token. */
  apiBase: string;
  /** https://portal.cardapioweb.com/cw-apps (or the sandbox), where the owner authorizes. */
  authorizeUrl: string;
  /** Our callback, exactly as registered with Cardápio Web (cardapio-web-oauth). */
  redirectUri: string;
  /** The panel's address, where the owner lands after connecting. */
  siteUrl: string;
};

const HOSTS = {
  production: { api: "https://integracao.cardapioweb.com", portal: "https://portal.cardapioweb.com/cw-apps" },
  sandbox: { api: "https://integracao.sandbox.cardapioweb.com", portal: "https://portal.sandbox.cardapioweb.com/cw-apps" },
};

/**
 * CARDAPIO_WEB_CLIENT_ID (required), CARDAPIO_WEB_WEBHOOK_TOKEN, CARDAPIO_WEB_ENV ("sandbox" to test;
 * production otherwise), SUPABASE_URL (the callback) and PUBLIC_SITE_URL (the panel, as WhatsApp's
 * links use it). Null when the app is not set up yet.
 */
export function readCwConfig(get: (name: string) => string | undefined): CwConfig | null {
  const clientId = get("CARDAPIO_WEB_CLIENT_ID")?.trim();
  const supabaseUrl = get("SUPABASE_URL")?.trim().replace(/\/+$/, "");
  if (!clientId || !supabaseUrl) return null;
  const hosts = get("CARDAPIO_WEB_ENV")?.trim().toLowerCase() === "sandbox" ? HOSTS.sandbox : HOSTS.production;
  const site = get("PUBLIC_SITE_URL")?.trim().replace(/\/+$/, "") || "https://www.rpmdelivery.com.br";
  return {
    clientId,
    webhookToken: get("CARDAPIO_WEB_WEBHOOK_TOKEN")?.trim() || null,
    apiBase: hosts.api,
    authorizeUrl: hosts.portal,
    redirectUri: `${supabaseUrl}/functions/v1/cardapio-web-oauth`,
    siteUrl: site,
  };
}

const base64url = (bytes: Uint8Array) => {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** An opaque random value (state: 32 bytes → 43 chars; verifier: 48 bytes → 64 chars). */
export function randomToken(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** PKCE S256: Base64URL (no padding) of SHA-256 of the verifier. */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Where the owner's browser goes to authorize. Scopes are the app's, not the URL's. */
export function authorizeLink(config: CwConfig, state: string, challenge: string): string {
  const query = new URLSearchParams({
    client_id: config.clientId, state, redirect_uri: config.redirectUri,
    code_challenge: challenge, code_challenge_method: "S256",
  });
  return `${config.authorizeUrl}?${query}`;
}

export const tokenUrl = (config: CwConfig) => `${config.apiBase}/api/partner/oauth/token`;

/** POST body (form) to trade the callback's code for the tokens. */
export function codeExchange(config: CwConfig, code: string, verifier: string): RequestInit {
  return formPost({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri,
    client_id: config.clientId, code_verifier: verifier });
}

/** POST body (form) to renew the access token (it lasts 2 h). */
export function refreshExchange(config: CwConfig, refreshToken: string): RequestInit {
  return formPost({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: config.clientId });
}

const formPost = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
  body: new URLSearchParams(fields).toString(),
});

/** What is kept in the link's secret (private.store_integration_secrets). */
export type CwSecret = { accessToken: string; refreshToken: string | null; expiresAt: number; scope: string | null };

/**
 * The token answer { access_token, refresh_token, expires_in, scope } → the secret, renewed 5 min
 * before it ends. A refresh that brings no new refresh token keeps the one it used ([previous]).
 */
export function parseTokenAnswer(payload: unknown, now: number, previous: string | null = null): CwSecret | null {
  const p = payload as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown } | null;
  if (typeof p?.access_token !== "string" || !p.access_token || p.access_token.length > 4000) return null;
  const seconds = typeof p.expires_in === "number" && p.expires_in > 0 ? p.expires_in : 7200;
  const refresh = typeof p.refresh_token === "string" && p.refresh_token && p.refresh_token.length <= 4000
    ? p.refresh_token : previous;
  return {
    accessToken: p.access_token,
    refreshToken: refresh,
    expiresAt: now + Math.max(seconds - 300, 60) * 1000,
    scope: typeof p.scope === "string" ? p.scope.slice(0, 300) : null,
  };
}

/** The secret as read back from the database; null when it is not a CW token. */
export function readSecret(value: unknown): CwSecret | null {
  const s = value as Partial<CwSecret> | null;
  if (typeof s?.accessToken !== "string" || !s.accessToken) return null;
  return {
    accessToken: s.accessToken,
    refreshToken: typeof s.refreshToken === "string" && s.refreshToken ? s.refreshToken : null,
    expiresAt: typeof s.expiresAt === "number" ? s.expiresAt : 0,
    scope: typeof s.scope === "string" ? s.scope : null,
  };
}

/** GET /api/partner/v1/identity/context → the store's Cardápio Web id (as text) and name. */
export function parseIdentity(payload: unknown): { companyId: string; companyName: string | null } | null {
  const company = (payload as { company?: { id?: unknown; name?: unknown } } | null)?.company;
  const id = typeof company?.id === "number" || typeof company?.id === "string" ? String(company.id).trim() : "";
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) return null;
  const name = typeof company?.name === "string" && company.name.trim() ? company.name.trim().slice(0, 160) : null;
  return { companyId: id, companyName: name };
}

export const identityUrl = (config: CwConfig) => `${config.apiBase}/api/partner/v1/identity/context`;
export const orderApiUrl = (config: CwConfig, orderId: string) =>
  `${config.apiBase}/api/partner/v1/orders/${encodeURIComponent(orderId)}`;
export const driversUrl = (config: CwConfig, page: number) =>
  `${config.apiBase}/api/partner/v1/drivers?page=${page}&per_page=100&filters%5Bstatus_eq%5D=active`;

/**
 * Where the owner lands after the callback: ?cardapio-web=confirmar&conexao=… (the panel confirms
 * with the same signed-in user, which links the store), or =erro with a short reason.
 */
export function landing(config: CwConfig, outcome: "confirmar" | "erro", detail: string): string {
  const query = new URLSearchParams(outcome === "confirmar"
    ? { "cardapio-web": outcome, conexao: detail } : { "cardapio-web": outcome, motivo: detail });
  return `${config.siteUrl}/integracoes?${query}`;
}

/** The redirect's error (access_denied: not the owner in Cardápio Web) → the reason shown. */
export function callbackError(error: string | null): string {
  if (error === "access_denied") return "SO_PROPRIETARIO";
  return "AUTORIZACAO";
}

/** Constant-time comparison of the webhook's token with ours. */
export function sameToken(given: string | null, expected: string | null): boolean {
  if (!given || !expected) return false;
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
