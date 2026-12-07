import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actionRequest, arrivedUrl, backoffMs, classifyActionResponse, classifyArrival, classifyVerification, contactFor, isDeliveryCode,
  verifyCodeRequest, verifyCodeUrl, orderToImport, parseEvents, parseToken, paymentFor, planEvents,
  itemsFor, readIfoodConfig, tokenRequest, workerPhone,
} from "../../supabase/functions/_shared/ifood.ts";
import { readSyncAnswer, syncAlerts } from "../../lib/ifood/sync.ts";

const STORE = "11111111-1111-4111-8111-111111111111";
const MERCHANT = "8f4ed43f-84d5-40ff-be19-9cc661fc9090";
const env = (values: Record<string, string>) => (name: string) => values[name];

test("configuração: credenciais e o vínculo loja → loja do iFood feito pela plataforma", () => {
  const config = readIfoodConfig(env({ IFOOD_CLIENT_ID: " id ", IFOOD_CLIENT_SECRET: "s", IFOOD_MERCHANTS: ` ${STORE}:${MERCHANT.toUpperCase()} , ruim:x, a:b:c` }));
  assert.equal(config?.clientId, "id");
  assert.deepEqual([...config!.merchants], [[STORE, MERCHANT]]);
  assert.equal(readIfoodConfig(env({ IFOOD_CLIENT_ID: "id", IFOOD_CLIENT_SECRET: "s" })), null);
  assert.equal(readIfoodConfig(env({ IFOOD_CLIENT_ID: "id", IFOOD_MERCHANTS: `${STORE}:${MERCHANT}` })), null);
});

test("token: client_credentials em formulário, e renovado 5 min antes de vencer", () => {
  const request = tokenRequest({ clientId: "id", clientSecret: "s&x", merchants: new Map() });
  assert.equal(request.body, "grantType=client_credentials&clientId=id&clientSecret=s%26x");
  assert.deepEqual(parseToken({ accessToken: "t", expiresIn: 21600 }, 0), { token: "t", expiresAt: 21300_000 });
  assert.equal(parseToken({ expiresIn: 10 }, 0), null);
});

test("eventos: pedidos novos para trazer e cancelados; outra loja é ignorada", () => {
  const events = parseEvents([
    { id: "e1", code: "PLC", fullCode: "PLACED", orderId: "o1", merchantId: MERCHANT },
    { id: "e2", code: "CFM", orderId: "o1", merchantId: MERCHANT },
    { id: "e3", code: "PLC", orderId: "o2", merchantId: MERCHANT },
    { id: "e4", code: "CAN", fullCode: "CANCELLED", orderId: "o2", merchantId: MERCHANT },
    { id: "e5", code: "CAN", orderId: "o3" },
    { id: "e6", code: "PLC", orderId: "o4", merchantId: "outra" },
    { code: "PLC", orderId: "sem-id" },
    "lixo",
  ]);
  assert.equal(events.length, 6);
  assert.deepEqual(planEvents(events, MERCHANT), { toImport: ["o1"], cancelled: ["o2", "o3"], codeRequested: [] });
  assert.deepEqual(parseEvents(null), []);
});

const order = {
  id: "9c964c28-c833-44bb-9457-9b9accca3a6c", displayId: "1234", orderType: "DELIVERY", createdAt: "2026-11-30T19:00:00.000Z",
  customer: { name: "João  Silva", phone: { number: "0800 123 4567", localizer: "12345678" } },
  payments: { prepaid: 0, pending: 89.99, methods: [{ value: 89.99, method: "CASH", type: "OFFLINE", cash: { changeFor: 100 } }] },
  delivery: {
    deliveredBy: "MERCHANT", deliveryDateTime: "2026-11-30T19:45:00.000Z", observations: "Interfone\nquebrado",
    deliveryAddress: { streetName: "Rua Exemplo", streetNumber: "123", complement: "Apto 501", neighborhood: "Centro",
      reference: "Perto da praça", coordinates: { latitude: -23.5505, longitude: -46.6333 } },
  },
};

