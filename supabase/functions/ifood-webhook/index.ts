// POST from iFood itself (the webhook set in the iFood developer portal), one event per call, signed
// with the app's client secret. Deployed without the Supabase JWT check (iFood has none): the
// signature is the check. Brings new own-delivery orders in, cancels a waiting order iFood cancelled
// and records "the customer's code is needed", on behalf of the store's owner (ifood_webhook_actor),
// within seconds and with no panel open. The panel's read every 30 s (ifood-sync) stays as the
// backstop; both meet on the order's iFood id, so nothing is brought twice.
// Answers (iFood's contract): 202 done or nothing to do, and to the KEEPALIVE every 30 s (only a 202
// keeps the stores online on iFood); 401 bad signature; 503 something to try again (iFood resends).
// Nothing personal is logged or answered: only counts.
import { orderUrl, readIfoodConfig } from "../_shared/ifood.ts";
import { ifood } from "../_shared/ifood-client.ts";
import { emptyIntake, externalIdList, takeEvents } from "../_shared/ifood-intake.ts";
import { keepAlive, validSignature, webhookEvents } from "../_shared/ifood-webhook.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

runtime.serve(async (request) => {
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const config = readIfoodConfig((name) => runtime.env.get(name));
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "IFOOD_NOT_CONFIGURED" });

  const body = new Uint8Array(await request.arrayBuffer());
  if (!(await validSignature(body, request.headers.get("x-ifood-signature"), config.clientSecret))) {
    console.warn("ifood-webhook: invalid signature");
    return reply(401, { error: "IFOOD_SIGNATURE" });
  }
  let payload: unknown = null;
  try { payload = JSON.parse(new TextDecoder().decode(body)); } catch { /* answered below */ }
  if (payload === null || typeof payload !== "object") return reply(400, { error: "IFOOD_EVENT_FIELDS" });
  // Presence, answered at once and not logged (it comes every 30 s).
  const presence = keepAlive(payload, config);
  if (presence) return presence.merchantIds ? reply(202, presence) : new Response(null, { status: 202 });

  const service = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };
  const rpc = (name: string, args: Record<string, unknown>) =>
    service(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

  const counts = { events: 0, stores: 0, ...emptyIntake() };
  let again = false;
  for (const { store, merchant, events } of webhookEvents(payload, config)) {
    counts.events += events.length;
    const actor = await rpc("ifood_webhook_actor", { p_restaurant_id: store });
    if (!actor.ok) { again = true; continue; }
    // An inactive store, or one with no owner or manager: nobody to bring the order for.
    if (typeof actor.payload !== "string") continue;
    counts.stores += 1;
    const taken = await takeEvents(events, merchant, {
      known: async (ids) => {
        const found = await service(`orders?select=id,external_id&restaurant_id=eq.${store}&source=eq.IFOOD&external_id=in.(${externalIdList(ids)})`);
        if (!found.ok || !Array.isArray(found.payload)) return null;
        return new Map((found.payload as { id: string; external_id: string }[]).map(row => [row.external_id, row.id]));
      },
      importOrder: (order) => rpc("ifood_import_order", { p_user_id: actor.payload, p_restaurant_id: store, p_order: order }),
      cancelOrder: (id) => rpc("ifood_cancel_order", { p_user_id: actor.payload, p_restaurant_id: store, p_order_id: id }),
      markCodeRequested: (ids) => rpc("mark_ifood_code_requested", { p_user_id: actor.payload, p_restaurant_id: store, p_order_ids: ids }),
      fetchOrder: (id) => ifood(config, orderUrl(id)),
    });
    for (const [key, value] of Object.entries(taken.counts)) counts[key as keyof typeof taken.counts] += value;
    if (taken.error || taken.keep.size) again = true;
  }
  console.log("ifood-webhook", JSON.stringify(counts));
  return again ? reply(503, { error: "IFOOD_RETRY", ...counts }) : reply(202, counts);
});
