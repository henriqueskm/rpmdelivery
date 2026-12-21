// POST from Anota AI itself: the three webhooks we gave each store when it linked (orderAccept,
// orderUpdated, orderCancel), told apart by ?event=accept|update|cancel, with that store's token in
// Authorization. Deployed WITHOUT the Supabase JWT check (Anota AI has none): the store's token is the
// check (handleNotification compares it). Brings the store's delivery orders in once the store
// accepts them, and cancels a waiting order Anota AI cancelled. Nothing personal is logged or
// answered: only the outcome.
import { readIfoodConfig } from "../_shared/ifood.ts";
import { parseNotification, readHook } from "../_shared/anota-ai/order.ts";
import { env, reply, runtime, serviceCall } from "../_shared/anota-ai/runtime.ts";
import { handleNotification } from "../_shared/anota-ai/webhook.ts";

runtime.serve(async (request) => {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !serviceKey) return reply(503, { error: "ANOTA_AI_NOT_CONFIGURED" });
  const authorization = request.headers.get("authorization");
  if (!authorization) return reply(401, { ok: false, outcome: "TOKEN" });

  const hook = readHook(new URL(request.url).searchParams.get("event"));
  const notification = hook ? parseNotification(hook, await request.json().catch(() => null)) : null;
  // Not a notification we can read: the next try would bring the same body, so it is answered 200.
  if (!notification) return reply(200, { ok: true, outcome: "UNREADABLE" });

  const ifood = readIfoodConfig(env);
  const answer = await handleNotification(notification, authorization, {
    service: serviceCall(baseUrl, serviceKey),
    ifoodDirect: (restaurantId) => ifood?.merchants.has(restaurantId.toLowerCase()) ?? false,
  }).catch(() => ({ status: 500 as const, body: { ok: false, outcome: "ERROR" } }));
  console.log("anota-ai-webhook", notification.hook, answer.body.outcome);
  return reply(answer.status, answer.body);
});
