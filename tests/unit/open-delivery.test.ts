import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  classifyEventResponse,
  refusalReason,
  currentEvent,
  detailsAnswer,
  eventFor,
  parseOrderInfo,
  partnerBaseUrl,
  readConnectBody,
  eventBody,
  etaFor,
  eventRequest,
  eventUrlFor,
  issueToken,
  newCredentials,
  newDeliveryAnswer,
  parseCancel,
  parseNewDelivery,
  paymentFor,
  retryDelayMs,
  routeFor,
  signBody,
  tokenClient,
  tokenCredentials,
  validSignature,
} from "../../supabase/functions/_shared/open-delivery.ts";

const ORDER = "52122852-6626-11ed-9022-0242ac120002";
const MERCHANT = "b4e1f0c2-5a3e-4d7b-9a51-2f1e3c4d5a6b";
const NOW = Date.parse("2026-12-08T20:00:00Z");

// The spec's example for POST /v1/logistics/delivery, trimmed to what a Saipos order brings.
function saiposOrder(overrides: Record<string, unknown> = {}) {
  return {
    orderId: ORDER,
    orderDisplayId: "4321",
    merchant: { id: MERCHANT, name: "Pizzaria Teste" },
    pickupAddress: { country: "BR", state: "SP", city: "Itatiba", district: "Centro", street: "Rua da Loja", number: "10", postalCode: "13250000", complement: "" },
    deliveryAddress: {
      country: "BR", state: "SP", city: "Itatiba", district: "Jardim Ipê", street: "Rua das Flores", number: "123",
      postalCode: "13250001", complement: "Apto 4", reference: "Perto da padaria", latitude: -23.0051, longitude: -46.8392,
      instructions: "Tocar o interfone",
    },
    customerName: "Maria Souza",
    customerPhone: "(11) 98765-4321",
    returnToMerchant: false,
    canCombine: false,
    vehicle: { type: ["MOTORBIKE_BAG"], container: "NORMAL" },
    limitTimes: { pickupLimit: 20, deliveryLimit: 40, orderCreatedAt: "2026-12-08T19:50:00Z" },
    totalOrderPrice: { value: 62.5, currency: "BRL" },
    totalWeight: 0,
    payments: { method: "OFFLINE", offlineMethod: [{ type: "CASH", amount: { value: 62.5, currency: "BRL" } }], change: { value: 37.5, currency: "BRL" } },
    items: [{ name: "Pizza calabresa", quantity: 1 }, { name: "Refrigerante 2L", quantity: 2 }],
    specialInstructions: "Sem cebola",
    ...overrides,
  };
}

test("rotas: as do padrão, sob /open-delivery/<sistema>, com e sem /functions/v1", () => {
  const S = "/open-delivery/saipos";
  assert.deepEqual(routeFor("POST", `${S}/oauth/token`), { kind: "token", provider: "SAIPOS" });
  assert.deepEqual(routeFor("POST", "/functions/v1/open-delivery/saipos/v1/logistics/delivery"), { kind: "newDelivery", provider: "SAIPOS" });
  assert.deepEqual(routeFor("POST", "/open-delivery/Suitable/v1/logistics/delivery/"), { kind: "newDelivery", provider: "SUITABLE" });
  assert.deepEqual(routeFor("GET", `${S}/v1/logistics/delivery/${ORDER}`), { kind: "details", orderId: ORDER, provider: "SAIPOS" });
  assert.deepEqual(routeFor("POST", `${S}/v1/logistics/cancel/${ORDER}`), { kind: "cancel", orderId: ORDER, provider: "SAIPOS" });
  assert.deepEqual(routeFor("POST", `${S}/v1/logistics/readyForPickup/${ORDER}`), { kind: "readyForPickup", orderId: ORDER, provider: "SAIPOS" });
  assert.deepEqual(routeFor("POST", `${S}/v1/logistics/availability`), { kind: "availability", provider: "SAIPOS" });
  // No system, unknown system, wrong method, unknown step, extra segments: no route.
  assert.equal(routeFor("POST", "/open-delivery/v1/logistics/delivery"), null);
  assert.equal(routeFor("POST", "/open-delivery/ifood/v1/logistics/delivery"), null);
  assert.equal(routeFor("GET", `${S}/v1/logistics/delivery`), null);
  assert.equal(routeFor("POST", `${S}/v1/logistics/delivery/${ORDER}`), null);
  assert.equal(routeFor("GET", `${S}/oauth/token`), null);
  assert.equal(routeFor("POST", `${S}/v1/logistics/teleport/${ORDER}`), null);
  assert.equal(routeFor("POST", `${S}/v1/logistics/cancel/${ORDER}/x`), null);
  assert.equal(routeFor("POST", `${S}/v1/logistics/cancel`), null);
  assert.equal(routeFor("POST", S), null);
});

