// Links a store to Anota AI, from the Integrações page. POST { restaurantId, pageId, pageToken, finalize }
// with the user's JWT (deployed WITH the Supabase JWT check); only an owner or manager of the store
// (integration_connect checks it). pageId is the store's "ID da loja" and pageToken its "Chave de
// integração", both from the store's Anota AI admin (Configuração Geral → Integrações).
//
// 1. The link is saved PENDING with a new webhook token (kept apart: only the functions read it).
// 2. linkpage-by-token tells Anota AI to send the store's orders to anota-ai-webhook with that token.
// 3. Accepted: the link turns ACTIVE. Refused: it stays PENDING and the store may try again.
// The key is not kept: Anota AI wants it only to link. Nothing is logged or answered but the outcome.
import { LINK_URL, linkAccepted, linkBody, newWebhookToken, pageIdInToken, readAnotaConfig, readConnectBody,
  type ConnectInput } from "../_shared/anota-ai/api.ts";
import { anotaSession, AnotaCredentialsRefused } from "../_shared/anota-ai/client.ts";
import { CORS, env, reply, runtime, serviceCall, signedInUser } from "../_shared/anota-ai/runtime.ts";
import type { ServiceCall } from "../_shared/integrations/outbox.ts";

const ERRORS: Record<string, number> = { RPM_MANAGER_REQUIRED: 403, RPM_INTEGRATION_TAKEN: 409, RPM_INTEGRATION_FIELDS: 400 };

async function connect(service: ServiceCall, userId: string, input: ConnectInput, status: "PENDING" | "ACTIVE",
  secret?: Record<string, unknown>) {
  return service("integration_connect", {
    p_user_id: userId, p_restaurant_id: input.restaurantId, p_provider: "ANOTA_AI",
    p_external_account_id: input.pageId, p_settings: { statusSync: input.finalize },
    p_secret: secret ?? null, p_status: status,
  });
}

const failure = (payload: unknown) => {
  const message = (payload as { message?: unknown } | null)?.message;
  const code = typeof message === "string" && message in ERRORS ? message : "RPM_INTEGRATION_FAILED";
  return reply(ERRORS[code] ?? 503, { error: code });
};

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readAnotaConfig(env);
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "ANOTA_AI_NOT_CONFIGURED" });
  const userId = await signedInUser(request, baseUrl, serviceKey);
  if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const input = readConnectBody(await request.json().catch(() => null));
  if (!input) return reply(400, { error: "RPM_INTEGRATION_FIELDS" });
  // When the key carries the store's id, the two must be the same store.
  const inKey = pageIdInToken(input.pageToken);
  if (inKey && inKey !== input.pageId) return reply(400, { error: "ANOTA_AI_PAGE_MISMATCH" });

  const service = serviceCall(baseUrl, serviceKey);
  const webhookToken = newWebhookToken();
  const saved = await connect(service, userId, input, "PENDING", { webhookToken, pageId: input.pageId });
  if (!saved.ok) {
    console.warn("anota-ai-connect", "NOT_SAVED");
    return failure(saved.payload);
  }

  let answer: { status: number; payload: unknown };
  try {
    const response = await anotaSession(config, service).call({ method: "POST", url: LINK_URL,
      body: linkBody(config, input, webhookToken) });
    answer = { status: response.status, payload: await response.json().catch(() => null) };
  } catch (error) {
    const refused = error instanceof AnotaCredentialsRefused;
    console.warn("anota-ai-connect", refused ? "PARTNER_REFUSED" : "UNREACHABLE");
    return reply(refused ? 503 : 502, { error: refused ? "ANOTA_AI_NOT_CONFIGURED" : "ANOTA_AI_UNREACHABLE" });
  }
  if (!linkAccepted(answer.status, answer.payload)) {
    console.warn("anota-ai-connect", "LINK_REFUSED", answer.status);
    return reply(422, { error: answer.status === 429 ? "ANOTA_AI_BUSY" : "ANOTA_AI_LINK_REFUSED" });
  }

  const active = await connect(service, userId, input, "ACTIVE");
  if (!active.ok) {
    console.warn("anota-ai-connect", "NOT_ACTIVATED");
    return failure(active.payload);
  }
  console.log("anota-ai-connect", "CONNECTED");
  return reply(200, { ok: true, status: "ACTIVE" });
});
