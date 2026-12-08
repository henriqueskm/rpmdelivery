// Open Delivery Logístico (Abrasel, spec v1.7.1): the RpmDelivery as the store's "Logistic Service".
// Pure helpers for the Edge Function open-delivery, kept apart so the unit tests run them without Deno.
// Spec: github.com/Abrasel-Nacional/opendelivery (openapi.yaml, tags logisticOrder, logisticsWebhook).
// Saipos: saipos-api-logistica.readme.io (same spec, events sent to its own URL, extra `metadata`).
//
// Who calls whom:
//   the store's system (Saipos, Suitable) → POST {base}/oauth/token, POST {base}/v1/logistics/delivery,
//     POST {base}/v1/logistics/cancel/{orderId}, GET {base}/v1/logistics/delivery/{orderId}, …
//   the RpmDelivery → the store's system: one signed event per change (PENDING … DELIVERY_FINISHED).
// One client id and secret per store (the spec asks for one pair per merchant): the token says which
// store is calling, and the same secret signs the events sent back to it.
// Nothing here logs or returns a customer's name, phone or address.

export type Provider = "SAIPOS" | "SUITABLE";

export type ProviderInfo = {
  /** orders.source_app: the name the store knows. */
  app: string;
  /** Production base of the provider's API; null while the provider has not given one (Suitable). */
  baseUrl: string | null;
  /** Where the events go, under the base. */
  eventPath: string;
};

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  SAIPOS: { app: "Saipos", baseUrl: "https://logistics-api.saipos.com", eventPath: "/delivery-tracking/tracking-event-webhook" },
  SUITABLE: { app: "Suitable", baseUrl: null, eventPath: "/v1/newLogisticEvent" },
};

/**
 * The events' URL. `override` is the base set for the platform (OPEN_DELIVERY_SAIPOS_BASE_URL): the
 * Saipos Developer shows another one, "URL base p/ requisições", for its test store. Only https.
 */
export function eventUrlFor(provider: Provider, override?: string | null): string | null {
  const base = (override?.trim() || PROVIDERS[provider].baseUrl)?.replace(/\/+$/, "");
  if (!base || !/^https:\/\/[^\s/]+/i.test(base)) return null;
  return `${base}${PROVIDERS[provider].eventPath}`;
}

export const isProvider = (value: unknown): value is Provider => value === "SAIPOS" || value === "SUITABLE";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});

/** Trimmed text with the control characters taken out and the length capped; null when empty. */
export function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max).trim() : null;
}

// =========================================================
// Routes
// =========================================================
export type OdCall =
  | { kind: "token" }
  | { kind: "newDelivery" }
  | { kind: "availability" }
  | { kind: "details"; orderId: string }
  | { kind: "cancel"; orderId: string }
  | { kind: "readyForPickup" | "orderPicked" | "finishDelivery" | "handleProblem"; orderId: string };
export type OdRoute = OdCall & { provider: Provider };

const ORDER_STEPS = ["readyForPickup", "orderPicked", "finishDelivery", "handleProblem", "cancel"] as const;
const PROVIDER_PATHS: Record<string, Provider> = { saipos: "SAIPOS", suitable: "SUITABLE" };

/**
 * The spec's route for a call to the function. Each system has its own base,
 * {project}/functions/v1/open-delivery/saipos (or /suitable), and calls the spec's routes under it:
 * /oauth/token, /v1/logistics/delivery, … Supabase hands the function the path after /functions/v1;
 * anything before the function's name is ignored. Null: no such route.
 */
export function routeFor(method: string, pathname: string): OdRoute | null {
  const at = pathname.indexOf("/open-delivery/");
  if (at < 0) return null;
  const parts = pathname.slice(at + "/open-delivery/".length).split("/").filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return ""; }
  });
  const provider = PROVIDER_PATHS[(parts.shift() ?? "").toLowerCase()];
  if (!provider) return null;
  const call = callFor(method, parts);
  return call ? { ...call, provider } : null;
}

