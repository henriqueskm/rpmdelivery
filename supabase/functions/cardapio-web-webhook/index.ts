// POST from Cardápio Web itself (the app's webhook_url), one order event per call, with the app's
// X-Webhook-Token. Deployed without the Supabase JWT check (Cardápio Web has none): the token is the
// check. Brings the store's delivery orders in as soon as the store accepts them, and cancels a
// waiting order Cardápio Web cancelled (handleEvent says which answer goes back, and why).
// Nothing personal is logged or answered: only the outcome.
import { readIfoodConfig } from "../_shared/ifood.ts";
import { findPoint, searchTime } from "../_shared/geocoding/mapbox.ts";
import { readCwConfig, sameToken } from "../_shared/cardapio-web/api.ts";
import { cwSession } from "../_shared/cardapio-web/client.ts";
import { parseEvent } from "../_shared/cardapio-web/order.ts";
import { env, reply, runtime, serviceCall } from "../_shared/cardapio-web/runtime.ts";
import { handleEvent } from "../_shared/cardapio-web/webhook.ts";

runtime.serve(async (request) => {
  const started = Date.now();
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readCwConfig(env);
  if (!baseUrl || !serviceKey || !config?.webhookToken) return reply(503, { error: "CARDAPIO_WEB_NOT_CONFIGURED" });
  if (!sameToken(request.headers.get("x-webhook-token"), config.webhookToken)) {
    console.warn("cardapio-web-webhook: invalid token");
    return reply(401, { error: "CARDAPIO_WEB_TOKEN" });
  }

  const event = parseEvent(await request.json().catch(() => null));
  // Not an order event we can read: a retry would bring the same body, so it is answered 200.
  if (!event) return reply(200, { ok: true, outcome: "UNREADABLE" });

  const service = serviceCall(baseUrl, serviceKey);
  const ifood = readIfoodConfig(env);
  // Same token as the panel's address search (Vercel). Without it, orders with no point come in as before.
  const mapToken = env("MAPBOX_ACCESS_TOKEN")?.trim();
  const answer = await handleEvent(event, {
    service,
    // Within Cardápio Web's 5 s: the order is read in at most 3 s.
    session: (integrationId) => cwSession(config, service, integrationId, { timeoutMs: 3000 }),
    ifoodDirect: (restaurantId) => ifood?.merchants.has(restaurantId.toLowerCase()) ?? false,
    today: () => new Date().toISOString().slice(0, 10),
    locate: mapToken ? (place) => findPoint(place, { token: mapToken, timeoutMs: searchTime(Date.now() - started) }) : undefined,
  }).catch(() => ({ status: 500 as const, body: { ok: false, outcome: "ERROR" } }));
  console.log("cardapio-web-webhook", event.eventType, answer.body.outcome);
  return reply(answer.status, answer.body);
});