test("pedido: entrega própria vira import_order com origem IFOOD, sem celular do cliente", () => {
  assert.deepEqual(orderToImport(order), { import: {
    p_source: "IFOOD", p_source_app: "iFood", p_external_id: order.id,
    p_customer_name: "João Silva", p_customer_phone: null, p_customer_contact: "0800 123 4567 · ID 12345678",
    p_delivery_address: "Rua Exemplo, 123", p_complement: "Apto 501", p_neighborhood: "Centro", p_reference: "1234",
    p_notes: "Ref.: Perto da praça · Interfone quebrado", p_latitude: -23.5505, p_longitude: -46.6333,
    p_ordered_at: order.createdAt, p_promised_minutes: 45,
    p_payment_method: "CASH", p_amount_due_cents: 8999, p_change_for_cents: 10000,
  } });
});

test("pedido: retirada e entrega do iFood não entram; sem endereço é inválido", () => {
  assert.deepEqual(orderToImport({ ...order, orderType: "TAKEOUT" }), { skip: "TAKEOUT" });
  assert.deepEqual(orderToImport({ ...order, delivery: { ...order.delivery, deliveredBy: "IFOOD" } }), { skip: "IFOOD_DELIVERY" });
  assert.deepEqual(orderToImport({ ...order, delivery: { ...order.delivery, deliveryAddress: {} } }), { skip: "INVALID" });
  assert.deepEqual(orderToImport({ ...order, id: "" }), { skip: "INVALID" });
  assert.deepEqual(orderToImport(null), { skip: "INVALID" });
});

test("pedido: endereço formatado, sem ponto no mapa (0,0) e prazo fora de 1–240 min", () => {
  const plan = orderToImport({ ...order, delivery: { deliveredBy: "MERCHANT", deliveryDateTime: "2026-12-01T19:00:00.000Z",
    deliveryAddress: { formattedAddress: "Av. Brasil, 50 - Centro", coordinates: { latitude: 0, longitude: 0 } } } });
  assert.ok("import" in plan);
  assert.equal(plan.import.p_delivery_address, "Av. Brasil, 50 - Centro");
  assert.equal(plan.import.p_latitude, null);
  assert.equal(plan.import.p_promised_minutes, null);
  assert.equal(plan.import.p_notes, null);
  assert.equal(plan.import.p_reference, "1234");
});

test("itens: nome, quantidade, adicionais e observação, para o motoboy conferir na porta", () => {
  const plan = orderToImport({ ...order, items: [
    { name: "X-Bacon", quantity: 2, observations: "sem picles", options: [{ name: "Cheddar", quantity: 1 }, { name: "Bacon extra", quantity: 2 }] },
    { name: "Pizza", quantity: 1, subItems: [{ name: "1/2 Calabresa" }] },
    { quantity: 3 },
  ] });
  assert.ok("import" in plan);
  assert.deepEqual(plan.import.p_items, [
    { quantity: 2, name: "X-Bacon", details: ["Cheddar", "2x Bacon extra", "Obs.: sem picles"] },
    { quantity: 1, name: "Pizza", details: ["1/2 Calabresa"] },
  ]);
  // Without items (or none readable) the order goes in without the field: the app shows no list.
  assert.equal("p_items" in (orderToImport(order) as { import: object }).import, false);
  assert.equal(itemsFor([{ quantity: 1 }]), null);
  assert.equal(itemsFor("x"), null);
  assert.equal(itemsFor([{ name: "Água", quantity: 500 }])![0].quantity, 1);
});

test("contato: sempre o do app, nunca como celular (não mandamos WhatsApp a cliente do iFood)", () => {
  assert.equal(contactFor({ number: "0800 123 4567" }), "0800 123 4567");
  assert.equal(contactFor({ number: "11987654321", localizer: "99" }), "11987654321 · ID 99");
  assert.equal(contactFor(null), "Pelo app do iFood");
});