function callFor(method: string, parts: string[]): OdCall | null {
  if (method === "POST" && parts.length === 2 && parts[0] === "oauth" && parts[1] === "token") return { kind: "token" };
  if (parts[0] !== "v1" || parts[1] !== "logistics") return null;
  const [, , step, orderId, ...rest] = parts;
  if (rest.length) return null;
  if (step === "delivery" && !orderId) return method === "POST" ? { kind: "newDelivery" } : null;
  if (step === "availability" && !orderId) return method === "POST" ? { kind: "availability" } : null;
  if (!orderId || orderId.length > 80) return null;
  if (step === "delivery") return method === "GET" ? { kind: "details", orderId } : null;
  const known = ORDER_STEPS.find(name => name === step);
  return known && method === "POST" ? { kind: known, orderId } : null;
}

// =========================================================
// Authentication: client credentials → a short-lived token, signed by us
// =========================================================
export type Credentials = { clientId: string; clientSecret: string };

const CLIENT_ID = /^[A-Za-z0-9._~-]{8,100}$/;

/**
 * POST /oauth/token. The spec sends application/x-www-form-urlencoded; JSON and HTTP Basic (RFC 6749
 * §2.3.1) are taken as well, since clients differ. Null: not a client_credentials request we can read.
 */
export function tokenCredentials(contentType: string | null, body: string, authorization: string | null): Credentials | null {
  let fields: Json = {};
  if ((contentType ?? "").toLowerCase().includes("application/json")) {
    try { fields = obj(JSON.parse(body)); } catch { return null; }
  } else {
    fields = Object.fromEntries(new URLSearchParams(body));
  }
  if (fields.grant_type !== "client_credentials") return null;
  let clientId = typeof fields.client_id === "string" ? fields.client_id.trim() : "";
  let clientSecret = typeof fields.client_secret === "string" ? fields.client_secret : "";
  const basic = authorization?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if ((!clientId || !clientSecret) && basic) {
    let decoded = "";
    try { decoded = atob(basic[1]); } catch { return null; }
    const colon = decoded.indexOf(":");
    if (colon > 0) {
      clientId = decodeURIComponent(decoded.slice(0, colon));
      clientSecret = decodeURIComponent(decoded.slice(colon + 1));
    }
  }
  if (!CLIENT_ID.test(clientId) || !clientSecret || clientSecret.length > 200) return null;
  return { clientId, clientSecret };
}

/** Same length and content, without stopping at the first difference. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64url = (text: string) => {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
};

async function hmac(key: string, data: string | Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, typeof data === "string" ? encoder.encode(data) : data));
}

/** X-App-Signature: lowercase hex HMAC-SHA256 of the exact body, with the store's client secret. */
export async function signBody(body: string, clientSecret: string): Promise<string> {
  return hex(await hmac(clientSecret, body));
}

/** A signed body from the other side (spec's webhooks), checked the same way. */
export async function validSignature(body: Uint8Array<ArrayBuffer>, signature: string | null, clientSecret: string): Promise<boolean> {
  const given = signature?.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!given || !clientSecret) return false;
  return sameText(given, hex(await hmac(clientSecret, body)));
}

export const TOKEN_SECONDS = 3600;

/**
 * Our access token: "od1.<payload>.<mac>", the payload naming the client id and the expiry, signed with
 * the platform's key (OPEN_DELIVERY_TOKEN_KEY). Nothing is stored; new credentials for a store (a new
 * client id) leave the old tokens pointing at nobody.
 */
export async function issueToken(key: string, clientId: string, nowMs: number) {
  const payload = base64url(encoder.encode(JSON.stringify({ c: clientId, e: Math.floor(nowMs / 1000) + TOKEN_SECONDS })));
  const mac = base64url(await hmac(key, `od1.${payload}`));
  return { access_token: `od1.${payload}.${mac}`, token_type: "bearer" as const, expires_in: TOKEN_SECONDS };
}

