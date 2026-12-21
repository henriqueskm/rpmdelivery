// Calls to Anota AI's partner gateway with the partner's OAuth token. One token serves every store;
// it lives an hour and the token route takes only 15 calls a minute, so it is kept in the database
// (anota_ai_partner_token, shared by every function instance) and asked again only when it ends or
// Anota AI refuses it (401, once). No token, key or personal data is logged.
import type { ServiceCall } from "../integrations/outbox.ts";
import { parseTokenAnswer, TOKEN_URL, tokenRequest, USER_AGENT, type AnotaConfig, type PartnerToken } from "./api.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Anota AI refused our client id and secret: the partner's credentials are wrong or were changed. */
export class AnotaCredentialsRefused extends Error {
  constructor() { super("ANOTA_AI_CREDENTIALS"); }
}

export type AnotaCall = { method: "GET" | "POST"; url: string; pageId?: string; body?: Record<string, unknown> };

export type AnotaSession = {
  /** One call with the token; a new token and one retry on 401. Throws on a network failure. */
  call(request: AnotaCall): Promise<Response>;
};

export function anotaSession(config: AnotaConfig, service: ServiceCall,
  options: { fetcher?: Fetcher; timeoutMs?: number; now?: () => number } = {}): AnotaSession {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const now = options.now ?? Date.now;
  let token: PartnerToken | null = null;

  const stored = async (): Promise<PartnerToken | null> => {
    const answer = await service("anota_ai_partner_token", {});
    const p = (answer.ok ? answer.payload : null) as { accessToken?: unknown; expiresAt?: unknown } | null;
    const expiresAt = typeof p?.expiresAt === "string" ? Date.parse(p.expiresAt) - 60_000 : NaN;
    return typeof p?.accessToken === "string" && expiresAt > now() ? { accessToken: p.accessToken, expiresAt } : null;
  };

  const fresh = async (): Promise<PartnerToken> => {
    const response = await fetcher(TOKEN_URL, { ...tokenRequest(config), signal: AbortSignal.timeout(timeoutMs) });
    const answer = response.ok ? parseTokenAnswer(await response.json().catch(() => null), now()) : null;
    if (!response.ok) await response.body?.cancel();
    if (!answer) {
      if (response.status === 400 || response.status === 401 || response.status === 403) throw new AnotaCredentialsRefused();
      throw new Error(`ANOTA_AI_TOKEN_${response.status}`);
    }
    await service("anota_ai_save_partner_token",
      { p_access_token: answer.accessToken, p_expires_at: new Date(answer.expiresAt + 60_000).toISOString() }).catch(() => null);
    return answer;
  };

  const current = async (renew: boolean): Promise<string> => {
    if (renew && token) {
      await service("anota_ai_drop_partner_token", { p_access_token: token.accessToken }).catch(() => null);
      token = null;
    }
    if (!token || token.expiresAt <= now()) token = (renew ? null : await stored().catch(() => null)) ?? await fresh();
    return token.accessToken;
  };

  return {
    async call(request) {
      const body = request.body ? JSON.stringify(request.body) : undefined;
      for (const renew of [false, true]) {
        const response = await fetcher(request.url, {
          method: request.method,
          headers: {
            authorization: `Bearer ${await current(renew)}`,
            accept: "application/json",
            "user-agent": USER_AGENT,
            ...(request.pageId ? { "x-page-id": request.pageId } : {}),
            // Anota AI asks for Content-Length on every call, 0 when there is no body.
            ...(body ? { "content-type": "application/json" } : { "content-length": "0" }),
          },
          body: body ?? (request.method === "POST" ? "" : undefined),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status !== 401 || renew) return response;
        await response.body?.cancel();
      }
      throw new Error("ANOTA_AI_UNREACHABLE");
    },
  };
}
