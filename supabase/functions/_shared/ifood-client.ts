// The iFood token and authorized calls, shared by the Edge Functions ifood-sync and ifood-delivery-code.
import { TOKEN_URL, backoffMs, parseToken, tokenRequest, type IfoodConfig } from "./ifood.ts";

const TIMEOUT = 10_000;

// The token lives as long as this instance (about 6 h at iFood; renewed 5 min early or after a 401).
let cached: { token: string; expiresAt: number } | null = null;

// After a 429 this instance leaves iFood alone until pausedUntil (Retry-After, else a growing wait).
let pausedUntil = 0;
let streak = 0;

/** Milliseconds left before this instance may call iFood again (0: free to call). */
export const ifoodPausedFor = (now = Date.now()) => Math.max(pausedUntil - now, 0);

/** Every iFood answer passes here: a 429 starts or stretches the pause, anything else ends the streak. */
function heed(response: Response) {
  if (response.status !== 429) { streak = 0; return; }
  streak += 1;
  const now = Date.now();
  pausedUntil = now + backoffMs(response.headers.get("retry-after"), streak, now);
}

async function ifoodToken(config: IfoodConfig, renew = false): Promise<string | Response> {
  if (!renew && cached && cached.expiresAt > Date.now()) return cached.token;
  cached = null;
  const response = await fetch(TOKEN_URL, { ...tokenRequest(config), signal: AbortSignal.timeout(TIMEOUT) });
  heed(response);
  cached = response.ok ? parseToken(await response.json().catch(() => null), Date.now()) : null;
  if (!response.ok) await response.body?.cancel();
  if (cached) return cached.token;
  return new Response(null, { status: response.status === 429 ? 429 : 401 });
}

/**
 * An iFood call with the token; one renewal and retry on 401. While paused after a 429 it answers 429
 * itself, without calling iFood. Throws when the network fails.
 */
export async function ifood(config: IfoodConfig, url: string, init: RequestInit = {}): Promise<Response> {
  for (const renew of [false, true]) {
    if (ifoodPausedFor()) return new Response(null, { status: 429 });
    const token = await ifoodToken(config, renew);
    if (typeof token !== "string") return token;
    const response = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    heed(response);
    if (response.status !== 401 || renew) return response;
    await response.body?.cancel();
  }
  throw new Error("unreachable");
}
