// RpmDelivery → Cardápio Web: the delivery's progress (the integrations outbox, CARDAPIO_WEB steps)
// as Cardápio Web's order API takes it, and the store's drivers. Pure and dependency-free, so the
// unit tests import it.
//
//   COURIER_ASSIGNED → PUT  /orders/{id}/driver { driver_id }  (the courier's driver in Cardápio Web)
//   DISPATCHED       → POST /orders/{id}/dispatch               (delivery orders go to "released")
//   DELIVERED        → POST /orders/{id}/delivered              (only from "released")
//   ARRIVED, NOT_DELIVERED, CANCELLED: Cardápio Web has no such step; nothing is sent (SKIPPED).
//     A cancellation stays the store's call in Cardápio Web (it may refund the customer there).
import type { ActionResult, ClaimedIntegrationAction } from "../integrations/outbox.ts";

export type CwDriver = { id: number; name: string };

export type CwRequest = { method: "PUT" | "POST"; path: string; body?: Record<string, unknown> };

/** The call for a step, or a SKIPPED result when there is nothing to send. */
export function requestFor(item: ClaimedIntegrationAction, driverId: number | null): CwRequest | ActionResult {
  const id = typeof item.externalOrderId === "string" ? item.externalOrderId.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return { outcome: "FAILED", error: "ORDER_ID" };
  const path = `/api/partner/v1/orders/${encodeURIComponent(id)}`;
  switch (item.action) {
    case "COURIER_ASSIGNED":
      return driverId ? { method: "PUT", path: `${path}/driver`, body: { driver_id: driverId } }
        : { outcome: "SKIPPED", error: "NO_DRIVER" };
    case "DISPATCHED": return { method: "POST", path: `${path}/dispatch` };
    case "DELIVERED": return { method: "POST", path: `${path}/delivered` };
    default: return { outcome: "SKIPPED" };
  }
}

/** Where the order must already be for the step to have nothing left to do (sent before, or by hand). */
const DONE_FOR: Record<string, readonly string[]> = {
  DISPATCHED: ["released", "delivered", "closed"],
  DELIVERED: ["delivered", "closed"],
};

/**
 * Cardápio Web's answer → the step's outcome. 2xx: SENT. 401: the caller renews the token first.
 * 408, 429, 5xx: RETRY. A refusal (400, 404, 409, 422) is SKIPPED when the order is already where
 * the step leads ([currentStatus], read after the refusal) or was cancelled there; FAILED otherwise.
 */
export function outcomeFor(action: string, status: number, currentStatus: string | null = null): ActionResult {
  if (status >= 200 && status < 300) return { outcome: "SENT" };
  if (status === 401) return { outcome: "RETRY", error: "CW_401" };
  if (status === 403) return { outcome: "FAILED", error: "CW_403_SCOPE" };
  if (status === 408 || status === 429 || status >= 500) return { outcome: "RETRY", error: `CW_${status}` };
  if (currentStatus === "canceled" || currentStatus === "canceling") return { outcome: "SKIPPED", error: "CW_CANCELED" };
  if (currentStatus && DONE_FOR[action]?.includes(currentStatus)) return { outcome: "SKIPPED", error: "CW_ALREADY" };
  return { outcome: "FAILED", error: `CW_${status}` };
}

/** A name as compared: no accents, case or extra spaces. */
export const sameName = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The store's active driver with exactly the courier's name (accents and case aside). Null when
 * none or more than one has it: a guess would show the customer the wrong person.
 */
export function matchDriver(courierName: string | null | undefined, drivers: CwDriver[]): CwDriver | null {
  const wanted = sameName(courierName ?? "");
  if (!wanted) return null;
  const found = drivers.filter(driver => sameName(driver.name) === wanted);
  return found.length === 1 ? found[0] : null;
}

/** GET /drivers → the active drivers on the page and how many pages there are. */
export function parseDrivers(payload: unknown): { drivers: CwDriver[]; pages: number } {
  const p = payload as { data?: unknown; meta?: { total_pages?: unknown } } | null;
  const drivers = (Array.isArray(p?.data) ? p.data : []).flatMap(raw => {
    const d = raw as { id?: unknown; name?: unknown; status?: unknown } | null;
    if (typeof d?.id !== "number" || !Number.isSafeInteger(d.id) || d.id < 1) return [];
    if (typeof d.name !== "string" || !d.name.trim() || (d.status !== undefined && d.status !== "active")) return [];
    return [{ id: d.id, name: d.name.trim().slice(0, 200) }];
  });
  const pages = typeof p?.meta?.total_pages === "number" && p.meta.total_pages >= 1 ? Math.floor(p.meta.total_pages) : 1;
  return { drivers, pages };
}