test("pagamento: pago, dinheiro com troco, cartão, Pix; o resto fica sem informar", () => {
  assert.deepEqual(paymentFor({ pending: 0, methods: [{ method: "CREDIT", type: "ONLINE", prepaid: true }] }),
    { method: "PAID", amountDueCents: null, changeForCents: null });
  assert.deepEqual(paymentFor({ pending: 50, methods: [{ method: "CASH", type: "OFFLINE", cash: { changeFor: 40 } }] }),
    { method: "CASH", amountDueCents: 5000, changeForCents: null });
  assert.deepEqual(paymentFor({ pending: 50, methods: [{ method: "DEBIT", type: "OFFLINE" }] }),
    { method: "CARD", amountDueCents: 5000, changeForCents: null });
  assert.deepEqual(paymentFor({ pending: 50, methods: [{ method: "PIX", type: "OFFLINE" }] }),
    { method: "PIX", amountDueCents: 5000, changeForCents: null });
  assert.equal(paymentFor({ pending: 50, methods: [{ method: "CASH", type: "OFFLINE" }, { method: "PIX", type: "OFFLINE" }] }), null);
  assert.equal(paymentFor({ pending: 50, methods: [{ method: "GIFT_CARD", type: "OFFLINE" }] }), null);
  assert.equal(paymentFor(undefined), null);
});

test("painel: para de perguntar quando a loja não está ligada ao iFood", () => {
  assert.deepEqual(readSyncAnswer(200, { linked: false }), { kind: "stop" });
  assert.deepEqual(readSyncAnswer(404, null), { kind: "stop" });
  assert.deepEqual(readSyncAnswer(503, null), { kind: "stop" });
  assert.deepEqual(readSyncAnswer(502, { error: "IFOOD_UNREACHABLE" }), { kind: "error" });
  assert.deepEqual(readSyncAnswer(0, null), { kind: "error" });
  assert.deepEqual(readSyncAnswer(200, { polled: true, imported: 2, failed: -1 }),
    { kind: "ok", counts: { polled: true, imported: 2, failed: 0, cancelled: 0, cancelledOnRoute: 0, statusFailed: 0 } });
  // Reading the events failed after the read: the progress sent still counts.
  assert.deepEqual(readSyncAnswer(502, { error: "IFOOD_ACK_FAILED", polled: true, statusFailed: 1 }),
    { kind: "error", counts: { polled: true, imported: 0, failed: 0, cancelled: 0, cancelledOnRoute: 0, statusFailed: 1 } });
});

test("painel: avisa pedido que não entrou, cancelado em rota e andamento recusado", () => {
  assert.deepEqual(syncAlerts({ polled: true, imported: 3, failed: 0, cancelled: 1, cancelledOnRoute: 0, statusFailed: 0 }), []);
  assert.deepEqual(syncAlerts({ polled: true, imported: 0, failed: 2, cancelled: 0, cancelledOnRoute: 1, statusFailed: 1 }), [
    "2 pedidos do iFood não entraram no painel. Confira no gestor do iFood e cadastre à mão.",
    "O iFood cancelou 1 pedido que já está em rota. Avise o motoboy.",
    "O iFood não aceitou um aviso de andamento da entrega. Confira o pedido no gestor do iFood.",
  ]);
});

const assign = { actionId: "a1", action: "assignDriver", orderId: " ord-1 ",
  worker: { name: "Carlos  da Silva", phone: "+5511912340071", vehicle: "MOTORCYCLE" } } as const;

test("andamento: assignDriver leva nome, celular (DDD + número) e veículo do motoboy", () => {
  const request = actionRequest(assign);
  assert.equal(request.url, "https://merchant-api.ifood.com.br/logistics/v1.0/orders/ord-1/assignDriver");
  assert.equal(request.init.method, "POST");
  assert.deepEqual(JSON.parse(String(request.init.body)),
    { workerName: "Carlos da Silva", workerPhone: "11912340071", workerVehicleType: "MOTORCYCLE" });
});

test("andamento: os outros passos vão sem corpo, e sem dado do motoboy", () => {
  for (const action of ["goingToOrigin", "arrivedAtOrigin", "dispatch", "arrivedAtDestination"] as const) {
    const request = actionRequest({ actionId: "x", action, orderId: "ord-1", worker: null });
    assert.equal(request.url, `https://merchant-api.ifood.com.br/logistics/v1.0/orders/ord-1/${action}`);
    assert.equal(request.init.body, undefined);
  }
});

