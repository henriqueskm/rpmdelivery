// iFood (módulo Logistics), fase 1: receber os pedidos de entrega própria da loja.
// Pure helpers for the Edge Function ifood-sync, kept apart so the unit tests run them without Deno.
// Docs: developer.ifood.com.br → Authentication (centralized), Events (polling) and Logistics
// (order structure). Nothing here logs or returns a customer's name, phone or address.

export const IFOOD_API = "https://merchant-api.ifood.com.br";
export const TOKEN_URL = `${IFOOD_API}/authentication/v1.0/oauth/token`;
// excludeHeartbeat: polling must not keep the store open in iFood (required for logistics apps).
export const POLLING_URL = `${IFOOD_API}/events/v1.0/events:polling?excludeHeartbeat=true`;
export const ACK_URL = `${IFOOD_API}/events/v1.0/events/acknowledgment`;
export const orderUrl = (orderId: string) => `${IFOOD_API}/logistics/v1.0/orders/${encodeURIComponent(orderId)}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type IfoodConfig = {
  clientId: string;
  clientSecret: string;
  /** RpmDelivery store id → iFood merchant id. Set by the platform operator, never by a store. */
  merchants: Map<string, string>;
};

/**
 * IFOOD_CLIENT_ID, IFOOD_CLIENT_SECRET and IFOOD_MERCHANTS ("storeUuid:merchantUuid,…").
 * Null when any is missing; a malformed pair is left out.
 */
export function readIfoodConfig(get: (name: string) => string | undefined): IfoodConfig | null {
  const clientId = get("IFOOD_CLIENT_ID")?.trim();
  const clientSecret = get("IFOOD_CLIENT_SECRET")?.trim();
  const merchants = new Map<string, string>();
  for (const pair of (get("IFOOD_MERCHANTS") ?? "").split(",")) {
    const [store, merchant, extra] = pair.trim().split(":").map(part => part.trim().toLowerCase());
    if (extra === undefined && store && merchant && UUID.test(store) && UUID.test(merchant)) merchants.set(store, merchant);
  }
  return clientId && clientSecret && merchants.size ? { clientId, clientSecret, merchants } : null;
}

export function tokenRequest(config: IfoodConfig): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grantType: "client_credentials", clientId: config.clientId, clientSecret: config.clientSecret }).toString(),
  };
}

/** { accessToken, expiresIn } → the token and when to stop using it (5 min early). */
export function parseToken(payload: unknown, now: number): { token: string; expiresAt: number } | null {
  const p = payload as { accessToken?: unknown; expiresIn?: unknown } | null;
  if (typeof p?.accessToken !== "string" || !p.accessToken) return null;
  const seconds = typeof p.expiresIn === "number" && p.expiresIn > 0 ? p.expiresIn : 3600;
  return { token: p.accessToken, expiresAt: now + Math.max(seconds - 300, 60) * 1000 };
}

export type IfoodEvent = { id: string; code: string; fullCode: string | null; orderId: string | null; merchantId: string | null };

/** The polling answer (200: array of events; 204: none). Anything without an id is dropped. */
export function parseEvents(payload: unknown): IfoodEvent[] {
  if (!Array.isArray(payload)) return [];
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
  return payload.flatMap(raw => {
    const e = raw as Record<string, unknown> | null;
    const id = text(e?.id);
    return id ? [{ id, code: text(e?.code) ?? "", fullCode: text(e?.fullCode), orderId: text(e?.orderId), merchantId: text(e?.merchantId) }] : [];
  });
}

export const isCancellation = (event: IfoodEvent) =>
  event.code === "CAN" || event.fullCode === "CANCELLED" || event.fullCode === "CANCELLATION_REQUEST_ACCEPTED";

/** iFood wants the customer's delivery code before the order counts as delivered (phase 3). */
export const isCodeRequest = (event: IfoodEvent) =>
  event.code === "DDCR" || event.fullCode === "DELIVERY_DROP_CODE_REQUESTED";

/**
 * What a batch of events asks for this store: orders to bring in (in the order they appeared),
 * orders cancelled and orders whose delivery needs the customer's code. An order cancelled in the same batch is not brought in. Events of another
 * merchant are ignored (the request is filtered by merchant, this is a second lock).
 */
export function planEvents(events: IfoodEvent[], merchantId: string) {
  const mine = events.filter(e => e.orderId && (!e.merchantId || e.merchantId.toLowerCase() === merchantId.toLowerCase()));
  const cancelled = [...new Set(mine.filter(isCancellation).map(e => e.orderId!))];
  const toImport = [...new Set(mine.filter(e => !isCancellation(e)).map(e => e.orderId!))].filter(id => !cancelled.includes(id));
  const codeRequested = [...new Set(mine.filter(isCodeRequest).map(e => e.orderId!))].filter(id => !cancelled.includes(id));
  return { toImport, cancelled, codeRequested };
}

const clip = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  // Control characters are refused by the database; a line break becomes a space.
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max).trim() : null;
};
const money = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : null;

/**
 * The contact the store calls. Marketplace customers are never messaged by us (iFood's terms), so
 * even a real mobile goes here and never into customer_phone: "0800 123 4567 · ID 12345678".
 */
export function contactFor(phone: unknown): string {
  const p = phone as { number?: unknown; localizer?: unknown } | null;
  const number = clip(p?.number, 40);
  const localizer = clip(p?.localizer, 30);
  if (!number) return "Pelo app do iFood";
  return clip(localizer ? `${number} · ID ${localizer}` : number, 80)!;
}

export type Payment = { method: "PAID" | "CASH" | "CARD" | "PIX"; amountDueCents: number | null; changeForCents: number | null } | null;

/**
 * pending = what the courier collects. Nothing pending: PAID. Pending with one way to pay at the door:
 * cash (with change), card machine or Pix. Anything else stays "não informado" (null), never a guess.
 */
export function paymentFor(payments: unknown): Payment {
  const p = payments as { pending?: unknown; methods?: unknown } | null;
  if (!p || typeof p !== "object") return null;
  const pending = money(p.pending);
  if (pending === null || pending < 0) return null;
  if (pending === 0) return { method: "PAID", amountDueCents: null, changeForCents: null };
  if (pending > 10_000_000) return null;
  const offline = (Array.isArray(p.methods) ? p.methods : []).filter(m => {
    const method = m as { prepaid?: unknown; type?: unknown } | null;
    return method && method.prepaid !== true && method.type !== "ONLINE";
  }) as { method?: unknown; cash?: { changeFor?: unknown } }[];
  const kinds = new Set(offline.map(m => m.method));
  if (kinds.size !== 1) return null;
  const [kind] = kinds;
  if (kind === "CASH") {
    const change = money(offline[0].cash?.changeFor);
    return { method: "CASH", amountDueCents: pending, changeForCents: change !== null && change > pending && change <= 10_000_000 ? change : null };
  }
  if (kind === "CREDIT" || kind === "DEBIT" || kind === "MEAL_VOUCHER" || kind === "FOOD_VOUCHER") {
    return { method: "CARD", amountDueCents: pending, changeForCents: null };
  }
  if (kind === "PIX") return { method: "PIX", amountDueCents: pending, changeForCents: null };
  return null;
}

export type OrderItem = { quantity: number; name: string; details: string[] };

/**
 * What the courier checks at the door: each item with its options and the customer's note. iFood's
 * order details: items[] { name, quantity, observations, options[] { name, quantity } } (older
 * payloads: subItems[]). Anything unreadable is left out; no item at all → null (the app shows none).
 */
export function itemsFor(items: unknown): OrderItem[] | null {
  if (!Array.isArray(items)) return null;
  const count = (value: unknown) => typeof value === "number" && value >= 1 && value <= 99 ? Math.floor(value) : 1;
  const list = items.slice(0, 60).flatMap(raw => {
    const item = obj(raw);
    const name = clip(item.name, 120);
    if (!name) return [];
    const extras = [...(Array.isArray(item.options) ? item.options : []), ...(Array.isArray(item.subItems) ? item.subItems : [])];
    const details = extras.flatMap(raw => {
      const option = obj(raw);
      const label = clip(option.name, 150);
      if (!label) return [];
      const quantity = count(option.quantity);
      return [quantity > 1 ? `${quantity}x ${label}` : label];
    });
    const note = clip(item.observations, 150);
    if (note) details.push(`Obs.: ${note}`);
    return [{ quantity: count(item.quantity), name, details: details.slice(0, 12) }];
  });
  return list.length ? list : null;
}

export type ImportArgs = {
  p_source: "IFOOD";
  p_source_app: "iFood";
  p_external_id: string;
  p_customer_name: string;
  p_customer_phone: null;
  p_customer_contact: string;
  p_delivery_address: string;
  p_complement: string | null;
  p_neighborhood: string | null;
  p_reference: string | null;
  p_notes: string | null;
  p_latitude: number | null;
  p_longitude: number | null;
  p_ordered_at: string | null;
  p_promised_minutes: number | null;
  p_payment_method: string | null;
  p_amount_due_cents: number | null;
  p_change_for_cents: number | null;
  /** Only when the order lists its items (import_order before 20261224120000 does not take it). */
  p_items?: OrderItem[];
};

export type OrderPlan = { import: ImportArgs } | { skip: "TAKEOUT" | "IFOOD_DELIVERY" | "INVALID" };

/** GET /logistics/v1.0/orders/{id} → import_order's arguments (without the store). */
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});

export function orderToImport(payload: unknown): OrderPlan {
  const o = obj(payload);
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : null;
  if (!id || id.length > 80) return { skip: "INVALID" };
  if (o.orderType && o.orderType !== "DELIVERY") return { skip: "TAKEOUT" };
  const delivery = obj(o.delivery);
  // Only the store's own couriers: iFood's couriers are iFood's to route.
  if (delivery.deliveredBy && delivery.deliveredBy !== "MERCHANT") return { skip: "IFOOD_DELIVERY" };
  const address = obj(delivery.deliveryAddress);
  const customer = obj(o.customer);

  const street = clip(address.streetName, 300);
  const number = clip(address.streetNumber, 30);
  const line = street ? (number ? `${street}, ${number}` : street) : clip(address.formattedAddress, 500);
  const name = clip(customer.name, 120) ?? "Cliente iFood";
  if (!line) return { skip: "INVALID" };

  const lat = obj(address.coordinates).latitude, lng = obj(address.coordinates).longitude;
  const located = typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    && !(lat === 0 && lng === 0);

  const createdAt = typeof o.createdAt === "string" && !Number.isNaN(Date.parse(o.createdAt)) ? o.createdAt : null;
  const due = typeof delivery.deliveryDateTime === "string" ? Date.parse(delivery.deliveryDateTime) : NaN;
  const promise = createdAt && !Number.isNaN(due) ? Math.round((due - Date.parse(createdAt)) / 60_000) : NaN;

  // orders.reference is the panel's "Nº do pedido": iFood's number, the one the store sees in the
  // gestor (#4468). The address's landmark goes to the notes, before the customer's own notes.
  const landmark = clip(address.reference, 200);
  const notes = clip([landmark ? `Ref.: ${landmark}` : null, clip(delivery.observations, 400)].filter(Boolean).join(" · "), 500);
  const payment = paymentFor(o.payments);
  const items = itemsFor(o.items);

  return { import: {
    ...(items ? { p_items: items } : {}),
    p_source: "IFOOD",
    p_source_app: "iFood",
    p_external_id: id,
    p_customer_name: name,
    p_customer_phone: null,
    p_customer_contact: contactFor(customer.phone),
    p_delivery_address: line,
    p_complement: clip(address.complement, 120),
    p_neighborhood: clip(address.neighborhood, 120),
    p_reference: clip(o.displayId, 40),
    p_notes: notes,
    p_latitude: located ? lat as number : null,
    p_longitude: located ? lng as number : null,
    p_ordered_at: createdAt,
    p_promised_minutes: promise >= 1 && promise <= 240 ? promise : null,
    p_payment_method: payment?.method ?? null,
    p_amount_due_cents: payment?.amountDueCents ?? null,
    p_change_for_cents: payment?.changeForCents ?? null,
  } };
}

/** iFood answers worth trying again on the next read (the events are not acknowledged). */
export const isTransient = (status: number) => status === 401 || status === 408 || status === 429 || status >= 500;

const BACKOFF_FIRST = 30_000;
const BACKOFF_MAX = 300_000;

/**
 * How long to leave iFood alone after a 429 ("too many requests"): its Retry-After header (seconds or an
 * HTTP date), else 30 s doubling with each 429 in a row ([streak] counts this one), never above 5 min.
 */
export function backoffMs(retryAfter: string | null, streak: number, now: number): number {
  const said = retryAfter?.trim();
  if (said) {
    const ms = /^\d+$/.test(said) ? Number(said) * 1000 : Date.parse(said) - now;
    if (Number.isFinite(ms)) return Math.min(Math.max(ms, 1000), BACKOFF_MAX);
  }
  return Math.min(BACKOFF_FIRST * 2 ** Math.max(streak - 1, 0), BACKOFF_MAX);
}

// ---------------------------------------------------------------------------------------------
// Phase 2: the order's progress, told to iFood (claim_ifood_actions / complete_ifood_action).
// ---------------------------------------------------------------------------------------------

export const ACTIONS = ["assignDriver", "goingToOrigin", "arrivedAtOrigin", "dispatch", "arrivedAtDestination"] as const;
export type IfoodAction = typeof ACTIONS[number];

export type ClaimedAction = {
  actionId: string;
  action: IfoodAction;
  /** iFood's order id. */
  orderId: string;
  /** Only with assignDriver: the courier as iFood shows them to the customer. */
  worker: { name: string | null; phone: string | null; vehicle: string } | null;
};

export type ActionOutcome = { outcome: "SENT" | "RETRY" | "FAILED"; error?: string };

/** "+5511912340071" → "11912340071" (DDD and number, as iFood takes it); null when it is not a BR mobile. */
export function workerPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  const local = digits.length === 13 && digits.startsWith("55") ? digits.slice(2) : digits;
  return /^[1-9]\d9\d{8}$/.test(local) ? local : null;
}

/** POST /logistics/v1.0/orders/{id}/{action}; assignDriver carries the courier. Throws INVALID_ACTION when it cannot be said. */
export function actionRequest(item: ClaimedAction): { url: string; init: RequestInit } {
  if (!ACTIONS.includes(item.action) || typeof item.orderId !== "string" || !item.orderId.trim()) throw new Error("INVALID_ACTION");
  const url = `${orderUrl(item.orderId.trim())}/${item.action}`;
  if (item.action !== "assignDriver") return { url, init: { method: "POST" } };
  const name = clip(item.worker?.name, 80);
  const phone = workerPhone(item.worker?.phone);
  if (!name || !phone) throw new Error("INVALID_ACTION");
  return { url, init: {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workerName: name, workerPhone: phone, workerVehicleType: item.worker?.vehicle || "MOTORCYCLE" }),
  } };
}

/**
 * 2xx: done. 409: iFood already has it (a courier already set, a step already passed): done, never
 * repeated. 401/408/429/5xx: try again on the next read. Anything else (400, 404, 422): given up.
 */
export function classifyActionResponse(status: number): ActionOutcome {
  if ((status >= 200 && status < 300) || status === 409) return { outcome: "SENT" };
  if (isTransient(status)) return { outcome: "RETRY", error: `HTTP ${status}` };
  return { outcome: "FAILED", error: `HTTP ${status}` };
}

// ---------------------------------------------------------------------------------------------
// Phase 3: the delivery code (Edge Function ifood-delivery-code). The code is never logged.
// ---------------------------------------------------------------------------------------------

/** The 4 digits the customer reads from the iFood app. */
export const isDeliveryCode = (code: unknown): code is string => typeof code === "string" && /^\d{4}$/.test(code);

export const arrivedUrl = (orderId: string) => `${orderUrl(orderId)}/arrivedAtDestination`;
export const verifyCodeUrl = (orderId: string) => `${orderUrl(orderId)}/verifyDeliveryCode`;

export function verifyCodeRequest(code: string): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) };
}

/** arrivedAtDestination sent at the door: done (2xx or 409, iFood already had it), try again, or refused. */
export function classifyArrival(status: number): "DONE" | "RETRY" | "REFUSED" {
  if ((status >= 200 && status < 300) || status === 409) return "DONE";
  return isTransient(status) ? "RETRY" : "REFUSED";
}

/**
 * verifyDeliveryCode's answer, with its body (parsed JSON, or null when empty):
 * - 2xx → VERIFIED, unless the body says {"success":false} (WRONG). iFood answers the right code with
 *   200 and an empty body (orders 9406 and 5303, 01/12): that is the confirmation, not a missing answer.
 * - 422 ORDER_ALREADY_CONFIRMED → VERIFIED: an earlier try was accepted and its answer was lost or misread.
 * - any other 400 / 422 → WRONG (the courier types it again; test order 7160 answered 400 to a made-up code).
 * - 401/408/429/5xx → RETRY (keep the digits); anything else → REFUSED.
 */
export function classifyVerification(status: number, payload: unknown): "VERIFIED" | "WRONG" | "RETRY" | "REFUSED" {
  const body = payload as { success?: unknown; code?: unknown } | null;
  if (status >= 200 && status < 300) return body?.success === false ? "WRONG" : "VERIFIED";
  if (status === 422 && body?.code === "ORDER_ALREADY_CONFIRMED") return "VERIFIED";
  if (status === 422 || status === 400) return "WRONG";
  return isTransient(status) ? "RETRY" : "REFUSED";
}
