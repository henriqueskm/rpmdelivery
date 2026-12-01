// The iFood token and authorized calls, shared by the Edge Functions ifood-sync and ifood-delivery-code.
import { TOKEN_URL, parseToken, tokenRequest, type IfoodConfig } from "./ifood.ts";

const TIMEOUT = 10_000;

// The token lives as long as this instance (about 6 h at iFood; renewed 5 min early or after a 401).
let cached: { token: string; expiresAt: number } | null = null;

async function ifoodToken(config: IfoodConfig, renew = false): Promise<string | null> {
  if (!renew && cached && cached.expiresAt > Date.now()) return cached.token;
  cached = null;
  const response = await fetch(TOKEN_URL, { ...tokenRequest(config), signal: AbortSignal.timeout(TIMEOUT) });
  cached = response.ok ? parseToken(await response.json().catch(() => null), Date.now()) : null;
  if (!response.ok) await response.body?.cancel();
  return cached?.token ?? null;
}

/** An iFood call with the token; one renewal and retry on 401. Throws when the network fails. */
export async function ifood(config: IfoodConfig, url: string, init: RequestInit = {}): Promise<Response> {
  for (const renew of [false, true]) {
    const token = await ifoodToken(config, renew);
    if (!token) return new Response(null, { status: 401 });
    const response = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.status !== 401 || renew) return response;
    await response.body?.cancel();
  }
  throw new Error("unreachable");
}
