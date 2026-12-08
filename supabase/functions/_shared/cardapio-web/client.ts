// Calls to Cardápio Web for one store's link, with its token: kept in the link's secret, renewed
// before it ends (2 h) or after a 401, and saved back (integration_set_secret). Shared by the
// Edge Functions cardapio-web-webhook, cardapio-web-outbox and cardapio-web-drivers. No token,
// payload or personal data is logged.
import type { ServiceCall } from "../integrations/outbox.ts";
import { readSecret, refreshExchange, parseTokenAnswer, tokenUrl, type CwConfig, type CwSecret } from "./api.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The token cannot be renewed (the app was uninstalled, or the owner authorized again elsewhere). */
export class CwAuthLost extends Error {
  constructor() { super("CW_AUTH_LOST"); }
}

export type CwSession = {
  /** A call with the token; one renewal and retry on 401. Throws CwAuthLost, or on a network failure. */
  call(method: "GET" | "PUT" | "POST", path: string, body?: Record<string, unknown>): Promise<Response>;
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function cwSession(config: CwConfig, service: ServiceCall, integrationId: string,
  options: { fetcher?: Fetcher; timeoutMs?: number; now?: () => number } = {}): CwSession {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const now = options.now ?? Date.now;
  let secret: CwSecret | null = null;

  const load = async () => {
    const answer = await service("integration_get_secret", { p_integration_id: integrationId });
    if (!answer.ok) throw new Error("RPM_SECRET_READ_FAILED");
    return readSecret(answer.payload);
  };

  const renew = async (): Promise<CwSecret> => {
    const used = secret?.refreshToken ?? null;
    if (used) {
      const response = await fetcher(tokenUrl(config), { ...refreshExchange(config, used), signal: AbortSignal.timeout(timeoutMs) });
      const fresh = response.ok ? parseTokenAnswer(await response.json().catch(() => null), now(), used) : null;
      if (!response.ok) await response.body?.cancel();
      if (fresh) {
        await service("integration_set_secret", { p_integration_id: integrationId, p_secret: fresh });
        return fresh;
      }
      if (response.status === 429 || response.status >= 500) throw new Error(`CW_TOKEN_${response.status}`);
    }
    // Refused: another call may have renewed it a moment ago (a refresh token is used once).
    await wait(1000);
    const stored = await load();
    if (stored && stored.refreshToken !== used && stored.expiresAt > now()) return stored;
    throw new CwAuthLost();
  };

  const token = async (force: boolean) => {
    if (!secret) secret = await load();
    if (!secret) throw new CwAuthLost();
    if (force || secret.expiresAt <= now()) secret = await renew();
    return secret.accessToken;
  };

  return {
    async call(method, path, body) {
      for (const force of [false, true]) {
        const response = await fetcher(`${config.apiBase}${path}`, {
          method,
          headers: { authorization: `Bearer ${await token(force)}`, accept: "application/json",
            ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status !== 401 || force) return response;
        await response.body?.cancel();
      }
      throw new CwAuthLost();
    },
  };
}

/**
 * The store is told once a day that Cardápio Web stopped answering its token (the panel's
 * Integrações alert): reconnect, or the app was uninstalled there.
 */
export async function reportAuthLost(service: ServiceCall, integrationId: string, today: string) {
  await service("integration_log_event", {
    p_provider: "CARDAPIO_WEB", p_direction: "OUT", p_event_type: "AUTH_LOST", p_status: "ATTENTION",
    p_integration_id: integrationId, p_external_event_id: `auth-lost:${integrationId}:${today}`,
    p_error: "CW_AUTH_LOST",
  }).catch(() => null);
}
