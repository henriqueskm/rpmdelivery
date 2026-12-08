// The common part of every integration's Edge Functions (Cardápio Web, Saipos/Suitable, Anota AI):
// the outbox of the delivery's progress (private.integration_order_actions, migration 20261225120000).
//
// The database queues each step in the route's own transaction; each system has ONE outbox function
// (OUTBOX_FUNCTIONS) that claims its own steps and tells its system. That function is called:
//   - by dispatch-notifications, with { routeId } and the courier's JWT, whenever the courier's app
//     calls it (route started, after each stop, every 30 s on the street), for the systems that have
//     a step waiting on that route (pingOutboxes);
//   - by the store's panel, with { restaurantId } and the member's JWT, every minute while the panel
//     is visible (the backstop: a store that cancels an order, or marks a stop without the app).
// Pure and dependency-free, so the unit tests import it.

export type Provider = "CARDAPIO_WEB" | "SAIPOS" | "SUITABLE" | "ANOTA_AI";
export const PROVIDERS: readonly Provider[] = ["CARDAPIO_WEB", "SAIPOS", "SUITABLE", "ANOTA_AI"];

/** The Edge Function that sends each system's progress. Saipos and Suitable share Open Delivery's. */
export const OUTBOX_FUNCTIONS: Record<Provider, string> = {
  CARDAPIO_WEB: "cardapio-web-outbox",
  SAIPOS: "open-delivery-outbox",
  SUITABLE: "open-delivery-outbox",
  ANOTA_AI: "anota-ai-outbox",
};

export type IntegrationAction = "COURIER_ASSIGNED" | "DISPATCHED" | "ARRIVED" | "DELIVERED" | "NOT_DELIVERED" | "CANCELLED";

/** One step as claim_integration_actions hands it out. courier only with COURIER_ASSIGNED. */
export type ClaimedIntegrationAction = {
  actionId: string;
  integrationId: string;
  action: IntegrationAction;
  orderId: string;
  deliveryId: string;
  routeId: string | null;
  externalOrderId: string;
  sourceApp: string | null;
  at: string;
  courier: { id: string; name: string | null; phone: string | null } | null;
};

/** SENT: the system took it. SKIPPED: nothing to tell it. RETRY: try on the next call. FAILED: for good. */
export type ActionResult = { outcome: "SENT" | "SKIPPED" | "RETRY" | "FAILED"; error?: string };

export type ServiceCall = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; payload: unknown }>;
export type OutboxCounts = { sent: number; skipped: number; retry: number; failed: number };

/** Who asks: a route (the courier's app) or a store (the panel), and the user behind the JWT. */
export type OutboxScope = { userId: string; routeId?: string; restaurantId?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The body an outbox function accepts: { routeId } or { restaurantId }, as UUIDs. Null otherwise. */
export function readOutboxBody(body: unknown): { routeId?: string; restaurantId?: string } | null {
  const value = (body ?? {}) as { routeId?: unknown; restaurantId?: unknown };
  const routeId = typeof value.routeId === "string" && UUID.test(value.routeId) ? value.routeId : undefined;
  const restaurantId = typeof value.restaurantId === "string" && UUID.test(value.restaurantId) ? value.restaurantId : undefined;
  return routeId || restaurantId ? { routeId, restaurantId } : null;
}

/**
 * Claims this system's next steps and hands each to [send], in rounds (a delivery's next step comes
 * in the next round). Stops when nothing is due, or after a RETRY (the system is having trouble).
 * A send that throws counts as RETRY. Claim errors (RPM_STORE_NOT_FOUND, RPM_ROUTE_NOT_FOUND) throw.
 */
export async function drainOutbox(provider: Provider, scope: OutboxScope, service: ServiceCall,
  send: (item: ClaimedIntegrationAction) => Promise<ActionResult>): Promise<OutboxCounts> {
  const counts: OutboxCounts = { sent: 0, skipped: 0, retry: 0, failed: 0 };
  for (let round = 0; round < 6; round += 1) {
    const claimed = await service("claim_integration_actions", {
      p_provider: provider, p_user_id: scope.userId,
      p_restaurant_id: scope.restaurantId ?? null, p_route_id: scope.routeId ?? null,
    });
    if (!claimed.ok) {
      const message = (claimed.payload as { message?: unknown } | null)?.message;
      throw new Error(typeof message === "string" ? message : "RPM_OUTBOX_CLAIM_FAILED");
    }
    const items = Array.isArray(claimed.payload) ? claimed.payload as ClaimedIntegrationAction[] : [];
    if (!items.length) return counts;
    for (const item of items) {
      let result: ActionResult;
      try { result = await send(item); } catch { result = { outcome: "RETRY", error: "UNREACHABLE" }; }
      await service("complete_integration_action",
        { p_action_id: item.actionId, p_outcome: result.outcome, p_error: result.error?.slice(0, 300) ?? null });
      counts[result.outcome === "SENT" ? "sent" : result.outcome === "SKIPPED" ? "skipped"
        : result.outcome === "RETRY" ? "retry" : "failed"] += 1;
    }
    if (counts.retry) return counts;
  }
  return counts;
}

/** The outbox functions to call for these systems, each once (Saipos and Suitable share one). */
export function outboxFunctionsFor(providers: unknown): string[] {
  if (!Array.isArray(providers)) return [];
  const names = providers.filter((p): p is Provider => PROVIDERS.includes(p as Provider)).map(p => OUTBOX_FUNCTIONS[p]);
  return [...new Set(names)];
}

/**
 * Calls the outbox functions of the systems with a step waiting on this route, with the caller's
 * JWT, all at once and each for at most 8 s. A function not deployed yet (404) or failing is
 * ignored: the panel's call and the next ping try again. Answers how many were called.
 */
export async function pingOutboxes(baseUrl: string, authorization: string, routeId: string,
  service: ServiceCall, userId: string, fetcher: typeof fetch = fetch): Promise<number> {
  const waiting = await service("integration_route_providers", { p_user_id: userId, p_route_id: routeId });
  const names = waiting.ok ? outboxFunctionsFor(waiting.payload) : [];
  await Promise.allSettled(names.map(async (name) => {
    const response = await fetcher(`${baseUrl}/functions/v1/${name}`, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ routeId }),
      signal: AbortSignal.timeout(8_000),
    });
    await response.body?.cancel();
  }));
  return names.length;
}
