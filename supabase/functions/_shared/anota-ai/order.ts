// Anota AI → RpmDelivery: the webhook's notification and the order it carries, read into
// import_order's arguments. Pure and dependency-free, so the unit tests import it. Nothing here logs
// or returns a customer's data beyond what goes into the order itself.
//
// Docs: Webhooks de pedidos (the order model: id, check, shortReference, createdAt, type, time_max,
// merchant, customer, payments, items, observation, salesChannel, deliveryAddress; the cancellation's
// { id, justification, canceled, merchant.id }) and Fluxo e transições de pedidos (check).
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
  const text = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9_-]{6,80}$/.test(text) ? text : null;
};

const money = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

// ---------------------------------------------------------------------------------------------
// The notification
// ---------------------------------------------------------------------------------------------

/** Which of the three webhooks called: orderAccept, orderUpdated or orderCancel (our ?event=). */
export type AnotaHook = "accept" | "update" | "cancel";
export const readHook = (value: string | null): AnotaHook | null =>
  value === "accept" || value === "update" || value === "cancel" ? value : null;

export type AnotaNotification = {
  hook: AnotaHook;
  orderId: string;
  /** The store's page in Anota AI (merchant.id): which link it belongs to. */
  pageId: string;
  /** The order's state; null when it does not say. A cancellation counts as 4. */
  check: number | null;
  /** The whole order (creation and updates carry it); null on a cancellation. */
  order: Json | null;
};

/** The webhook's body; null when it is not an order notification we can read. */
export function parseNotification(hook: AnotaHook, payload: unknown): AnotaNotification | null {
  const p = obj(payload);
  const orderId = idText(p.id) ?? idText(p._id);
  const pageId = idText(obj(p.merchant).id);
  if (!orderId || !pageId) return null;
  if (hook === "cancel" || p.canceled === true) return { hook, orderId, pageId, check: 4, order: null };
  const check = typeof p.check === "number" && Number.isInteger(p.check) ? p.check : null;
  return { hook, orderId, pageId, check, order: p };
}

/** The key that makes a redelivered notification a duplicate: the order, the hook and its state. */
export const notificationKey = (n: AnotaNotification) => `${n.orderId}:${n.hook}:${n.check ?? "x"}`.slice(0, 120);

/**
 * What an order's state asks of us. IMPORT: accepted by the store (1, in production) or ready (2), so
 * it is coming to our couriers. CANCEL: cancelled (4), denied (5) or dropped (-4 rejected, 41, 42).
 * DONE: finalized (3) there: the store closed it, nothing to bring. WAIT: anything else, such as
 * waiting for the store (0), scheduled (-2: it comes back as 1 when its time comes), awaiting payment
 * (-1) or a cancellation requested but not decided (6).
 */
export type StatusPlan = "IMPORT" | "CANCEL" | "WAIT" | "DONE";
export function planFor(check: number | null): StatusPlan {
  if (check === 1 || check === 2) return "IMPORT";
  if (check === 4 || check === 5 || check === -4 || check === 41 || check === 42) return "CANCEL";
  if (check === 3) return "DONE";
  return "WAIT";
}

// ---------------------------------------------------------------------------------------------
// The order
// ---------------------------------------------------------------------------------------------

export type AnotaPayment = { method: "PAID" | "CASH" | "CARD" | "PIX"; amountDueCents: number | null; changeForCents: number | null } | null;

