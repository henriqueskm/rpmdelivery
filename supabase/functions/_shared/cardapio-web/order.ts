// Cardápio Web → RpmDelivery: the webhook's event and the order's details, read into import_order's
// arguments. Pure and dependency-free, so the unit tests import it. Nothing here logs or returns a
// customer's data beyond what goes into the order itself.
//
// Docs: docs.cardapioweb.com → Webhooks → Eventos (ORDER_CREATED, ORDER_STATUS_UPDATED: event_id,
// event_type, merchant_id, order_id, order_status, created_at; summary only, the order is read with
// GET /api/partner/v1/orders/{order_id}) and API de Pedidos (the order's fields).
import type { AddressQuery } from "../geocoding/mapbox.ts";
import type { ImportedOrder } from "../integrations/link.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});

const clip = (value: unknown, max: number): string | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  // Control characters are refused by the database; a line break becomes a space.
  const clean = String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max).trim() : null;
};

const idText = (value: unknown): string | null => {
  const text = typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value)
    : typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9_-]{1,80}$/.test(text) ? text : null;
};

const money = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

// ---------------------------------------------------------------------------------------------
// The webhook
// ---------------------------------------------------------------------------------------------

export type CwEvent = { eventId: string; eventType: string; merchantId: string; orderId: string; orderStatus: string | null };

/** The webhook's body; null when it is not an order event we can read. */
export function parseEvent(payload: unknown): CwEvent | null {
  const p = obj(payload);
  const eventId = clip(p.event_id, 120);
  const eventType = typeof p.event_type === "string" ? p.event_type.trim().slice(0, 60) : "";
  const merchantId = idText(p.merchant_id);
  const orderId = idText(p.order_id);
  if (!eventId || !eventType || !merchantId || !orderId) return null;
  return { eventId, eventType, merchantId, orderId,
    orderStatus: typeof p.order_status === "string" ? p.order_status.trim().slice(0, 40) : null };
}

/**
 * What an order's status asks of us. IMPORT: accepted by the store (confirmed) or ready, so it is
 * coming to our couriers. CANCEL: cancelled there. WAIT: not accepted yet, or scheduled (it comes
 * back as confirmed when its preparation starts). DONE: already out or closed there (released,
 * waiting_to_catch, delivered, closed): the store handled it in Cardápio Web, nothing to bring.
 */
export type StatusPlan = "IMPORT" | "CANCEL" | "WAIT" | "DONE";
export function planFor(status: string | null): StatusPlan {
  if (status === "confirmed" || status === "ready") return "IMPORT";
  if (status === "canceled" || status === "canceling") return "CANCEL";
  if (status === "released" || status === "waiting_to_catch" || status === "delivered" || status === "closed") return "DONE";
  return "WAIT";
}

// ---------------------------------------------------------------------------------------------
// The order
// ---------------------------------------------------------------------------------------------

export type CwPayment = { method: "PAID" | "CASH" | "CARD" | "PIX"; amountDueCents: number | null; changeForCents: number | null } | null;

const SETTLED = new Set(["paid", "authorized"]);
const VOID = new Set(["refunded", "cancelled", "abandoned"]);
const CARD = new Set(["credit_card", "debit_card", "meal_voucher", "food_voucher"]);

/**
 * payments[] { total, payment_method, payment_type online|offline, change_for, status } → what the
 * courier collects. Online or already paid: nothing. What is left with one way to pay at the door:
 * cash (with change for), card machine or Pix. Anything else stays "não informado" (null).
 */
export function paymentFor(payments: unknown): CwPayment {
  if (!Array.isArray(payments) || !payments.length) return null;
  const live = payments.map(obj).filter(p => !VOID.has(String(p.status)));
  if (!live.length) return null;
  const due = live.filter(p => p.payment_type !== "online" && !SETTLED.has(String(p.status)));
  if (!due.length) return { method: "PAID", amountDueCents: null, changeForCents: null };
  const amounts = due.map(p => money(p.total));
  if (amounts.some(a => a === null || a < 0)) return null;
  const pending = (amounts as number[]).reduce((sum, a) => sum + a, 0);
  if (pending === 0) return { method: "PAID", amountDueCents: null, changeForCents: null };
  if (pending > 10_000_000) return null;
  const kinds = new Set(due.map(p => CARD.has(String(p.payment_method)) ? "CARD" : String(p.payment_method)));
  if (kinds.size !== 1) return null;
  const [kind] = kinds;
  if (kind === "money") {
    const change = money(due[0].change_for);
    return { method: "CASH", amountDueCents: pending,
      changeForCents: due.length === 1 && change !== null && change > pending && change <= 10_000_000 ? change : null };
  }
  if (kind === "CARD") return { method: "CARD", amountDueCents: pending, changeForCents: null };
  if (kind === "pix") return { method: "PIX", amountDueCents: pending, changeForCents: null };
  return null;
}

export type OrderItem = { quantity: number; name: string; details: string[] };

/** items[] { name, quantity, observation, options[] { name, quantity } } → what the courier checks. */
export function itemsFor(items: unknown): OrderItem[] | null {
  if (!Array.isArray(items)) return null;
  const count = (value: unknown) => typeof value === "number" && value >= 1 && value <= 99 ? Math.floor(value) : 1;
  const list = items.slice(0, 60).flatMap(raw => {
    const item = obj(raw);
    const name = clip(item.name, 120);
    if (!name) return [];
    const details = (Array.isArray(item.options) ? item.options : []).flatMap(raw => {
      const option = obj(raw);
      const label = clip(option.name, 150);
      if (!label) return [];
      const quantity = count(option.quantity);
      return [quantity > 1 ? `${quantity}x ${label}` : label];
    });
    const note = clip(item.observation, 150);
    if (note) details.push(`Obs.: ${note}`);
    return [{ quantity: count(item.quantity), name, details: details.slice(0, 12) }];
  });
  return list.length ? list : null;
}