test("andamento: sem celular válido ou passo desconhecido não é enviado", () => {
  assert.throws(() => actionRequest({ ...assign, worker: { ...assign.worker, phone: "1234" } }), /INVALID_ACTION/);
  assert.throws(() => actionRequest({ ...assign, worker: null }), /INVALID_ACTION/);
  assert.throws(() => actionRequest({ ...assign, action: "deliver" as never }), /INVALID_ACTION/);
  assert.equal(workerPhone("(11) 91234-0071"), "11912340071");
  assert.equal(workerPhone("+551134567890"), null, "fixo não");
});

test("andamento: 2xx e 409 (iFood já tinha) estão feitos; 429/5xx tentam de novo; o resto desiste", () => {
  assert.deepEqual(classifyActionResponse(202), { outcome: "SENT" });
  assert.deepEqual(classifyActionResponse(409), { outcome: "SENT" });
  assert.deepEqual(classifyActionResponse(429), { outcome: "RETRY", error: "HTTP 429" });
  assert.deepEqual(classifyActionResponse(503), { outcome: "RETRY", error: "HTTP 503" });
  assert.deepEqual(classifyActionResponse(422), { outcome: "FAILED", error: "HTTP 422" });
  assert.deepEqual(classifyActionResponse(404), { outcome: "FAILED", error: "HTTP 404" });
});

test("código de entrega: DDCR marca o pedido; pedido cancelado no mesmo lote não pede código", () => {
  const events = parseEvents([
    { id: "e1", code: "DDCR", fullCode: "DELIVERY_DROP_CODE_REQUESTED", orderId: "o1", merchantId: MERCHANT },
    { id: "e2", fullCode: "DELIVERY_DROP_CODE_REQUESTED", orderId: "o2", merchantId: MERCHANT },
    { id: "e3", code: "DDCR", orderId: "o2", merchantId: MERCHANT },
    { id: "e4", code: "DDCR", orderId: "o3", merchantId: MERCHANT },
    { id: "e5", code: "CAN", orderId: "o3", merchantId: MERCHANT },
    { id: "e6", code: "DDCR", orderId: "o4", merchantId: "outra" },
  ]);
  assert.deepEqual(planEvents(events, MERCHANT).codeRequested, ["o1", "o2"]);
});

test("código de entrega: 4 dígitos, chegada antes e a resposta do iFood", () => {
  assert.equal(isDeliveryCode("0123"), true);
  for (const bad of ["123", "12345", "12a4", " 1234", 1234, null]) assert.equal(isDeliveryCode(bad), false);
  assert.equal(arrivedUrl("abc"), "https://merchant-api.ifood.com.br/logistics/v1.0/orders/abc/arrivedAtDestination");
  assert.equal(verifyCodeUrl("a/b"), "https://merchant-api.ifood.com.br/logistics/v1.0/orders/a%2Fb/verifyDeliveryCode");
  assert.deepEqual(verifyCodeRequest("9999"), { method: "POST", headers: { "content-type": "application/json" }, body: "{\"code\":\"9999\"}" });
  assert.equal(classifyArrival(202), "DONE");
  assert.equal(classifyArrival(409), "DONE");
  assert.equal(classifyArrival(503), "RETRY");
  assert.equal(classifyArrival(400), "REFUSED");
  assert.equal(classifyVerification(200, { success: true }), "VERIFIED");
  assert.equal(classifyVerification(200, { success: false }), "WRONG");
  assert.equal(classifyVerification(422, null), "WRONG");
  assert.equal(classifyVerification(400, null), "WRONG", "iFood answered 400 to a made-up code (test order 7160)");
  // Orders 9406 and 5303 (01/12): the right code got 200 with an empty body, and every later try
  // 422 ORDER_ALREADY_CONFIRMED. Both mean iFood took the code.
  assert.equal(classifyVerification(200, null), "VERIFIED");
  assert.equal(classifyVerification(204, null), "VERIFIED");
  assert.equal(classifyVerification(422, { message: "Order is already confirmed", code: "ORDER_ALREADY_CONFIRMED" }), "VERIFIED");
  assert.equal(classifyVerification(422, { message: "Invalid code", code: "INVALID_CODE" }), "WRONG");
  assert.equal(classifyVerification(429, null), "RETRY");
  assert.equal(classifyVerification(500, null), "RETRY");
  assert.equal(classifyVerification(404, null), "REFUSED");
});

