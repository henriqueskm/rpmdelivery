// The delivery's end, back to Anota AI, for orders that came from it (the integrations outbox,
// ANOTA_AI steps): a delivered order is finalized there (check 3). Anota AI has no API for the
// courier or the trip, so the other steps are skipped. Called with the user's JWT:
//   - by dispatch-notifications, with { routeId }, when the courier's app reports;
//   - by the store's panel, with { restaurantId }, every minute while it is open. Then it also reads
//     the store's open orders in Anota AI (at most once per 45 s per store) and brings in any whose
//     webhook never arrived (Anota AI drops a webhook after 5 failed tries).
// claim_integration_actions checks that the user may act on that route or store, and the store's
// links are read as that user. Answers counts only.
import { readIfoodConfig } from "../_shared/ifood.ts";
import { readAnotaConfig } from "../_shared/anota-ai/api.ts";
import { anotaSession } from "../_shared/anota-ai/client.ts";
import { readMissedOrders, storeLink } from "../_shared/anota-ai/poll.ts";
import { CORS, env, reply, runtime, serviceCall, signedInUser } from "../_shared/anota-ai/runtime.ts";
import { anotaSender } from "../_shared/anota-ai/send.ts";
import { drainOutbox, readOutboxBody } from "../_shared/integrations/outbox.ts";

/** get_store_integrations as the user (it checks the user belongs to the store). Null on any error. */
async function storeIntegrations(baseUrl: string, serviceKey: string, jwt: string, restaurantId: string) {
  const response = await fetch(`${baseUrl}/rest/v1/rpc/get_store_integrations`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${jwt}`, "content-type": "application/json" },
    body: JSON.stringify({ p_restaurant_id: restaurantId }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  return response?.ok ? await response.json().catch(() => null) : (await response?.body?.cancel(), null);
}

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readAnotaConfig(env);
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "ANOTA_AI_NOT_CONFIGURED" });
  const userId = await signedInUser(request, baseUrl, serviceKey);
  if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const scope = readOutboxBody(await request.json().catch(() => null));
  if (!scope) return reply(400, { error: "RPM_OUTBOX_FIELDS" });

  const service = serviceCall(baseUrl, serviceKey);
  const session = anotaSession(config, service);
  try {
    const counts = await drainOutbox("ANOTA_AI", { userId, ...scope }, service, anotaSender({ service, session }));
    let polled = { read: 0, imported: 0 };
    if (scope.restaurantId) {
      const jwt = request.headers.get("authorization")!.replace(/^Bearer\s+/i, "");
      const link = await storeLink(service, await storeIntegrations(baseUrl, serviceKey, jwt, scope.restaurantId));
      if (link?.restaurantId === scope.restaurantId) {
        const ifood = readIfoodConfig(env);
        polled = await readMissedOrders({ service, session,
          ifoodDirect: (id) => ifood?.merchants.has(id.toLowerCase()) ?? false }, link).catch(() => polled);
      }
    }
    if (counts.sent || counts.retry || counts.failed || polled.read) console.log("anota-ai-outbox", JSON.stringify({ ...counts, ...polled }));
    return reply(200, { ...counts, ...polled });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "RPM_STORE_NOT_FOUND" || message === "RPM_ROUTE_NOT_FOUND") return reply(404, { error: message });
    return reply(500, { error: "RPM_OUTBOX_FAILED" });
  }
});