test("token: lê client credentials em form, JSON ou Basic; recusa outro grant", () => {
  const form = "grant_type=client_credentials&client_id=rpm_abcdefgh123&client_secret=s3cr%2Bt";
  assert.deepEqual(tokenCredentials("application/x-www-form-urlencoded", form, null), { clientId: "rpm_abcdefgh123", clientSecret: "s3cr+t" });
  assert.deepEqual(tokenCredentials("application/json", JSON.stringify({ grant_type: "client_credentials", client_id: "rpm_abcdefgh123", client_secret: "x" }), null),
    { clientId: "rpm_abcdefgh123", clientSecret: "x" });
  const basic = `Basic ${btoa("rpm_abcdefgh123:segredo")}`;
  assert.deepEqual(tokenCredentials("application/x-www-form-urlencoded", "grant_type=client_credentials", basic), { clientId: "rpm_abcdefgh123", clientSecret: "segredo" });
  assert.equal(tokenCredentials(null, "grant_type=password&client_id=rpm_abcdefgh123&client_secret=x", null), null);
  assert.equal(tokenCredentials(null, "grant_type=client_credentials&client_id=curto&client_secret=x", null), null);
  assert.equal(tokenCredentials(null, "grant_type=client_credentials&client_id=rpm_abcdefgh123", null), null);
  assert.equal(tokenCredentials("application/json", "{quebrado", null), null);
});

test("token: o nosso vale uma hora, só com a nossa chave e sem mexer", async () => {
  const issued = await issueToken("chave-da-plataforma", "rpm_abcdefgh123", NOW);
  assert.equal(issued.token_type, "bearer");
  assert.equal(issued.expires_in, 3600);
  const header = `Bearer ${issued.access_token}`;
  assert.equal(await tokenClient("chave-da-plataforma", header, NOW + 60_000), "rpm_abcdefgh123");
  assert.equal(await tokenClient("chave-da-plataforma", `bearer ${issued.access_token}`, NOW), "rpm_abcdefgh123");
  assert.equal(await tokenClient("chave-da-plataforma", header, NOW + 3600_000), null, "vencido");
  assert.equal(await tokenClient("outra-chave", header, NOW), null);
  const [prefix, , mac] = issued.access_token.split(".");
  const forged = btoa(JSON.stringify({ c: "rpm_outraloja999", e: NOW / 1000 + 3600 })).replace(/=+$/, "");
  assert.equal(await tokenClient("chave-da-plataforma", `Bearer ${prefix}.${forged}.${mac}`, NOW), null);
  assert.equal(await tokenClient("chave-da-plataforma", null, NOW), null);
  assert.equal(await tokenClient("chave-da-plataforma", "Basic abc", NOW), null);
});

test("credenciais novas: client id rpm_ legível e segredo longo, sempre diferentes", () => {
  const a = newCredentials(), b = newCredentials();
  assert.match(a.clientId, /^rpm_[A-Za-z0-9_-]{16}$/);
  assert.ok(a.clientSecret.length >= 40);
  assert.notEqual(a.clientId, b.clientId);
  assert.notEqual(a.clientSecret, b.clientSecret);
});

test("assinatura: HMAC-SHA256 hex do corpo exato com o client secret da loja", async () => {
  const body = eventBody({ type: "PENDING", at: "2026-12-08T20:00:00Z", deliveryId: "d1", orderId: ORDER, displayId: "4321",
    merchant: { id: MERCHANT, name: "Pizzaria" }, customerName: "Maria" });
  const expected = createHmac("sha256", "segredo-da-loja").update(body).digest("hex");
  assert.equal(await signBody(body, "segredo-da-loja"), expected);
  const bytes = new TextEncoder().encode(body);
  assert.equal(await validSignature(bytes, expected, "segredo-da-loja"), true);
  assert.equal(await validSignature(bytes, expected.toUpperCase(), "segredo-da-loja"), true);
  assert.equal(await validSignature(new TextEncoder().encode(body + " "), expected, "segredo-da-loja"), false);
  assert.equal(await validSignature(bytes, expected, "outro"), false);
  assert.equal(await validSignature(bytes, null, "segredo-da-loja"), false);
});