test("429: espera o Retry-After do iFood, senão 30 s dobrando, nunca mais de 5 min", () => {
  const now = Date.parse("2026-12-06T15:00:00Z");
  assert.equal(backoffMs("45", 1, now), 45_000, "Retry-After em segundos");
  assert.equal(backoffMs(" 2 ", 3, now), 2_000, "o iFood manda: vale o dele, não o dobro");
  assert.equal(backoffMs("Sun, 06 Dec 2026 15:01:30 GMT", 1, now), 90_000, "Retry-After como data");
  assert.equal(backoffMs("0", 1, now), 1_000, "nunca chama de novo no mesmo instante");
  assert.equal(backoffMs("Sun, 06 Dec 2026 14:59:00 GMT", 1, now), 1_000, "data no passado");
  assert.equal(backoffMs("3600", 1, now), 300_000, "teto de 5 min");
  assert.equal(backoffMs(null, 1, now), 30_000);
  assert.equal(backoffMs("", 2, now), 60_000);
  assert.equal(backoffMs("logo", 3, now), 120_000, "cabeçalho ilegível: o tempo crescente");
  assert.equal(backoffMs(null, 10, now), 300_000);
});

test("429: o cliente para de chamar o iFood até o fim da espera e não gasta tentativas dos passos", async (t) => {
  const { ifood, ifoodPausedFor } = await import("../../supabase/functions/_shared/ifood-client.ts");
  const { sendIfoodSteps } = await import("../../supabase/functions/_shared/ifood-steps.ts");
  const config = readIfoodConfig(env({ IFOOD_CLIENT_ID: "id", IFOOD_CLIENT_SECRET: "s", IFOOD_MERCHANTS: `${STORE}:${MERCHANT}` }))!;
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(String(url));
    if (String(url).includes("/oauth/")) return new Response(JSON.stringify({ accessToken: "t", expiresIn: 21600 }), { status: 200 });
    return new Response("{}", { status: 429, headers: { "retry-after": "40" } });
  });
  const started = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: started });

  assert.equal((await ifood(config, "https://merchant-api.ifood.com.br/order/1")).status, 429);
  const apiCalls = () => calls.filter(url => !url.includes("/oauth/")).length;
  assert.equal(apiCalls(), 1);
  assert.equal(ifoodPausedFor(), 40_000);

  assert.equal((await ifood(config, "https://merchant-api.ifood.com.br/order/2")).status, 429, "pausado: responde 429 sem chamar");
  assert.equal(apiCalls(), 1);
  const claims: string[] = [];
  const counts = await sendIfoodSteps(config, async (name) => { claims.push(name); return { ok: true, payload: [] }; },
    { name: "claim_ifood_actions", args: {} }, "teste");
  assert.deepEqual(counts, { sent: 0, retry: 0, failed: 0 });
  assert.deepEqual(claims, [], "nada é reservado na fila enquanto o iFood pede para esperar");

  t.mock.timers.setTime(started + 40_001);
  assert.equal(ifoodPausedFor(), 0);
  await ifood(config, "https://merchant-api.ifood.com.br/order/3");
  assert.equal(apiCalls(), 2, "depois da espera volta a chamar");
  assert.equal(ifoodPausedFor(), 40_000);
});

test("log da recusa: status e mensagem do iFood, nunca o código digitado", async () => {
  const { refusal } = await import("../../supabase/functions/_shared/ifood-steps.ts");
  const said = await refusal(new Response(JSON.stringify({ message: "Invalid code 2580 for order" }), { status: 400 }), "2580");
  assert.equal(said, '400 {"message":"Invalid code **** for order"}');
  assert.equal(await refusal(new Response("", { status: 503 })), "503");
});