/** The client id of a valid, unexpired token in "Authorization: Bearer …"; null otherwise. */
export async function tokenClient(key: string, authorization: string | null, nowMs: number): Promise<string | null> {
  const token = authorization?.match(/^Bearer\s+(od1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i)?.[1];
  if (!token || !key) return null;
  const [, payload, mac] = token.split(".");
  if (!sameText(mac, base64url(await hmac(key, `od1.${payload}`)))) return null;
  let claims: Json = {};
  try { claims = obj(JSON.parse(new TextDecoder().decode(fromBase64url(payload)))); } catch { return null; }
  if (typeof claims.c !== "string" || !CLIENT_ID.test(claims.c)) return null;
  if (typeof claims.e !== "number" || claims.e * 1000 <= nowMs) return null;
  return claims.c;
}

/** A store's new client id and secret: random, url-safe, shown to the store once. */
export function newCredentials(): Credentials {
  const random = (size: number) => base64url(crypto.getRandomValues(new Uint8Array(size)));
  return { clientId: `rpm_${random(12)}`, clientSecret: random(32) };
}

// =========================================================
// POST /v1/logistics/delivery → import_order
// =========================================================
export type OrderItem = { quantity: number; name: string; details: string[] };

export type ImportArgs = {
  p_source: "OPEN_DELIVERY";
  p_source_app: string;
  p_external_id: string;
  p_customer_name: string;
  p_customer_phone: string | null;
  p_customer_contact: string | null;
  p_delivery_address: string;
  p_complement: string | null;
  p_neighborhood: string | null;
  p_reference: string | null;
  p_notes: string | null;
  p_latitude: number | null;
  p_longitude: number | null;
  p_ordered_at: string | null;
  p_promised_minutes: number | null;
  p_payment_method: "PAID" | "CASH" | "CARD" | "PIX" | null;
  p_amount_due_cents: number | null;
  p_change_for_cents: number | null;
  p_items?: OrderItem[];
};

export type NewDelivery = {
  orderId: string;
  displayId: string;
  merchant: { id: string; name: string };
  customerName: string;
  import: ImportArgs;
};

const cents = (price: unknown): number | null => {
  const value = obj(price).value;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100_000) return null;
  return Math.round(value * 100);
};

export type Payment = { method: "PAID" | "CASH" | "CARD" | "PIX"; amountDueCents: number | null; changeForCents: number | null } | null;

/**
 * What the courier collects. ONLINE: already paid. OFFLINE with one way to pay at the door: cash (with
 * the change the courier brings, so "troco para" = due + change), card machine or Pix. Several ways at
 * once, or none we know, stay "não informado" (null), never a guess.
 */
export function paymentFor(payments: unknown, totalOrderPrice: unknown): Payment {
  const p = obj(payments);
  if (p.method === "ONLINE") return { method: "PAID", amountDueCents: null, changeForCents: null };
  if (p.method !== "OFFLINE") return null;
  const ways = (Array.isArray(p.offlineMethod) ? p.offlineMethod : []).map(obj);
  const kinds = new Set(ways.map(way => way.type === "CREDIT" || way.type === "DEBIT" || way.type === "CREDIT_DEBIT"
    || way.type === "MEAL_VOUCHER" || way.type === "FOOD_VOUCHER" ? "CARD" : way.type));
  if (kinds.size !== 1) return null;
  const [kind] = kinds;
  if (kind !== "CASH" && kind !== "CARD" && kind !== "PIX") return null;
  const listed = ways.map(way => cents(way.amount));
  const due = listed.every(amount => amount !== null) ? listed.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) : cents(totalOrderPrice);
  if (due === null || due <= 0) return null;
  if (kind !== "CASH") return { method: kind, amountDueCents: due, changeForCents: null };
  const change = cents(p.change);
  return { method: "CASH", amountDueCents: due, changeForCents: change && change > 0 ? due + change : null };
}