const kindOf = (payment: Json): "CASH" | "CARD" | "PIX" | null => {
  const words = `${payment.code ?? ""} ${payment.name ?? ""}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/\bpix\b/.test(words)) return "PIX";
  if (/dinheiro|money|cash|especie/.test(words)) return "CASH";
  if (/cart|card|credit|debit|vale|voucher|refei|alimenta/.test(words)) return "CARD";
  return null;
};

/**
 * payments[] { name, code, value, changeFor, prepaid } → what the courier collects. All prepaid:
 * nothing. What is left with one way to pay at the door: cash (with change for), card machine or
 * Pix. Anything else stays "não informado" (null).
 */
export function paymentFor(payments: unknown): AnotaPayment {
  if (!Array.isArray(payments) || !payments.length) return null;
  const all = payments.map(obj);
  const due = all.filter(p => p.prepaid !== true);
  if (!due.length) return { method: "PAID", amountDueCents: null, changeForCents: null };
  const amounts = due.map(p => money(p.value));
  if (amounts.some(a => a === null || a < 0)) return null;
  const pending = (amounts as number[]).reduce((sum, a) => sum + a, 0);
  if (pending === 0) return { method: "PAID", amountDueCents: null, changeForCents: null };
  if (pending > 10_000_000) return null;
  const kinds = new Set(due.map(kindOf));
  if (kinds.size !== 1 || kinds.has(null)) return null;
  const [kind] = kinds as Set<"CASH" | "CARD" | "PIX">;
  if (kind === "CASH") {
    const change = money(due[0].changeFor);
    return { method: "CASH", amountDueCents: pending,
      changeForCents: due.length === 1 && change !== null && change > pending && change <= 10_000_000 ? change : null };
  }
  return { method: kind, amountDueCents: pending, changeForCents: null };
}

export type OrderItem = { quantity: number; name: string; details: string[] };

/** items[] { name, quantity, observation, subItems[] { name, quantity } } → what the courier checks. */
export function itemsFor(items: unknown): OrderItem[] | null {
  if (!Array.isArray(items)) return null;
  const count = (value: unknown) => typeof value === "number" && value >= 1 && value <= 99 ? Math.floor(value) : 1;
  const list = items.slice(0, 60).flatMap(raw => {
    const item = obj(raw);
    const name = clip(item.name, 120);
    if (!name) return [];
    const details = (Array.isArray(item.subItems) ? item.subItems : []).flatMap(raw => {
      const sub = obj(raw);
      const label = clip(sub.name, 150);
      if (!label) return [];
      const quantity = count(sub.quantity);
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
 * A marketplace customer (an iFood order that came through Anota AI) is never messaged by us.
 */
export function reachFor(customer: unknown, marketplace: string | null): { phone: string | null; contact: string | null } {
  if (marketplace) return { phone: null, contact: `Pelo app do ${marketplace}` };
  const raw = clip(obj(customer).phone, 40);
  if (!raw) return { phone: null, contact: "Sem telefone no pedido" };
  const digits = raw.replace(/\D/g, "");
  const national = digits.length === 12 || digits.length === 13 ? (digits.startsWith("55") ? digits.slice(2) : "") : digits;
  if (/^[1-9][1-9]\d{8,9}$/.test(national)) return { phone: `+55${national}`, contact: null };
  return { phone: null, contact: raw };
}

const located = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

export type SkipReason = "INVALID" | "NOT_DELIVERY" | "IFOOD_DIRECT";
export type OrderPlan = { import: ImportedOrder; number: string | null } | { skip: SkipReason };

/**
 * The order (as the webhook or GET /ping/get carries it) → import_order's arguments. Only delivery
 * orders; an iFood order is left out when the store already gets its iFood orders straight from iFood
 * ([ifoodDirect]), so it never comes twice.
 */
export function orderToImport(payload: unknown, options: { ifoodDirect: boolean }): OrderPlan {
  const o = obj(payload);
  const id = idText(o.id) ?? idText(o._id);
  if (!id) return { skip: "INVALID" };
  if (o.type !== "DELIVERY") return { skip: "NOT_DELIVERY" };
  const marketplace = o.salesChannel === "ifood" ? "iFood" : null;
  if (marketplace && options.ifoodDirect) return { skip: "IFOOD_DIRECT" };

  const address = obj(o.deliveryAddress);
  const street = clip(address.streetName, 300);
  const formatted = clip(address.formattedAddress, 300);
  if (!street && !formatted) return { skip: "INVALID" };
  const number = clip(address.streetNumber, 30);
  const point = obj(address.coordinates);
  const lat = Number(point.latitude), lng = Number(point.longitude);
  const hasPoint = point.latitude != null && point.longitude != null && located(lat, lng);

  const landmark = clip(address.reference, 200);
  const notes = clip([landmark ? `Ref.: ${landmark}` : null, clip(o.observation, 400)].filter(Boolean).join(" · "), 500);
  const orderedAt = isTime(o.createdAt) ? o.createdAt : null;
  const promise = orderedAt && isTime(o.time_max) ? Math.round((Date.parse(o.time_max) - Date.parse(orderedAt)) / 60_000) : NaN;

  const customer = obj(o.customer);
  const reach = reachFor(customer, marketplace);
  const payment = paymentFor(o.payments);
  const items = itemsFor(o.items);
  const shortReference = clip(o.shortReference, 40);

  return { number: shortReference, import: {
    ...(items ? { p_items: items } : {}),
    p_external_id: id,
    p_source_app: marketplace,
    p_customer_name: clip(customer.name, 120) ?? "Cliente Anota AI",
    p_customer_phone: reach.phone,
    p_customer_contact: reach.contact,
    p_delivery_address: street ? (number ? `${street}, ${number}` : street) : formatted!,
    p_complement: clip(address.complement, 120),
    p_neighborhood: clip(address.neighborhood, 120),
    // orders.reference is the panel's "Nº do pedido": the number the store sees in Anota AI.
    p_reference: shortReference,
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