test("pedido novo: vira import_order com origem OPEN_DELIVERY, app Saipos e o orderId como código", () => {
  const parsed = parseNewDelivery(saiposOrder(), "SAIPOS", NOW);
  assert.ok("delivery" in parsed);
  const { delivery } = parsed;
  assert.equal(delivery.orderId, ORDER);
  assert.equal(delivery.displayId, "4321");
  assert.deepEqual(delivery.merchant, { id: MERCHANT, name: "Pizzaria Teste" });
  assert.deepEqual(delivery.import, {
    p_items: [{ quantity: 1, name: "Pizza calabresa", details: [] }, { quantity: 2, name: "Refrigerante 2L", details: [] }],
    p_source: "OPEN_DELIVERY",
    p_source_app: "Saipos",
    p_external_id: ORDER,
    p_customer_name: "Maria Souza",
    p_customer_phone: "+5511987654321",
    p_customer_contact: null,
    p_delivery_address: "Rua das Flores, 123",
    p_complement: "Apto 4",
    p_neighborhood: "Jardim Ipê",
    p_reference: "4321",
    p_notes: "Ref.: Perto da padaria · Tocar o interfone · Sem cebola",
    p_latitude: -23.0051,
    p_longitude: -46.8392,
    p_ordered_at: "2026-12-08T19:50:00.000Z",
    // 40 min from the request, which came 10 min after the order.
    p_promised_minutes: 50,
    p_payment_method: "CASH",
    p_amount_due_cents: 6250,
    p_change_for_cents: 10000,
  });
});

test("pedido novo: o que falta para entregar é recusado; o resto, sem chute", () => {
  assert.deepEqual(parseNewDelivery(saiposOrder({ orderId: "" }), "SAIPOS", NOW), { problem: "ORDER_ID" });
  assert.deepEqual(parseNewDelivery(saiposOrder({ merchant: { name: "x" } }), "SAIPOS", NOW), { problem: "MERCHANT" });
  assert.deepEqual(parseNewDelivery(saiposOrder({ deliveryAddress: { city: "Itatiba" } }), "SAIPOS", NOW), { problem: "ADDRESS" });

  const bare = parseNewDelivery({ orderId: ORDER, merchant: { id: MERCHANT }, deliveryAddress: { street: "Rua Sem Número", number: "S/N", latitude: 0, longitude: 0 } }, "SUITABLE", NOW);
  assert.ok("delivery" in bare);
  const args = bare.delivery.import;
  assert.equal(args.p_source_app, "Suitable");
  assert.equal(args.p_delivery_address, "Rua Sem Número");
  assert.equal(args.p_customer_name, "Cliente Suitable");
  assert.equal(args.p_customer_phone, null);
  assert.equal(args.p_customer_contact, "Pelo Suitable");
  assert.equal(args.p_reference, ORDER.slice(0, 8));
  assert.equal(args.p_latitude, null, "0,0 não é lugar");
  assert.equal(args.p_promised_minutes, null);
  assert.equal(args.p_payment_method, null);
  assert.equal(args.p_ordered_at, null);
  assert.equal("p_items" in args, false);
});

