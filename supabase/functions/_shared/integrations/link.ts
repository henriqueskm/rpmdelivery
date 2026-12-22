// The common calls of an integration's webhook (migration 20261225120000), through the service role:
// find the store↔account link, record the event (and spot a redelivered one), bring the order in as
// the store's owner, cancel it. Pure wrappers over ServiceCall, so the unit tests import them.
import type { Provider, ServiceCall } from "./outbox.ts";

export type IntegrationLink = {
  integrationId: string;
  restaurantId: string;
  provider: Provider;
  status: "PENDING" | "ACTIVE" | "PAUSED";
  externalAccountId: string | null;
  settings: Record<string, unknown>;
  /** The owner (or manager) imports run as; null when the store has nobody to bring orders for. */
  actorId: string | null;
};

export type EventStatus = "RECEIVED" | "PROCESSED" | "IGNORED" | "FAILED" | "ATTENTION";

export type EventInput = {
  provider: Provider;
  direction: "IN" | "OUT";
  /** The system's own name for it ("ORDER_CREATED", "ORDER_STATUS_UPDATED", "dispatch"). */
  eventType: string;
  status: EventStatus;
  integrationId?: string | null;
  /** The system's event id: the same id again is the same event (a redelivery). */
  externalEventId?: string | null;
  externalOrderId?: string | null;
  orderId?: string | null;
  httpStatus?: number | null;
  /** Short and without personal data: a status code, an error code. */
  error?: string | null;
};

/** The link by the account id the system sends, or by the client id it called us with. Null: none. */
export async function findLink(service: ServiceCall, provider: Provider,
  by: { accountId?: string; clientId?: string }): Promise<IntegrationLink | null> {
  const answer = await service("integration_find", {
    p_provider: provider, p_external_account_id: by.accountId ?? null, p_inbound_client_id: by.clientId ?? null,
  });
  if (!answer.ok) throw new Error("RPM_INTEGRATION_LOOKUP_FAILED");
  const link = answer.payload as IntegrationLink | null;
  return link && typeof link === "object" && typeof link.integrationId === "string" ? link : null;
}

/**
 * Records the event. Answers its status before this call: null for a new event. A webhook records
 * RECEIVED first; PROCESSED, IGNORED or ATTENTION back means it was already handled (answer the
 * system at once), null or FAILED means handle it now and record the outcome.
 */
export async function logEvent(service: ServiceCall, event: EventInput): Promise<EventStatus | null> {
  const answer = await service("integration_log_event", {
    p_provider: event.provider, p_direction: event.direction, p_event_type: event.eventType.slice(0, 60),
    p_status: event.status, p_integration_id: event.integrationId ?? null,
    p_external_event_id: event.externalEventId ?? null, p_external_order_id: event.externalOrderId ?? null,
    p_order_id: event.orderId ?? null, p_http_status: event.httpStatus ?? null, p_error: event.error ?? null,
  });
  if (!answer.ok) throw new Error("RPM_INTEGRATION_LOG_FAILED");
  return typeof answer.payload === "string" ? answer.payload as EventStatus : null;
}

/** True when the event's earlier status says it was already handled. */
export const alreadyHandled = (previous: EventStatus | null) =>
  previous === "PROCESSED" || previous === "IGNORED" || previous === "ATTENTION";

/**
 * import_order's own arguments by name (as ifood_import_order takes them). The source comes from the
 * link; p_source_app is the channel shown on the order ("iFood" for an iFood order that came through
 * Cardápio Web); Saipos and Suitable get their own name when it is left out.
 */
export type ImportedOrder = {
  p_external_id: string;
  p_customer_name: string;
  p_customer_phone?: string | null;
  p_delivery_address: string;
  p_source_app?: string | null;
  p_complement?: string | null;
  p_neighborhood?: string | null;
  p_reference?: string | null;
  p_notes?: string | null;
  p_latitude?: number | null;
  p_longitude?: number | null;
  /** "mapbox" and its id, when the point was found by geocoding (both or neither). */
  p_address_provider?: string | null;
  p_address_provider_id?: string | null;
  p_ordered_at?: string | null;
  p_promised_minutes?: number | null;
  p_payment_method?: string | null;
  p_amount_due_cents?: number | null;
  p_change_for_cents?: number | null;
  p_customer_contact?: string | null;
  p_items?: { quantity: number; name: string; details: string[] }[] | null;
};

export type ImportAnswer =
  | { ok: true; orderId: string; deliveryId: string; created: boolean }
  | { ok: false; error: string };

/** Brings the order in through integration_import_order. error is the RPM_* code (or HTTP status). */
export async function importOrder(service: ServiceCall, integrationId: string, order: ImportedOrder): Promise<ImportAnswer> {
  const answer = await service("integration_import_order", { p_integration_id: integrationId, p_order: order });
  const payload = answer.payload as { orderId?: unknown; deliveryId?: unknown; created?: unknown; message?: unknown } | null;
  if (answer.ok && typeof payload?.orderId === "string" && typeof payload.deliveryId === "string")
    return { ok: true, orderId: payload.orderId, deliveryId: payload.deliveryId, created: payload.created === true };
  return { ok: false, error: typeof payload?.message === "string" ? payload.message : "RPM_IMPORT_FAILED" };
}

/** CANCELLED, ON_ROUTE (the store is told on the Integrações page) or NOT_FOUND; null when the call failed. */
export async function cancelOrder(service: ServiceCall, integrationId: string, externalId: string,
  sourceApp?: string | null): Promise<"CANCELLED" | "ON_ROUTE" | "NOT_FOUND" | null> {
  const answer = await service("integration_cancel_order",
    { p_integration_id: integrationId, p_external_id: externalId, p_source_app: sourceApp ?? null });
  const value = answer.ok ? answer.payload : null;
  return value === "CANCELLED" || value === "ON_ROUTE" || value === "NOT_FOUND" ? value : null;
}