export function itemsFor(items: unknown): OrderItem[] | null {
  if (!Array.isArray(items)) return null;
  const list = items.slice(0, 60).flatMap(raw => {
    const item = obj(raw);
    const name = clip(item.name, 120);
    if (!name) return [];
    const quantity = typeof item.quantity === "number" && item.quantity >= 1 && item.quantity <= 99 ? Math.floor(item.quantity) : 1;
    return [{ quantity, name, details: [] }];
  });
  return list.length ? list : null;
}

const nationalMobile = (value: string | null) => {
  if (!value || !/^\+?[0-9() .-]+$/.test(value)) return null;
  let digits = value.replace(/\D/g, "");
  if (value.trim().startsWith("+")) {
    if (!digits.startsWith("55")) return null;
    digits = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  return /^[1-9]\d9\d{8}$/.test(digits) ? `+55${digits}` : null;
};

// Orders a marketplace brought to the store's system: their customers are the marketplace's, whose
// terms do not let a third party message them. Only the contact the store calls is kept.
const MARKETPLACE = /ifood|99|keeta|rappi|aiq|uber|delivery ?much/i;

/**
 * Who the courier calls. A real mobile of the store's own customer goes to customer_phone (the
 * tracking link and WhatsApp reach it); a call-center number with a code, or a marketplace order's
 * phone, only to customer_contact.
 */
export function phoneFor(body: Json, app: string): { phone: string | null; contact: string | null } {
  const metadata = obj(body.metadata);
  const partner = obj(metadata.partnerData);
  const number = clip(body.customerPhone, 40) ?? clip(obj(obj(metadata.customer).phone).number, 40);
  const localizer = clip(body.customerPhoneLocalizer, 30) ?? clip(obj(obj(metadata.customer).phone).extension, 30);
  const partnerName = clip(partner.orderPartnerName, 60);
  const marketplace = !!partnerName && MARKETPLACE.test(partnerName);
  const mobile = nationalMobile(number);
  if (mobile && !localizer && !marketplace) return { phone: mobile, contact: null };
  if (!number) return { phone: null, contact: `Pelo ${partnerName ?? app}` };
  return { phone: null, contact: clip(localizer ? `${number} · ID ${localizer}` : number, 80) };
}

const located = (lat: unknown, lng: unknown) => typeof lat === "number" && typeof lng === "number"
  && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

export type DeliveryProblem = "ORDER_ID" | "MERCHANT" | "ADDRESS";

/**
 * The request's order, as import_order's arguments (without the store), or what is missing. `now` is
 * when the request came: the spec's deliveryLimit counts minutes from it.
 */
export function parseNewDelivery(payload: unknown, provider: Provider, nowMs: number): { delivery: NewDelivery } | { problem: DeliveryProblem } {
  const body = obj(payload);
  const app = PROVIDERS[provider].app;
  const orderId = clip(body.orderId, 80);
  if (!orderId || /\s/.test(orderId)) return { problem: "ORDER_ID" };
  const merchant = obj(body.merchant);
  const merchantId = clip(merchant.id, 100);
  if (!merchantId) return { problem: "MERCHANT" };
  const address = obj(body.deliveryAddress);
  const street = clip(address.street, 300);
  const number = clip(address.number, 30);
  if (!street) return { problem: "ADDRESS" };
  const line = number && !/^s\/?n$/i.test(number) ? `${street}, ${number}` : street;

  const displayId = clip(body.orderDisplayId, 40) ?? orderId.slice(0, 8);
  const customerName = clip(body.customerName, 120) ?? `Cliente ${app}`;
  const { phone, contact } = phoneFor(body, app);

  const limits = obj(body.limitTimes);
  const createdAt = typeof limits.orderCreatedAt === "string" && !Number.isNaN(Date.parse(limits.orderCreatedAt))
    ? new Date(limits.orderCreatedAt).toISOString() : null;
  const deliveryLimit = typeof limits.deliveryLimit === "number" && limits.deliveryLimit > 0 ? limits.deliveryLimit : null;
  const sinceOrder = createdAt ? Math.max(0, (nowMs - Date.parse(createdAt)) / 60_000) : 0;
  const promise = deliveryLimit === null ? NaN : Math.round(deliveryLimit + sinceOrder);

  const reference = clip(address.reference, 200);
  const notes = clip([
    reference ? `Ref.: ${reference}` : null,
    clip(address.instructions, 300),
    clip(body.specialInstructions, 300),
  ].filter(Boolean).join(" · "), 500);
  const payment = paymentFor(body.payments, body.totalOrderPrice);
  const items = itemsFor(body.items);

  return { delivery: {
    orderId,
    displayId,
    merchant: { id: merchantId, name: clip(merchant.name, 500) ?? app },
    customerName,
    import: {
      ...(items ? { p_items: items } : {}),
      p_source: "OPEN_DELIVERY",
      p_source_app: app,
      p_external_id: orderId,
      p_customer_name: customerName,
      p_customer_phone: phone,
      p_customer_contact: contact,
      p_delivery_address: line,
      p_complement: clip(address.complement, 120),
      p_neighborhood: clip(address.district, 120),
      p_reference: displayId,
      p_notes: notes,
      p_latitude: located(address.latitude, address.longitude) ? address.latitude as number : null,
      p_longitude: located(address.latitude, address.longitude) ? address.longitude as number : null,
      p_ordered_at: createdAt,
      p_promised_minutes: promise >= 1 && promise <= 240 ? promise : null,
      p_payment_method: payment?.method ?? null,
      p_amount_due_cents: payment?.amountDueCents ?? null,
      p_change_for_cents: payment?.changeForCents ?? null,
    },
  } };
}

/**
 * 202 to a new delivery. Acceptance (ACCEPTED, a courier on the order) comes later as an event, when
 * the store puts it on a route; rejectAfter leaves the store's whole promise for that, never less than
 * an hour, so the other side does not give up on an order that is only waiting for a courier.
 */
export function newDeliveryAnswer(deliveryId: string, nowMs: number, promisedMinutes: number | null) {
  const wait = Math.max(60, promisedMinutes ?? 0);
  return {
    deliveryId,
    event: "PENDING" as const,
    completion: {
      estimate: new Date(nowMs + 5 * 60_000).toISOString(),
      rejectAfter: new Date(nowMs + wait * 60_000).toISOString(),
    },
  };
}

export const CANCEL_REASONS = ["CONSUMER_CANCELLATION_REQUESTED", "NO_SHOW", "PROBLEM_AT_MERCHANT", "HIGH_ACCEPTANCE_TIME",
  "INCORRECT_ORDER_OR_PRODUCT_PICKUP", "PROBLEM_RESOLUTION", "DISCOMBINE_ORDER", "OTHER"] as const;
export type CancelReason = typeof CANCEL_REASONS[number];

/** POST /v1/logistics/cancel/{orderId}: the reason (required by the spec) and the store's note. */
export function parseCancel(payload: unknown): { reason: CancelReason; message: string | null } | null {
  const body = obj(payload);
  const reason = CANCEL_REASONS.find(known => known === body.reason);
  if (!reason) return null;
  return { reason, message: clip(body.message, 300) };
}

// =========================================================
// Events back to the store's system
// =========================================================
export const EVENT_TYPES = ["PENDING", "ACCEPTED", "REJECTED", "PICKUP_ONGOING", "ARRIVED_AT_MERCHANT", "ORDER_PICKED",
  "DELIVERY_ONGOING", "ARRIVED_AT_CUSTOMER", "ORDER_DELIVERED", "RETURNING_TO_MERCHANT", "RETURNED_TO_MERCHANT",
  "DELIVERY_FINISHED", "CANCELLED"] as const;
export type EventType = typeof EVENT_TYPES[number];

export const REJECTION_REASONS = ["PRICE_EXCEEDED", "VEHICLE_NOT_AVAILABLE", "NO_DELIVERYPERSON_AVAILABLE",
  "DOES_NOT_MEET_REQUESTED_TIMES", "REGION_NOT_SERVED", "OTHER"] as const;
export type RejectionReason = typeof REJECTION_REASONS[number];

export type EventInput = {
  type: EventType;
  at: string;
  deliveryId: string;
  orderId: string;
  displayId: string;
  merchant: { id: string; name: string };
  customerName: string;
  /** The store's words for a rejection or a cancellation (Saipos shows it on the order). */
  message?: string | null;
  rejection?: RejectionReason | null;
  courier?: { id: string; name: string; phone?: string | null } | null;
  position?: { latitude: number; longitude: number } | null;
  trackingUrl?: string | null;
  /** When the order was placed and the store's promise, for the ETA (eta, required from ACCEPTED on). */
  timing?: { orderedAt: string | null; promisedMinutes: number | null } | null;
};

/** The events that carry no courier, vehicle, price or ETA (the spec requires them on every other one). */
const WITHOUT_TRIP: readonly EventType[] = ["PENDING", "REJECTED", "CANCELLED"];
/** At the customer's door or later: the delivery's ETA is the event itself. */
const AT_CUSTOMER: readonly EventType[] = ["ARRIVED_AT_CUSTOMER", "ORDER_DELIVERED", "RETURNING_TO_MERCHANT",
  "RETURNED_TO_MERCHANT", "DELIVERY_FINISHED"];
/** Minutes to the door when the store's promise has already passed (or is unknown). */
export const FALLBACK_RIDE_MINUTES = 20;

/**
 * The ETA object (spec ETA, updateMethod ONLINE: sent again on every event). The courier takes the
 * order when the route starts, so pickup is the event's time. The door: the store's promise (ordered
 * at + promised minutes) while it is ahead, else FALLBACK_RIDE_MINUTES from now; the event's time once
 * the courier is at the door. maxDeliveryTime: the promise, never before the ETA.
 */
export function etaFor(type: EventType, atMs: number, timing?: EventInput["timing"]) {
  const ordered = timing?.orderedAt ? Date.parse(timing.orderedAt) : NaN;
  const minutes = timing?.promisedMinutes;
  const promise = Number.isFinite(ordered) && typeof minutes === "number" && minutes > 0 ? ordered + minutes * 60_000 : null;
  const door = AT_CUSTOMER.includes(type) ? atMs
    : promise !== null && promise > atMs ? promise : atMs + FALLBACK_RIDE_MINUTES * 60_000;
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    updateMethod: "ONLINE",
    pickupEtaInMinutes: 0,
    pickupEtaDatetime: iso(atMs),
    deliveryEtaInMinutes: Math.max(0, Math.round((door - atMs) / 60_000)),
    deliveryEtaDatetime: iso(door),
    maxDeliveryTime: iso(Math.max(door, promise ?? door)),
  };
}

