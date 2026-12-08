// The delivery's progress for orders that came from Cardápio Web (the integrations outbox,
// CARDAPIO_WEB steps): the courier, out for delivery, delivered. Called with the user's JWT:
//   - by dispatch-notifications, with { routeId }, when the courier's app reports (route started,
//     each stop, every 30 s on the street);
//   - by the store's panel, with { restaurantId }, every minute while it is open (the backstop).
// claim_integration_actions checks that the user may act on that route or store. Answers counts only.
import { readCwConfig } from "../_shared/cardapio-web/api.ts";
import { cwSession } from "../_shared/cardapio-web/client.ts";
import { CORS, env, reply, runtime, serviceCall, signedInUser } from "../_shared/cardapio-web/runtime.ts";
import { cwSender } from "../_shared/cardapio-web/send.ts";
import { drainOutbox, readOutboxBody } from "../_shared/integrations/outbox.ts";

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readCwConfig(env);
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "CARDAPIO_WEB_NOT_CONFIGURED" });
  const userId = await signedInUser(request, baseUrl, serviceKey);
  if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const scope = readOutboxBody(await request.json().catch(() => null));
  if (!scope) return reply(400, { error: "RPM_OUTBOX_FIELDS" });

  const service = serviceCall(baseUrl, serviceKey);
  const send = cwSender({ config, service, session: (id) => cwSession(config, service, id),
    today: () => new Date().toISOString().slice(0, 10) });
  try {
    const counts = await drainOutbox("CARDAPIO_WEB", { userId, ...scope }, service, send);
    if (counts.sent || counts.retry || counts.failed) console.log("cardapio-web-outbox", JSON.stringify(counts));
    return reply(200, counts);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "RPM_STORE_NOT_FOUND" || message === "RPM_ROUTE_NOT_FOUND") return reply(404, { error: message });
    return reply(500, { error: "RPM_OUTBOX_FAILED" });
  }
});