test("telefone: celular do cliente da loja vai para o WhatsApp; 0800 com código ou pedido de marketplace, só contato", () => {
  const phoneOf = (overrides: Record<string, unknown>) => {
    const parsed = parseNewDelivery(saiposOrder(overrides), "SAIPOS", NOW);
    assert.ok("delivery" in parsed);
    return [parsed.delivery.import.p_customer_phone, parsed.delivery.import.p_customer_contact];
  };
  assert.deepEqual(phoneOf({ customerPhone: "+55 11 98765-4321" }), ["+5511987654321", null]);
  assert.deepEqual(phoneOf({ customerPhone: "5511987654321" }), ["+5511987654321", null]);
  assert.deepEqual(phoneOf({ customerPhone: "0800 123 4567", customerPhoneLocalizer: "12345678" }), [null, "0800 123 4567 · ID 12345678"]);
  assert.deepEqual(phoneOf({ customerPhone: "11987654321", customerPhoneLocalizer: "999" }), [null, "11987654321 · ID 999"]);
  assert.deepEqual(phoneOf({ customerPhone: "1133334444" }), [null, "1133334444"], "fixo não recebe WhatsApp");
  assert.deepEqual(phoneOf({ customerPhone: "11987654321", metadata: { partnerData: { orderPartnerName: "iFood" } } }), [null, "11987654321"]);
  assert.deepEqual(phoneOf({ customerPhone: undefined, metadata: { customer: { phone: { number: "11912345678" } } } }), ["+5511912345678", null]);
  assert.deepEqual(phoneOf({ customerPhone: undefined, metadata: { partnerData: { orderPartnerName: "iFood" } } }), [null, "Pelo iFood"]);
});

test("pagamento: online pago; na porta só com um jeito de pagar; troco = valor + troco que o motoboy leva", () => {
  const brl = (value: number) => ({ value, currency: "BRL" });
  assert.deepEqual(paymentFor({ method: "ONLINE" }, brl(50)), { method: "PAID", amountDueCents: null, changeForCents: null });
  assert.deepEqual(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "PIX", amount: brl(42.9) }] }, brl(50)), { method: "PIX", amountDueCents: 4290, changeForCents: null });
  assert.deepEqual(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "CREDIT" }] }, brl(50)), { method: "CARD", amountDueCents: 5000, changeForCents: null });
  assert.deepEqual(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "DEBIT", amount: brl(20) }, { type: "MEAL_VOUCHER", amount: brl(30) }] }, brl(50)),
    { method: "CARD", amountDueCents: 5000, changeForCents: null });
  assert.deepEqual(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "CASH", amount: brl(50) }] }, brl(50)), { method: "CASH", amountDueCents: 5000, changeForCents: null });
  assert.equal(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "CASH", amount: brl(20) }, { type: "PIX", amount: brl(30) }] }, brl(50)), null, "misto");
  assert.equal(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "OTHER" }] }, brl(50)), null);
  assert.equal(paymentFor({ method: "OFFLINE", offlineMethod: [] }, brl(50)), null);
  assert.equal(paymentFor({ method: "OFFLINE", offlineMethod: [{ type: "PIX" }] }, undefined), null);
  assert.equal(paymentFor(undefined, brl(50)), null);
});

test("resposta 202: PENDING, e espera a promessa da loja (pelo menos 1 h) pelo motoboy", () => {
  assert.deepEqual(newDeliveryAnswer("d1", NOW, 50), {
    deliveryId: "d1", event: "PENDING",
    completion: { estimate: "2026-12-08T20:05:00.000Z", rejectAfter: "2026-12-08T21:00:00.000Z" },
  });
  assert.equal(newDeliveryAnswer("d1", NOW, 90).completion.rejectAfter, "2026-12-08T21:30:00.000Z");
});

test("cancelamento: motivo do padrão obrigatório, mensagem opcional", () => {
  assert.deepEqual(parseCancel({ reason: "CONSUMER_CANCELLATION_REQUESTED", message: " Cliente desistiu " }),
    { reason: "CONSUMER_CANCELLATION_REQUESTED", message: "Cliente desistiu" });
  assert.deepEqual(parseCancel({ reason: "OTHER" }), { reason: "OTHER", message: null });
  assert.equal(parseCancel({ reason: "QUALQUER" }), null);
  assert.equal(parseCancel(null), null);
});