/** The webhook's body (DeliveryEvent). Optional objects are left out, never sent as null (spec). */
export function eventBody(input: EventInput): string {
  const message = clip(input.message, 300);
  const event: Json = { type: input.type, datetime: new Date(input.at).toISOString() };
  if (message) event.message = message;
  if (input.type === "REJECTED") event.rejectionInfo = { reason: input.rejection ?? "OTHER" };
  const body: Json = {
    deliveryId: input.deliveryId,
    orderId: input.orderId,
    orderDisplayId: input.displayId,
    merchant: input.merchant,
    event,
    customerName: input.customerName,
  };
  // From ACCEPTED on, the spec requires vehicle, deliveryPrice, eta and deliveryPerson (Saipos answers
  // 400 without them). The price is what the RpmDelivery charges the store for this delivery: nothing
  // per delivery (the store pays its own courier).
  if (!WITHOUT_TRIP.includes(input.type)) {
    const courier = input.courier ?? { id: input.deliveryId, name: "Entregador", phone: null };
    const person: Json = { id: courier.id, name: clip(courier.name, 120) ?? "Entregador" };
    const phone = clip(courier.phone, 20);
    if (phone) person.phone = phone;
    body.vehicle = { type: "MOTORBIKE_BAG", container: "NORMAL" };
    body.deliveryPrice = { price: { value: 0, currency: "BRL" }, pricingList: "NORMAL", additionalPricePercentual: 0 };
    body.eta = etaFor(input.type, Date.parse(event.datetime as string), input.timing);
    body.deliveryPerson = person;
  }
  if (input.position && located(input.position.latitude, input.position.longitude)) {
    body.geoLocalization = { latitude: input.position.latitude, longitude: input.position.longitude };
  }
  if (input.trackingUrl) body.externalTrackingURL = input.trackingUrl;
  return JSON.stringify(body);
}