/**
 * The customer's phone as the database takes it ("+55DDDNUMBER"), or the contact text in its place.
 * A marketplace customer (an iFood order that came through Cardápio Web) is never messaged by us.
 */
export function reachFor(customer: unknown, marketplace: string | null): { phone: string | null; contact: string | null } {
  if (marketplace) return { phone: null, contact: `Pelo app do ${marketplace}` };
  const c = obj(customer);
  const raw = clip(c.phone, 40);
  if (!raw) return { phone: null, contact: "Sem telefone no pedido" };
  const ddi = String(c.ddi ?? "").replace(/\D/g, "");
  const digits = raw.replace(/\D/g, "");
  if (ddi && ddi !== "55") return { phone: null, contact: clip(`+${ddi} ${raw}`, 80) };
  const national = digits.length === 12 || digits.length === 13 ? (digits.startsWith("55") ? digits.slice(2) : "") : digits;
  if (/^[1-9][1-9]\d{8,9}$/.test(national)) return { phone: `+55${national}`, contact: null };
  return { phone: null, contact: raw };
}

const MARKETPLACES: Record<string, string> = { ifood: "iFood" };
const located = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const minutesBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

export type SkipReason = "INVALID" | "NOT_DELIVERY" | "PLATFORM_DELIVERY" | "IFOOD_DIRECT";
/** place: what to search on the map when the order came without its point (null when it has one). */
export type OrderPlan = { import: ImportedOrder; status: string | null; number: string | null; place: AddressQuery | null }
  | { skip: SkipReason; status: string | null };

/**
 * GET /orders/{id} → import_order's arguments. Only delivery orders the store's own couriers take
 * (delivered_by merchant, or not said); an iFood order is left out when the store already gets its
 * iFood orders straight from iFood ([ifoodDirect]), so it never comes twice.
 */
export function orderToImport(payload: unknown, options: { ifoodDirect: boolean }): OrderPlan {
  const o = obj(payload);
  const status = typeof o.status === "string" ? o.status : null;
  const id = idText(o.id);
  if (!id) return { skip: "INVALID", status };
  if (o.order_type !== "delivery") return { skip: "NOT_DELIVERY", status };
  if (o.delivered_by != null && o.delivered_by !== "merchant") return { skip: "PLATFORM_DELIVERY", status };
  const marketplace = typeof o.sales_channel === "string" ? MARKETPLACES[o.sales_channel] ?? null : null;
  if (marketplace === "iFood" && options.ifoodDirect) return { skip: "IFOOD_DIRECT", status };

  const address = obj(o.delivery_address);
  const street = clip(address.street, 300);
  if (!street) return { skip: "INVALID", status };
  const number = clip(address.number, 30);
  const block = clip(address.address_block, 30), lot = clip(address.address_lot, 30);
  const complement = clip([clip(address.complement, 120), block ? `Qd. ${block}` : null, lot ? `Lt. ${lot}` : null]
    .filter(Boolean).join(" · "), 120);
  const lat = Number(address.latitude), lng = Number(address.longitude);
  const hasPoint = address.latitude != null && address.longitude != null && located(lat, lng);

  const landmark = clip(address.reference, 200);
  const notes = clip([landmark ? `Ref.: ${landmark}` : null, clip(o.observation, 400)].filter(Boolean).join(" · "), 500);

  // The promise: a scheduled order is due by the end of its window (ordered at its start); otherwise
  // the time Cardápio Web estimated, from when it was placed.
  const schedule = obj(o.schedule);
  const scheduled = o.order_timing === "scheduled" && isTime(schedule.scheduled_date_time_start)
    && isTime(schedule.scheduled_date_time_end);
  const orderedAt = scheduled ? schedule.scheduled_date_time_start as string : isTime(o.created_at) ? o.created_at : null;
  const promise = scheduled
    ? minutesBetween(schedule.scheduled_date_time_start as string, schedule.scheduled_date_time_end as string)
    : typeof o.estimated_time === "number" ? Math.round(o.estimated_time) : NaN;

  const customer = obj(o.customer);
  const reach = reachFor(customer, marketplace);
  const payment = paymentFor(o.payments);
  const items = itemsFor(o.items);
  const displayId = clip(o.display_id, 40);
  // A counter order typed by the store has no point: the webhook looks the address up (geocoding/mapbox).
  const city = clip(address.city, 120);
  const place = !hasPoint && number && city ? { street, number, city, neighborhood: clip(address.neighborhood, 120),
    state: clip(address.state, 2), postalCode: clip(address.postal_code, 9) } : null;

  return { status, number: displayId, place, import: {
    ...(items ? { p_items: items } : {}),
    p_external_id: id,
    p_source_app: marketplace,
    p_customer_name: clip(customer.name, 120) ?? "Cliente Cardápio Web",
    p_customer_phone: reach.phone,
    p_customer_contact: reach.contact,
    p_delivery_address: number ? `${street}, ${number}` : street,
    p_complement: complement,
    p_neighborhood: clip(address.neighborhood, 120),
    // orders.reference is the panel's "Nº do pedido": the number the store sees in Cardápio Web.
    p_reference: displayId,
    p_notes: notes,
    p_latitude: hasPoint ? lat : null,
    p_longitude: hasPoint ? lng : null,
    p_ordered_at: orderedAt,
    p_promised_minutes: promise >= 1 && promise <= 240 ? promise : null,
    p_payment_method: payment?.method ?? null,
    p_amount_due_cents: payment?.amountDueCents ?? null,
    p_change_for_cents: payment?.changeForCents ?? null,
  } };
}
