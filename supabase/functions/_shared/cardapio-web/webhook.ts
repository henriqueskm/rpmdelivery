// One Cardápio Web order event, end to end (cardapio-web-webhook). Dependency-injected, so the unit
// tests run it with fakes.
//
// Cardápio Web wants a 200 within 5 s; anything else is retried (15 s … 15 min, 15 times) and an
// event that never gets its 200 PAUSES the app's webhook. So the answer is 200 whenever trying again
// cannot help (unknown store, an order we do not take, an order the database refuses: the store is
// told on the Integrações page) and 500 only for what may work on the next try (Cardápio Web or our
// database briefly unreachable). Each event is recorded once by its event_id; a redelivered event
// that was already handled is answered at once.
import type { AddressQuery, FoundPoint } from "../geocoding/mapbox.ts";
import { alreadyHandled, cancelOrder, findLink, importOrder, logEvent, type EventStatus } from "../integrations/link.ts";
import type { ServiceCall } from "../integrations/outbox.ts";
import { CwAuthLost, reportAuthLost, type CwSession } from "./client.ts";
import { orderToImport, planFor, type CwEvent } from "./order.ts";

export type WebhookDeps = {
  service: ServiceCall;
  /** The calls to Cardápio Web for a link (its token). */
  session: (integrationId: string) => CwSession;
  /** True when the store gets its iFood orders straight from iFood (IFOOD_MERCHANTS). */
  ifoodDirect: (restaurantId: string) => boolean;
  today: () => string;
  /**
   * The map point of an address, for an order that came without one (findPoint, within what is left
   * of the 5 s). Null when not sure: the order comes in without it and the store places it. Left out
   * when the map search is not set up (no MAPBOX_ACCESS_TOKEN).
   */
  locate?: (place: AddressQuery) => Promise<FoundPoint | null>;
};

export type WebhookAnswer = { status: 200 | 500; body: Record<string, unknown> };

const ok = (outcome: string): WebhookAnswer => ({ status: 200, body: { ok: true, outcome } });
const again = (outcome: string): WebhookAnswer => ({ status: 500, body: { ok: false, outcome } });

export async function handleEvent(event: CwEvent, deps: WebhookDeps): Promise<WebhookAnswer> {
  const { service } = deps;
  let link;
  try { link = await findLink(service, "CARDAPIO_WEB", { accountId: event.merchantId }); } catch { return again("LOOKUP"); }
  // A store that is not (or no longer) connected: nothing will ever change that for this event.
  if (!link) return ok("NO_LINK");

  const base = { provider: "CARDAPIO_WEB" as const, direction: "IN" as const, eventType: event.eventType,
    integrationId: link.integrationId, externalEventId: event.eventId, externalOrderId: event.orderId };
  const record = (status: EventStatus, extra: { orderId?: string | null; error?: string | null; httpStatus?: number | null } = {}) =>
    logEvent(service, { ...base, status, ...extra }).catch(() => null);

  let previous: EventStatus | null;
  try { previous = await logEvent(service, { ...base, status: "RECEIVED" }); } catch { return again("LOG"); }
  if (alreadyHandled(previous)) return ok("DUPLICATE");
  if (link.status !== "ACTIVE" || !link.actorId) { await record("IGNORED", { error: link.status }); return ok("OFF"); }

  const cancel = async (): Promise<WebhookAnswer> => {
    const result = await cancelOrder(service, link.integrationId, event.orderId).catch(() => null);
    if (!result) { await record("FAILED", { error: "CANCEL" }); return again("CANCEL"); }
    await record(result === "NOT_FOUND" ? "IGNORED" : "PROCESSED", { error: result === "NOT_FOUND" ? "NOT_FOUND" : null });
    return ok(result);
  };

  const plan = planFor(event.orderStatus);
  if (plan === "CANCEL") return cancel();
  if (plan !== "IMPORT") { await record("IGNORED", { error: event.orderStatus ?? "STATUS" }); return ok(plan); }

  // The event is a summary: the order itself comes from the API, with the store's token.
  let response: Response;
  try {
    response = await deps.session(link.integrationId).call("GET", `/api/partner/v1/orders/${encodeURIComponent(event.orderId)}`);
  } catch (error) {
    if (error instanceof CwAuthLost) {
      await reportAuthLost(service, link.integrationId, deps.today());
      await record("FAILED", { error: "CW_AUTH_LOST" });
      return ok("AUTH_LOST");
    }
    await record("FAILED", { error: "CW_UNREACHABLE" });
    return again("CW_UNREACHABLE");
  }
  if (!response.ok) {
    await response.body?.cancel();
    await record("FAILED", { httpStatus: response.status, error: `CW_${response.status}` });
    return response.status === 429 || response.status >= 500 ? again(`CW_${response.status}`) : ok(`CW_${response.status}`);
  }
  const order = await response.json().catch(() => null);
  const planned = orderToImport(order, { ifoodDirect: deps.ifoodDirect(link.restaurantId) });
  // The order as it is now (the event may be late): cancelled meanwhile, or already out there.
  const now = planFor(planned.status);
  if (now === "CANCEL") return cancel();
  if (now !== "IMPORT") { await record("IGNORED", { error: planned.status ?? "STATUS" }); return ok(now); }
  if ("skip" in planned) { await record("IGNORED", { error: planned.skip }); return ok(planned.skip); }

  const point = planned.place && deps.locate ? await deps.locate(planned.place).catch(() => null) : null;
  const toImport = point ? { ...planned.import, p_latitude: point.latitude, p_longitude: point.longitude,
    p_address_provider: "mapbox", p_address_provider_id: point.providerId } : planned.import;
  const imported = await importOrder(service, link.integrationId, toImport).catch(() => null);
  if (!imported) { await record("FAILED", { error: "IMPORT_UNREACHABLE" }); return again("IMPORT_UNREACHABLE"); }
  if (imported.ok) {
    await record("PROCESSED", { orderId: imported.orderId });
    return ok(imported.created ? "IMPORTED" : "KNOWN");
  }
  if (imported.error === "RPM_INTEGRATION_OFF") { await record("IGNORED", { error: imported.error }); return ok("OFF"); }
  // No answer from the database (or a timeout): try again. Any other error is the database refusing
  // the order (an address or phone it cannot take), which no retry fixes: the store launches it by hand.
  if (imported.error !== "RPM_IMPORT_FAILED" && !/timeout|connection|too many/i.test(imported.error)) {
    await record("FAILED", { error: imported.error.slice(0, 80) });
    await logEvent(service, { provider: "CARDAPIO_WEB", direction: "IN", eventType: "ORDER_NOT_IMPORTED",
      status: "ATTENTION", integrationId: link.integrationId, externalOrderId: planned.number ?? event.orderId,
      error: imported.error.slice(0, 80) }).catch(() => null);
    return ok("REFUSED");
  }
  await record("FAILED", { error: "IMPORT_FAILED" });
  return again("IMPORT_FAILED");
}