/** The signed POST of one event. X-App-Id: Saipos takes any text and asks for the company's name. */
export async function eventRequest(url: string, appId: string, merchantId: string, body: string, clientSecret: string) {
  return {
    url,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-app-id": appId,
        "x-app-merchantid": merchantId,
        "x-app-signature": await signBody(body, clientSecret),
      },
      body,
    } satisfies RequestInit,
  };
}

/**
 * 2xx: delivered. 400/404 (Saipos: "deliveryId … with orderId … not found", the order was dropped on
 * its side, e.g. after a timeout) and other 4xx: never again. 408, 429 and 5xx (Saipos warns of 504 at
 * lunch and dinner peaks): again later, with backoff.
 */
/**
 * What the other side said when it refused an event, for the event log: the problem's title/detail/
 * message (Saipos: "deliveryId … with orderId … not found!"), or the start of the text. Ids only, no
 * personal data is expected there; capped anyway.
 */
export function refusalReason(text: string): string | null {
  let reason: unknown = text;
  try {
    const value = obj(JSON.parse(text));
    reason = [value.title, value.detail, value.message, value.error].flat()
      .filter(part => typeof part === "string" && part.trim()).join(" · ") || text;
  } catch { /* not JSON: the text itself */ }
  return clip(reason, 200);
}