test("evento: corpo do padrão, sem null; motoboy com veículo; recusa com motivo", () => {
  const base = { at: "2026-12-08T20:10:00-03:00", deliveryId: "d1", orderId: ORDER, displayId: "4321",
    merchant: { id: MERCHANT, name: "Pizzaria" }, customerName: "Maria" };
  assert.deepEqual(JSON.parse(eventBody({ ...base, type: "ACCEPTED", courier: { id: "c1", name: "João", phone: "+5511999990000" } })), {
    deliveryId: "d1", orderId: ORDER, orderDisplayId: "4321", merchant: { id: MERCHANT, name: "Pizzaria" },
    event: { type: "ACCEPTED", datetime: "2026-12-08T23:10:00.000Z" }, customerName: "Maria",
    vehicle: { type: "MOTORBIKE_BAG", container: "NORMAL" },
    deliveryPrice: { price: { value: 0, currency: "BRL" }, pricingList: "NORMAL", additionalPricePercentual: 0 },
    eta: { updateMethod: "ONLINE", pickupEtaInMinutes: 0, pickupEtaDatetime: "2026-12-08T23:10:00.000Z",
      deliveryEtaInMinutes: 20, deliveryEtaDatetime: "2026-12-08T23:30:00.000Z", maxDeliveryTime: "2026-12-08T23:30:00.000Z" },
    deliveryPerson: { id: "c1", name: "João", phone: "+5511999990000" },
  });
  const rejected = JSON.parse(eventBody({ ...base, type: "REJECTED", message: "Fora da área", rejection: "REGION_NOT_SERVED", courier: null, position: null }));
  assert.deepEqual(rejected.event, { type: "REJECTED", datetime: "2026-12-08T23:10:00.000Z", message: "Fora da área", rejectionInfo: { reason: "REGION_NOT_SERVED" } });
  assert.equal("deliveryPerson" in rejected, false);
  assert.equal("geoLocalization" in rejected, false);
  const moving = JSON.parse(eventBody({ ...base, type: "DELIVERY_ONGOING", position: { latitude: -23, longitude: -46.8 }, trackingUrl: "https://rpm.example/acompanhar/x" }));
  assert.deepEqual(moving.geoLocalization, { latitude: -23, longitude: -46.8 });
  assert.equal(moving.externalTrackingURL, "https://rpm.example/acompanhar/x");
  assert.deepEqual(JSON.parse(eventBody({ ...base, type: "REJECTED" })).event.rejectionInfo, { reason: "OTHER" });
  for (const type of ["PENDING", "REJECTED", "CANCELLED"] as const) {
    const quiet = JSON.parse(eventBody({ ...base, type, courier: { id: "c1", name: "João" } }));
    for (const key of ["vehicle", "deliveryPrice", "eta", "deliveryPerson"]) assert.equal(key in quiet, false, `${type} ${key}`);
  }
});

test("evento: de ACCEPTED em diante vai sempre com veículo, preço, previsão e entregador (a Saipos recusa sem)", () => {
  const base = { at: "2026-12-08T20:10:00-03:00", deliveryId: "d1", orderId: ORDER, displayId: "4321",
    merchant: { id: MERCHANT, name: "Pizzaria" }, customerName: "Maria" };
  for (const type of ["ACCEPTED", "DELIVERY_ONGOING", "ARRIVED_AT_CUSTOMER", "RETURNING_TO_MERCHANT", "DELIVERY_FINISHED"] as const) {
    const body = JSON.parse(eventBody({ ...base, type }));
    for (const key of ["vehicle", "deliveryPrice", "eta", "deliveryPerson"]) assert.ok(key in body, `${type} ${key}`);
    assert.deepEqual(body.deliveryPerson, { id: "d1", name: "Entregador" });
  }
  // Promessa da loja ainda à frente: é a previsão de chegada e o limite.
  const promised = JSON.parse(eventBody({ ...base, type: "DELIVERY_ONGOING",
    timing: { orderedAt: "2026-12-08T19:50:00-03:00", promisedMinutes: 45 } }));
  assert.equal(promised.eta.deliveryEtaDatetime, "2026-12-08T23:35:00.000Z");
  assert.equal(promised.eta.deliveryEtaInMinutes, 25);
  assert.equal(promised.eta.maxDeliveryTime, "2026-12-08T23:35:00.000Z");
  // Promessa vencida: 20 min a partir de agora; o limite nunca fica antes da previsão.
  const late = etaFor("ACCEPTED", Date.parse("2026-12-08T23:10:00Z"), { orderedAt: "2026-12-08T22:00:00Z", promisedMinutes: 40 });
  assert.equal(late.deliveryEtaDatetime, "2026-12-08T23:30:00.000Z");
  assert.equal(late.maxDeliveryTime, "2026-12-08T23:30:00.000Z");
  // Na porta ou depois: a previsão é o próprio evento.
  const done = etaFor("DELIVERY_FINISHED", Date.parse("2026-12-08T23:10:00Z"), { orderedAt: "2026-12-08T23:00:00Z", promisedMinutes: 40 });
  assert.equal(done.deliveryEtaDatetime, "2026-12-08T23:10:00.000Z");
  assert.equal(done.deliveryEtaInMinutes, 0);
  assert.equal(done.maxDeliveryTime, "2026-12-08T23:40:00.000Z");
});

