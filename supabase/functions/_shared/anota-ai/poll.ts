// The backstop read of a store's open orders (anota-ai-outbox, when the panel calls it every minute).
// Anota AI drops a webhook after 5 failed tries, so an order may never arrive by itself: this reads
// the store's orders in production or ready (GET /ping/list), brings in the ones not here yet (GET
// /ping/get, at most 10 a run) and remembers the ones we do not take, so each is read once. Anota AI
// blocks a store read more often than every 30 s: anota_ai_take_poll gives the turn once per 45 s,
// whichever panel asks. Dependency-injected, so the unit tests run it with fakes.
import { alreadyHandled, findLink, logEvent, type EventStatus, type IntegrationLink } from "../integrations/link.ts";
import type { ServiceCall } from "../integrations/outbox.ts";
import { ORDERS_BASE } from "./api.ts";
import { AnotaCredentialsRefused, type AnotaSession } from "./client.ts";
import { orderToImport, planFor } from "./order.ts";
import { bringIn } from "./webhook.ts";

export type PollDeps = {
  service: ServiceCall;
  session: AnotaSession;
  ifoodDirect: (restaurantId: string) => boolean;
};

const MAX_READS = 10;
const ID = /^[A-Za-z0-9_-]{6,80}$/;

/** GET /ping/list's answer → the ids of the orders in production (1) or ready (2). */
export function openOrderIds(payload: unknown): string[] {
  const docs = (payload as { info?: { docs?: unknown } } | null)?.info?.docs;
  if (!Array.isArray(docs)) return [];
  const ids = docs.flatMap(raw => {
    const doc = (raw ?? {}) as { _id?: unknown; id?: unknown; check?: unknown };
    const id = typeof doc._id === "string" ? doc._id : typeof doc.id === "string" ? doc.id : "";
    return ID.test(id) && planFor(typeof doc.check === "number" ? doc.check : null) === "IMPORT" ? [id] : [];
  });
  return [...new Set(ids)].slice(0, 200);
}

/** The store's Anota AI link, from get_store_integrations (read as the panel's user). Null: none active. */
export async function storeLink(service: ServiceCall, storeIntegrations: unknown): Promise<IntegrationLink | null> {
  const list = (storeIntegrations as { integrations?: unknown } | null)?.integrations;
  const entry = Array.isArray(list) ? list.find(item => (item as { provider?: unknown })?.provider === "ANOTA_AI"
    && (item as { status?: unknown }).status === "ACTIVE") as { externalAccountId?: unknown } | undefined : undefined;
  if (typeof entry?.externalAccountId !== "string") return null;
  const link = await findLink(service, "ANOTA_AI", { accountId: entry.externalAccountId });
  return link?.status === "ACTIVE" && link.actorId ? link : null;
}

export type PollCounts = { read: number; imported: number };

export async function readMissedOrders(deps: PollDeps, link: IntegrationLink): Promise<PollCounts> {
  const counts: PollCounts = { read: 0, imported: 0 };
  const pageId = link.externalAccountId;
  if (!pageId) return counts;
  const turn = await deps.service("anota_ai_take_poll", { p_integration_id: link.integrationId });
  if (!turn.ok || turn.payload !== true) return counts;

  try {
    const listed = await deps.session.call({ method: "GET", url: `${ORDERS_BASE}/ping/list?inProduction=1&inFinished=1`, pageId });
    if (!listed.ok) { await listed.body?.cancel(); return counts; }
    const ids = openOrderIds(await listed.json().catch(() => null));
    if (!ids.length) return counts;
    const known = await deps.service("anota_ai_known_orders", { p_integration_id: link.integrationId, p_external_ids: ids });
    if (!known.ok || !Array.isArray(known.payload)) return counts;
    const here = new Set(known.payload as string[]);

    for (const id of ids.filter(id => !here.has(id))) {
      if (counts.read >= MAX_READS) break;
      const base = { provider: "ANOTA_AI" as const, direction: "IN" as const, eventType: "ORDER_POLLED",
        integrationId: link.integrationId, externalEventId: `poll:${id}`, externalOrderId: id };
      const record = (status: EventStatus, extra: { orderId?: string | null; error?: string | null } = {}) =>
        logEvent(deps.service, { ...base, status, ...extra }).catch(() => null);
      if (alreadyHandled(await logEvent(deps.service, { ...base, status: "RECEIVED" }))) continue;

      counts.read += 1;
      const got = await deps.session.call({ method: "GET", url: `${ORDERS_BASE}/ping/get/${encodeURIComponent(id)}`, pageId });
      if (!got.ok) { await got.body?.cancel(); await record("FAILED", { error: `ANOTA_AI_${got.status}` }); break; }
      const order = (await got.json().catch(() => null) as { info?: unknown } | null)?.info;
      const planned = orderToImport(order, { ifoodDirect: deps.ifoodDirect(link.restaurantId) });
      if ("skip" in planned) { await record("IGNORED", { error: planned.skip }); continue; }
      const answer = await bringIn(deps.service, link.integrationId, planned.import, planned.number ?? id, record);
      if (answer.body.outcome === "IMPORTED") counts.imported += 1;
    }
  } catch (error) {
    if (!(error instanceof AnotaCredentialsRefused)) throw error;
  }
  return counts;
}
