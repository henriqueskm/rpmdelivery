// Open Delivery Logístico, the way back: the delivery's progress for the orders Saipos and Suitable
// brought, from the common outbox (private.integration_order_actions, _shared/integrations/outbox.ts).
// POST { routeId } (the courier's app, through dispatch-notifications) or { restaurantId } (the store's
// panel, every minute) with the user's JWT; deployed WITH the Supabase JWT check.
// Each step becomes one signed event (X-App-Signature: HMAC-SHA256 of the body with the store's client
// secret) to the system's tracking URL. The answer carries only counts.
import {
  classifyEventResponse,
  eventBody,
  eventFor,
  eventRequest,
  eventUrlFor,
  parseOrderInfo,
  refusalReason,
  type IntegrationAction,
  type Provider,
} from "../_shared/open-delivery.ts";
import { drainOutbox, readOutboxBody, type ActionResult, type ClaimedIntegrationAction, type OutboxCounts,
  type ServiceCall } from "../_shared/integrations/outbox.ts";
import { logEvent } from "../_shared/integrations/link.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

const SYSTEMS: Provider[] = ["SAIPOS", "SUITABLE"];

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !serviceKey) return reply(503, { error: "OPEN_DELIVERY_NOT_CONFIGURED" });
  const appId = runtime.env.get("OPEN_DELIVERY_APP_ID")?.trim() || "RpmDelivery";

  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  if (typeof user?.id !== "string") return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const scope = readOutboxBody(await request.json().catch(() => null));
  if (!scope) return reply(400, { error: "RPM_OUTBOX_FIELDS" });

  const service: ServiceCall = async (name, args) => {
    const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };
  const secrets = new Map<string, string | null>();
  const clientSecret = async (integrationId: string) => {
    if (!secrets.has(integrationId)) {
      const answer = await service("integration_get_secret", { p_integration_id: integrationId });
      const value = (answer.payload as { clientSecret?: unknown } | null)?.clientSecret;
      secrets.set(integrationId, answer.ok && typeof value === "string" ? value : null);
    }
    return secrets.get(integrationId) ?? null;
  };

  // When the order was placed and the store's promise, for the event's ETA. Null when unreadable:
  // the ETA then counts from the event.
  const orderTiming = async (orderId: string) => {
    const response = await fetch(`${baseUrl}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&select=ordered_at,created_at,promised_minutes`,
      { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } }).catch(() => null);
    const rows = response?.ok ? await response.json().catch(() => null) : null;
    const row = Array.isArray(rows) ? rows[0] as { ordered_at?: unknown; created_at?: unknown; promised_minutes?: unknown } : null;
    if (!row) return null;
    const orderedAt = typeof row.ordered_at === "string" ? row.ordered_at : typeof row.created_at === "string" ? row.created_at : null;
    return { orderedAt, promisedMinutes: typeof row.promised_minutes === "number" ? row.promised_minutes : null };
  };

  const send = (provider: Provider) => async (item: ClaimedIntegrationAction): Promise<ActionResult> => {
    const url = eventUrlFor(provider, runtime.env.get(`OPEN_DELIVERY_${provider}_BASE_URL`));
    if (!url) return { outcome: "SKIPPED", error: "NO_EVENT_URL" };
    const found = await service("open_delivery_order", { p_integration_id: item.integrationId, p_delivery_id: item.deliveryId });
    if (!found.ok) return { outcome: "RETRY", error: "ORDER_LOOKUP" };
    const info = parseOrderInfo(found.payload);
    if (!info) return { outcome: "SKIPPED", error: "ORDER_NOT_FOUND" };
    const secret = await clientSecret(item.integrationId);
    if (!secret) return { outcome: "FAILED", error: "NO_CLIENT_SECRET" };

    const plan = eventFor(item.action as IntegrationAction, info.dispatched);
    const timing = await orderTiming(info.orderId);
    const courier = item.courier ?? (info.courier ? { id: info.courier.id, name: info.courier.name, phone: null } : null);
    const body = eventBody({
      type: plan.type, at: item.at, deliveryId: info.deliveryId, orderId: info.externalOrderId, displayId: info.displayId,
      merchant: { id: info.merchantId, name: info.storeName }, customerName: info.customerName,
      message: plan.message, rejection: plan.rejection,
      courier: plan.type === "ACCEPTED" || plan.type === "DELIVERY_ONGOING"
        ? courier && { id: courier.id, name: courier.name ?? "Entregador", phone: courier.phone }
        : courier && { id: courier.id, name: courier.name ?? "Entregador" },
      timing,
    });
    const { url: target, init } = await eventRequest(url, appId, info.merchantId, body, secret);
    let status = 0;
    let reason: string | null = null;
    try {
      const response = await fetch(target, { ...init, signal: AbortSignal.timeout(10_000) });
      status = response.status;
      if (response.ok) await response.body?.cancel();
      else reason = refusalReason((await response.text().catch(() => "")).slice(0, 2_000));
    } catch { status = 0; }
    const outcome = classifyEventResponse(status);
    // The other side's own words go with the code, so a refusal can be understood from the log.
    const error = outcome === "SENT" ? null : `HTTP_${status || "TIMEOUT"}${reason ? ` ${reason}` : ""}`;
    await logEvent(service, { provider, direction: "OUT", eventType: plan.type,
      status: outcome === "SENT" ? "PROCESSED" : "FAILED", integrationId: item.integrationId,
      externalOrderId: info.externalOrderId, orderId: info.orderId, httpStatus: status || null,
      error }).catch(() => null);
    return outcome === "SENT" ? { outcome } : { outcome, error: error ?? undefined };
  };

  const counts: OutboxCounts = { sent: 0, skipped: 0, retry: 0, failed: 0 };
  for (const provider of SYSTEMS) {
    try {
      const done = await drainOutbox(provider, { userId: user.id, ...scope }, service, send(provider));
      for (const key of Object.keys(counts) as (keyof OutboxCounts)[]) counts[key] += done[key];
    } catch (error) {
      const code = error instanceof Error ? error.message : "RPM_OUTBOX_FAILED";
      if (code === "RPM_STORE_NOT_FOUND" || code === "RPM_ROUTE_NOT_FOUND") return reply(404, { error: code });
      console.error("open-delivery-outbox", provider, code);
      return reply(503, { error: "RPM_OUTBOX_FAILED", ...counts });
    }
  }
  console.log("open-delivery-outbox", JSON.stringify(counts));
  return reply(200, counts);
});
