// One step of the delivery's progress, told to Anota AI (anota-ai-outbox). Dependency-injected, so
// the unit tests run it with fakes.
//
// Anota AI has no delivery API: its orders only move forward through accept → ready → finalize. The
// one step that has somewhere to go is DELIVERED, which finalizes the order (check 3), and only from
// in production (1) or ready (2): we never accept, cancel or move an order back for the store. The
// courier, the departure and the arrival have no counterpart and are skipped.
import type { ActionResult, ClaimedIntegrationAction, ServiceCall } from "../integrations/outbox.ts";
import { ORDERS_BASE, readSecret } from "./api.ts";
import { AnotaCredentialsRefused, type AnotaSession } from "./client.ts";

export type SendDeps = { service: ServiceCall; session: AnotaSession };

type Answer = { success?: unknown; info?: { check?: unknown } | null };

/** The order's check from GET /ping/get (or its own answer); null when it cannot be read. */
export const checkIn = (payload: unknown): number | null => {
  const check = (payload as Answer | null)?.info?.check;
  return typeof check === "number" && Number.isInteger(check) ? check : null;
};

/** What a finalize that did not go through means, from the order's state now. */
export function afterRefusal(check: number | null): ActionResult {
  if (check === 3) return { outcome: "SKIPPED", error: "ALREADY_FINALIZED" };
  if (check === 4 || check === 5) return { outcome: "SKIPPED", error: "CANCELLED_THERE" };
  if (check === 0 || check === -2) return { outcome: "SKIPPED", error: "NOT_ACCEPTED_THERE" };
  return { outcome: "FAILED", error: check === null ? "ANOTA_AI_REFUSED" : `CHECK_${check}` };
}

/** A sender for one outbox run: each link's page id is read at most once per run. */
export function anotaSender(deps: SendDeps): (item: ClaimedIntegrationAction) => Promise<ActionResult> {
  const pages = new Map<string, string | null>();
  const pageOf = async (integrationId: string) => {
    if (!pages.has(integrationId)) {
      const answer = await deps.service("integration_get_secret", { p_integration_id: integrationId });
      if (!answer.ok) throw new Error("RPM_SECRET_READ_FAILED");
      pages.set(integrationId, readSecret(answer.payload)?.pageId ?? null);
    }
    return pages.get(integrationId)!;
  };

  return async (item) => {
    if (item.action !== "DELIVERED") return { outcome: "SKIPPED" };
    const pageId = await pageOf(item.integrationId);
    if (!pageId) return { outcome: "FAILED", error: "NO_PAGE" };
    const order = encodeURIComponent(item.externalOrderId);
    try {
      const response = await deps.session.call({ method: "POST", url: `${ORDERS_BASE}/order/finalize/${order}`, pageId });
      const payload = await response.json().catch(() => null) as Answer | null;
      if (response.ok && payload?.success !== false) return { outcome: "SENT" };
      // A 5xx without Anota AI's own answer, or a 429: Anota AI is having trouble, try again.
      if (response.status === 429 || (response.status >= 500 && payload?.success !== false))
        return { outcome: "RETRY", error: `ANOTA_AI_${response.status}` };
      // Refused (a transition it does not take): see where the order stands there.
      const now = await deps.session.call({ method: "GET", url: `${ORDERS_BASE}/ping/get/${order}`, pageId });
      return afterRefusal(now.ok ? checkIn(await now.json().catch(() => null)) : (await now.body?.cancel(), null));
    } catch (error) {
      if (error instanceof AnotaCredentialsRefused) return { outcome: "RETRY", error: error.message };
      throw error;
    }
  };
}
