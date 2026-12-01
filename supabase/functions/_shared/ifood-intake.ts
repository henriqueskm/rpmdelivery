// What both ways of hearing from iFood do with its events: the panel's read every 30 s (ifood-sync, as
// the signed-in member) and iFood's own call (ifood-webhook, on behalf of the store's owner). New
// own-delivery orders come in through import_order, orders iFood cancelled while waiting are cancelled,
// and "the customer's code is needed" is recorded for the courier's app. Only counts come out: never a
// customer's name, phone or address.
import { isTransient, orderToImport, planEvents, type IfoodEvent, type ImportArgs } from "./ifood.ts";

export type Answer = { ok: boolean; payload: unknown };

/** How each step reaches the database and iFood; the caller decides on whose behalf. */
export type IntakeDeps = {
  /** iFood ids → this store's order ids, for the ones it already has; null when it could not read. */
  known(externalIds: string[]): Promise<Map<string, string> | null>;
  importOrder(order: ImportArgs): Promise<Answer>;
  cancelOrder(orderId: string): Promise<Answer>;
  markCodeRequested(externalIds: string[]): Promise<Answer>;
  /** GET the order at iFood; throws when iFood cannot be reached. */
  fetchOrder(externalId: string): Promise<Response>;
};

export type IntakeCounts = {
  imported: number; known: number; skipped: number; failed: number; retry: number;
  cancelled: number; cancelledOnRoute: number; codeRequested: number;
};

export const emptyIntake = (): IntakeCounts =>
  ({ imported: 0, known: 0, skipped: 0, failed: 0, retry: 0, cancelled: 0, cancelledOnRoute: 0, codeRequested: 0 });

/**
 * Takes the events of one store. `keep` holds the iFood orders whose events must come back (a failure
 * worth trying again): the read leaves them unacknowledged, the webhook answers with an error so iFood
 * sends them again. `error` is set when the store's orders could not even be read.
 */
export async function takeEvents(events: IfoodEvent[], merchantId: string, deps: IntakeDeps):
  Promise<{ counts: IntakeCounts; keep: Set<string>; error?: string }> {
  const counts = emptyIntake();
  const keep = new Set<string>();
  const plan = planEvents(events, merchantId);

  // Orders this store already has: never fetched again (each status change is another event).
  const wanted = [...new Set([...plan.toImport, ...plan.cancelled])];
  const known = wanted.length ? await deps.known(wanted) : new Map<string, string>();
  if (!known) return { counts, keep, error: "IFOOD_SYNC_FAILED" };

  for (const orderId of plan.toImport) {
    if (known.has(orderId)) { counts.known += 1; continue; }
    let details: Response;
    try {
      details = await deps.fetchOrder(orderId);
    } catch {
      keep.add(orderId); counts.retry += 1; continue;
    }
    if (!details.ok) {
      await details.body?.cancel();
      if (isTransient(details.status)) { keep.add(orderId); counts.retry += 1; } else counts.skipped += 1;
      continue;
    }
    const order = orderToImport(await details.json().catch(() => null));
    if ("skip" in order) { counts[order.skip === "INVALID" ? "failed" : "skipped"] += 1; continue; }
    const result = await deps.importOrder(order.import);
    if (result.ok) counts[(result.payload as { created?: boolean } | null)?.created ? "imported" : "known"] += 1;
    else counts.failed += 1;
  }

  for (const orderId of plan.cancelled) {
    const id = known.get(orderId);
    if (!id) continue;
    const result = await deps.cancelOrder(id);
    if (result.ok) counts.cancelled += 1;
    else if ((result.payload as { message?: string } | null)?.message === "RPM_ORDER_NOT_CANCELLABLE") counts.cancelledOnRoute += 1;
    else { keep.add(orderId); counts.retry += 1; }
  }

  // iFood wants the customer's code at the door. Recorded for the courier's app; kept when it could
  // not be recorded, so it comes back.
  if (plan.codeRequested.length) {
    const marked = await deps.markCodeRequested(plan.codeRequested);
    if (marked.ok) counts.codeRequested += typeof marked.payload === "number" ? marked.payload : 0;
    else for (const orderId of plan.codeRequested) { keep.add(orderId); counts.retry += 1; }
  }
  return { counts, keep };
}

/** PostgREST filter value for a list of iFood ids (quotes and backslashes dropped). */
export const externalIdList = (ids: string[]) =>
  encodeURIComponent(ids.map(id => `"${id.replace(/["\\]/g, "")}"`).join(","));