test("recusa do evento: guarda o motivo da outra ponta, curto", () => {
  assert.equal(refusalReason('{"statusCode":400,"message":"deliveryId d1 with orderId o1 not found!"}'), "deliveryId d1 with orderId o1 not found!");
  assert.equal(refusalReason('{"title":"Bad Request","message":["vehicle must be an object","eta should not be empty"]}'),
    "Bad Request · vehicle must be an object · eta should not be empty");
  assert.equal(refusalReason("Bad Request"), "Bad Request");
  assert.equal(refusalReason(""), null);
  assert.equal(refusalReason("x".repeat(500))?.length, 200);
});

test("envio do evento: cabeçalhos X-App-* com a assinatura do corpo enviado", async () => {
  const body = eventBody({ type: "DELIVERY_FINISHED", at: "2026-12-08T20:40:00Z", deliveryId: "d1", orderId: ORDER, displayId: "4321",
    merchant: { id: MERCHANT, name: "Pizzaria" }, customerName: "Maria" });
  const { url, init } = await eventRequest("https://logistics-api.saipos.com/delivery-tracking/tracking-event-webhook", "RpmDelivery", MERCHANT, body, "segredo");
  assert.equal(url, "https://logistics-api.saipos.com/delivery-tracking/tracking-event-webhook");
  assert.equal(init.method, "POST");
  assert.equal(init.body, body);
  assert.deepEqual(init.headers, {
    "content-type": "application/json", "x-app-id": "RpmDelivery", "x-app-merchantid": MERCHANT,
    "x-app-signature": createHmac("sha256", "segredo").update(body).digest("hex"),
  });
});

test("resposta do evento: 2xx enviado; 400/404 desiste; 408, 429 e 5xx tenta de novo com espera crescente", () => {
  assert.equal(classifyEventResponse(200), "SENT");
  assert.equal(classifyEventResponse(204), "SENT");
  assert.equal(classifyEventResponse(400), "FAILED");
  assert.equal(classifyEventResponse(401), "FAILED");
  assert.equal(classifyEventResponse(404), "FAILED");
  assert.equal(classifyEventResponse(408), "RETRY");
  assert.equal(classifyEventResponse(429), "RETRY");
  assert.equal(classifyEventResponse(504), "RETRY");
  assert.equal(classifyEventResponse(0), "RETRY");
  assert.equal(retryDelayMs(1, () => 0), 15_000);
  assert.equal(retryDelayMs(3, () => 0), 60_000);
  assert.equal(retryDelayMs(20, () => 0), 600_000);
  assert.equal(retryDelayMs(1, () => 1), 18_000);
});

test("endereço dos eventos: produção da Saipos, ou a base do ambiente de teste; só https", () => {
  assert.equal(eventUrlFor("SAIPOS"), "https://logistics-api.saipos.com/delivery-tracking/tracking-event-webhook");
  assert.equal(eventUrlFor("SAIPOS", "https://homolog.exemplo.com/"), "https://homolog.exemplo.com/delivery-tracking/tracking-event-webhook");
  assert.equal(eventUrlFor("SAIPOS", "  "), "https://logistics-api.saipos.com/delivery-tracking/tracking-event-webhook");
  assert.equal(eventUrlFor("SAIPOS", "http://inseguro.exemplo.com"), null);
  assert.equal(eventUrlFor("SUITABLE"), null, "a Suitable ainda não deu a base");
  assert.equal(eventUrlFor("SUITABLE", "https://api.suitable.exemplo"), "https://api.suitable.exemplo/v1/newLogisticEvent");
});

const INFO = { orderId: "o-1", deliveryId: "d-1", externalOrderId: ORDER, displayId: "4321", customerName: "Maria",
  storeName: "Pizzaria", merchantId: MERCHANT, status: "ON_ROUTE", dispatched: true, courier: { id: "c-1", name: "João" }, createdAt: "x" };

