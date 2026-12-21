// One Anota AI order notification, end to end (anota-ai-webhook). Dependency-injected, so the unit
// tests run it with fakes.
//
// Anota AI calls each store's three webhooks with the token we gave it for that store (Authorization,
// no signature), waits up to 30 s, tries again up to 5 times on a 5xx or a network error and then
// DROPS the notification (anota-ai-outbox's backstop read finds the order later). A 4xx is never
// retried. So: 401 for a wrong token; 200 whenever trying again cannot help (unknown store, an order
// we do not take, an order the database refuses: the store is told on the Integrações page); 500
// only for what may work on the next try (our database briefly unreachable).
import { alreadyHandled, cancelOrder, findLink, importOrder, logEvent, type EventStatus } from "../integrations/link.ts";
import type { ServiceCall } from "../integrations/outbox.ts";
import { readSecret, sameToken } from "./api.ts";
import { notificationKey, orderToImport, planFor, type AnotaNotification } from "./order.ts";

export type WebhookDeps = {
  service: ServiceCall;
  /** True when the store gets its iFood orders straight from iFood (IFOOD_MERCHANTS). */
  ifoodDirect: (restaurantId: string) => boolean;
};

export type WebhookAnswer = { status: 200 | 401 | 500; body: Record<string, unknown> };

const ok = (outcome: string): WebhookAnswer => ({ status: 200, body: { ok: true, outcome } });
const again = (outcome: string): WebhookAnswer => ({ status: 500, body: { ok: false, outcome } });

const HOOK_EVENTS = { accept: "ORDER_ACCEPT", update: "ORDER_UPDATED", cancel: "ORDER_CANCEL" } as const;

export async function handleNotification(n: AnotaNotification, authorization: string | null,
  deps: WebhookDeps): Promise<WebhookAnswer> {
  const { service } = deps;
  let link;
  try { link = await findLink(service, "ANOTA_AI", { accountId: n.pageId }); } catch { return again("LOOKUP"); }
  // A store that is not (or no longer) connected: nothing will ever change that for this call.
  if (!link) return ok("NO_LINK");

  const stored = await service("integration_get_secret", { p_integration_id: link.integrationId }).catch(() => null);
  if (!stored?.ok) return again("SECRET");
  if (!sameToken(authorization?.replace(/^Bearer\s+/i, "").trim(), readSecret(stored.payload)?.webhookToken))
    return { status: 401, body: { ok: false, outcome: "TOKEN" } };

  const base = { provider: "ANOTA_AI" as const, direction: "IN" as const, eventType: HOOK_EVENTS[n.hook],
    integrationId: link.integrationId, externalEventId: notificationKey(n), externalOrderId: n.orderId };
  const record = (status: EventStatus, extra: { orderId?: string | null; error?: string | null } = {}) =>
    logEvent(service, { ...base, status, ...extra }).catch(() => null);

  let previous: EventStatus | null;
  try { previous = await logEvent(service, { ...base, status: "RECEIVED" }); } catch { return again("LOG"); }
  if (alreadyHandled(previous)) return ok("DUPLICATE");
  if (link.status !== "ACTIVE" || !link.actorId) { await record("IGNORED", { error: link.status }); return ok("OFF"); }

  const plan = planFor(n.check);
  if (plan === "CANCEL") {
    const result = await cancelOrder(service, link.integrationId, n.orderId).catch(() => null);
    if (!result) { await record("FAILED", { error: "CANCEL" }); return again("CANCEL"); }
    await record(result === "NOT_FOUND" ? "IGNORED" : "PROCESSED", { error: result === "NOT_FOUND" ? "NOT_FOUND" : null });
    return ok(result);
  }
  if (plan !== "IMPORT" || !n.order) { await record("IGNORED", { error: `CHECK_${n.check ?? "NONE"}` }); return ok(plan); }

  const planned = orderToImport(n.order, { ifoodDirect: deps.ifoodDirect(link.restaurantId) });
  if ("skip" in planned) { await record("IGNORED", { error: planned.skip }); return ok(planned.skip); }
  return bringIn(service, link.integrationId, planned.import, planned.number ?? n.orderId, record);
}

/**
 * import_order for one order, and what its answer means: imported or already there (PROCESSED), the
 * link off, the database refusing the order (an address or phone it cannot take: the store launches
 * it by hand, told on the Integrações page), or unreachable (try again). Shared with the backstop read.
 */
export async function bringIn(service: ServiceCall, integrationId: string, order: Parameters<typeof importOrder>[2],
  number: string, record: (status: EventStatus, extra?: { orderId?: string | null; error?: string | null }) => Promise<unknown>,
): Promise<WebhookAnswer> {
  const imported = await importOrder(service, integrationId, order).catch(() => null);
  if (!imported) { await record("FAILED", { error: "IMPORT_UNREACHABLE" }); return again("IMPORT_UNREACHABLE"); }
  if (imported.ok) {
    await record("PROCESSED", { orderId: imported.orderId });
    return ok(imported.created ? "IMPORTED" : "KNOWN");
  }
  if (imported.error === "RPM_INTEGRATION_OFF") { await record("IGNORED", { error: imported.error }); return ok("OFF"); }
  if (imported.error !== "RPM_IMPORT_FAILED" && !/timeout|connection|too many/i.test(imported.error)) {
    await record("FAILED", { error: imported.error.slice(0, 80) });
    await logEvent(service, { provider: "ANOTA_AI", direction: "IN", eventType: "ORDER_NOT_IMPORTED",
      status: "ATTENTION", integrationId, externalOrderId: number, externalEventId: `not-imported:${order.p_external_id}`,
      error: imported.error.slice(0, 80) }).catch(() => null);
    return ok("REFUSED");
  }
  await record("FAILED", { error: "IMPORT_FAILED" });
  return again("IMPORT_FAILED");
}