export function classifyEventResponse(status: number): "SENT" | "RETRY" | "FAILED" {
  if (status >= 200 && status < 300) return "SENT";
  if (status === 408 || status === 429 || status >= 500 || status === 0) return "RETRY";
  return "FAILED";
}

/** Next try after `attempts` failures: 15 s, 30 s, 1 min … up to 10 min, with up to 20% jitter. */
export function retryDelayMs(attempts: number, random = Math.random): number {
  const base = Math.min(600_000, 15_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(base * (1 + random() * 0.2));
}

/** The spec's error body (application/problem+json). */
export function problem(status: number, title: string) {
  return new Response(JSON.stringify({ title, status }), { status, headers: { "content-type": "application/problem+json" } });
}

// =========================================================
// The common outbox's steps → Open Delivery events
// =========================================================
/** An order as open_delivery_order (migration 20261226120000) answers it. */
export type OrderInfo = {
  orderId: string;
  deliveryId: string;
  externalOrderId: string;
  displayId: string;
  customerName: string;
  storeName: string;
  merchantId: string;
  status: string;
  /** It already left with a courier at least once. */
  dispatched: boolean;
  courier: { id: string; name: string | null } | null;
};

export function parseOrderInfo(value: unknown): OrderInfo | null {
  const v = obj(value);
  const text = (key: string) => (typeof v[key] === "string" && (v[key] as string).trim() ? v[key] as string : null);
  const ids = [text("orderId"), text("deliveryId"), text("externalOrderId"), text("merchantId"), text("status")];
  if (ids.some(id => id === null)) return null;
  const courier = obj(v.courier);
  return {
    orderId: ids[0]!, deliveryId: ids[1]!, externalOrderId: ids[2]!, merchantId: ids[3]!, status: ids[4]!,
    displayId: text("displayId") ?? ids[2]!.slice(0, 8),
    customerName: text("customerName") ?? "Cliente",
    storeName: text("storeName") ?? "Loja",
    dispatched: v.dispatched === true,
    courier: typeof courier.id === "string" ? { id: courier.id, name: typeof courier.name === "string" ? courier.name : null } : null,
  };
}

export type IntegrationAction = "COURIER_ASSIGNED" | "DISPATCHED" | "ARRIVED" | "DELIVERED" | "NOT_DELIVERED" | "CANCELLED";
export type EventPlan = { type: EventType; message?: string; rejection?: RejectionReason };

/**
 * What each step of the common outbox says, by Saipos' homologation: a courier on the order is
 * ACCEPTED, the departure DELIVERY_ONGOING ("Saiu para entrega" on its board), the stop DELIVERY_FINISHED
 * ("Finalizado"). A failed stop sends the courier back with the order (it may go out again on another
 * route, which says ACCEPTED and DELIVERY_ONGOING again). A cancellation in RpmDelivery before the
 * order ever left is the store turning the request down (REJECTED); after, CANCELLED.
 */
export function eventFor(action: IntegrationAction, dispatched: boolean): EventPlan {
  switch (action) {
    case "COURIER_ASSIGNED": return { type: "ACCEPTED" };
    case "DISPATCHED": return { type: "DELIVERY_ONGOING" };
    case "ARRIVED": return { type: "ARRIVED_AT_CUSTOMER" };
    case "DELIVERED": return { type: "DELIVERY_FINISHED" };
    case "NOT_DELIVERED": return { type: "RETURNING_TO_MERCHANT", message: "O entregador não conseguiu entregar e está voltando com o pedido." };
    case "CANCELLED": return dispatched
      ? { type: "CANCELLED", message: "A loja cancelou a entrega no RpmDelivery." }
      : { type: "REJECTED", rejection: "OTHER", message: "A loja recusou a entrega no RpmDelivery." };
  }
}

/** Where the delivery stands now, as an Open Delivery event (GET /v1/logistics/delivery/{orderId}). */
export function currentEvent(status: string, dispatched: boolean): EventType {
  switch (status) {
    case "ON_ROUTE": case "NEXT": return "DELIVERY_ONGOING";
    case "ATTEMPT_FAILED": case "RETURN_TO_STORE": return "RETURNING_TO_MERCHANT";
    case "DELIVERED": return "DELIVERY_FINISHED";
    case "CANCELLED": return dispatched ? "CANCELLED" : "REJECTED";
    default: return dispatched ? "ACCEPTED" : "PENDING";
  }
}

/** The answer to GET /v1/logistics/delivery/{orderId} (DeliveryOrderDetails, the last state only). */
export function detailsAnswer(info: OrderInfo, nowMs: number) {
  const type = currentEvent(info.status, info.dispatched);
  const body = JSON.parse(eventBody({
    type, at: new Date(nowMs).toISOString(), deliveryId: info.deliveryId, orderId: info.externalOrderId,
    displayId: info.displayId, merchant: { id: info.merchantId, name: info.storeName }, customerName: info.customerName,
    rejection: type === "REJECTED" ? "OTHER" : null,
    courier: info.courier ? { id: info.courier.id, name: info.courier.name ?? "Entregador" } : null,
  })) as Json;
  const { event, ...rest } = body;
  return { ...rest, events: [{ ...rest, event }] };
}

// =========================================================
// Connecting a store (Integrações page → open-delivery-connect)
// =========================================================
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MERCHANT_ID = /^[A-Za-z0-9._:-]{1,120}$/;

/** { restaurantId, provider, merchantId }: the Merchant ID the store copies from its system. */
export function readConnectBody(value: unknown): { restaurantId: string; provider: Provider; merchantId: string } | null {
  const body = obj(value);
  const merchantId = typeof body.merchantId === "string" ? body.merchantId.trim() : "";
  if (typeof body.restaurantId !== "string" || !UUID.test(body.restaurantId) || !isProvider(body.provider)
    || !MERCHANT_ID.test(merchantId)) return null;
  return { restaurantId: body.restaurantId, provider: body.provider, merchantId };
}

/** The base the store's system calls: {project}/functions/v1/open-delivery/saipos. */
export function partnerBaseUrl(supabaseUrl: string, provider: Provider): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/open-delivery/${provider.toLowerCase()}`;
}