test("fila comum → eventos: aceito, saiu, chegou, finalizado; cancelar antes de sair é recusa", () => {
  assert.deepEqual(eventFor("COURIER_ASSIGNED", false), { type: "ACCEPTED" });
  assert.deepEqual(eventFor("DISPATCHED", true), { type: "DELIVERY_ONGOING" });
  assert.deepEqual(eventFor("ARRIVED", true), { type: "ARRIVED_AT_CUSTOMER" });
  assert.deepEqual(eventFor("DELIVERED", true), { type: "DELIVERY_FINISHED" });
  assert.equal(eventFor("NOT_DELIVERED", true).type, "RETURNING_TO_MERCHANT");
  assert.equal(eventFor("CANCELLED", true).type, "CANCELLED");
  assert.match(eventFor("CANCELLED", true).message ?? "", /cancelou/);
  assert.deepEqual(eventFor("CANCELLED", false), { type: "REJECTED", rejection: "OTHER", message: "A loja recusou a entrega no RpmDelivery." });
});

test("situação atual da entrega como evento do padrão", () => {
  assert.equal(currentEvent("WAITING", false), "PENDING");
  assert.equal(currentEvent("ASSIGNED", false), "PENDING");
  assert.equal(currentEvent("ASSIGNED", true), "ACCEPTED");
  assert.equal(currentEvent("ON_ROUTE", true), "DELIVERY_ONGOING");
  assert.equal(currentEvent("NEXT", true), "DELIVERY_ONGOING");
  assert.equal(currentEvent("ATTEMPT_FAILED", true), "RETURNING_TO_MERCHANT");
  assert.equal(currentEvent("DELIVERED", true), "DELIVERY_FINISHED");
  assert.equal(currentEvent("CANCELLED", false), "REJECTED");
  assert.equal(currentEvent("CANCELLED", true), "CANCELLED");
});

test("pedido lido do banco: ids obrigatórios, o resto com padrão", () => {
  const info = parseOrderInfo(INFO);
  assert.equal(info?.externalOrderId, ORDER);
  assert.deepEqual(info?.courier, { id: "c-1", name: "João" });
  assert.equal(parseOrderInfo({ ...INFO, deliveryId: null }), null);
  assert.equal(parseOrderInfo(null), null);
  const bare = parseOrderInfo({ ...INFO, displayId: null, customerName: "", storeName: null, courier: null, dispatched: "sim" });
  assert.deepEqual([bare?.displayId, bare?.customerName, bare?.storeName, bare?.courier, bare?.dispatched],
    [ORDER.slice(0, 8), "Cliente", "Loja", null, false]);
});

test("detalhes: o último evento, com o motoboy e a loja", () => {
  const info = parseOrderInfo(INFO)!;
  const answer = detailsAnswer(info, NOW) as Record<string, unknown> & { events: { event: { type: string } }[] };
  assert.equal(answer.deliveryId, "d-1");
  assert.equal(answer.orderId, ORDER);
  assert.deepEqual(answer.merchant, { id: MERCHANT, name: "Pizzaria" });
  assert.deepEqual(answer.deliveryPerson, { id: "c-1", name: "João" });
  assert.equal(answer.events.length, 1);
  assert.equal(answer.events[0].event.type, "DELIVERY_ONGOING");
  assert.equal("event" in answer, false);
});

test("ligar a loja: Merchant ID sem espaço, loja e sistema válidos; base por sistema", () => {
  const store = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(readConnectBody({ restaurantId: store, provider: "SAIPOS", merchantId: " 101092 " }),
    { restaurantId: store, provider: "SAIPOS", merchantId: "101092" });
  assert.equal(readConnectBody({ restaurantId: store, provider: "IFOOD", merchantId: "1" }), null);
  assert.equal(readConnectBody({ restaurantId: "x", provider: "SAIPOS", merchantId: "1" }), null);
  assert.equal(readConnectBody({ restaurantId: store, provider: "SAIPOS", merchantId: "com espaço" }), null);
  assert.equal(readConnectBody({ restaurantId: store, provider: "SAIPOS", merchantId: "" }), null);
  assert.equal(partnerBaseUrl("https://abc.supabase.co/", "SAIPOS"), "https://abc.supabase.co/functions/v1/open-delivery/saipos");
  assert.equal(partnerBaseUrl("https://abc.supabase.co", "SUITABLE"), "https://abc.supabase.co/functions/v1/open-delivery/suitable");
});
