import { test } from "node:test";
import assert from "node:assert/strict";
import {
  linkAccepted, linkBody, newWebhookToken, pageIdInToken, parseTokenAnswer, readAnotaConfig, readConnectBody,
  readSecret, sameToken, tokenRequest, TOKEN_URL,
} from "../../supabase/functions/_shared/anota-ai/api.ts";
import { AnotaCredentialsRefused, anotaSession } from "../../supabase/functions/_shared/anota-ai/client.ts";
import { itemsFor, notificationKey, orderToImport, parseNotification, paymentFor, planFor, reachFor, readHook,
} from "../../supabase/functions/_shared/anota-ai/order.ts";
import { handleNotification } from "../../supabase/functions/_shared/anota-ai/webhook.ts";
import { afterRefusal, anotaSender } from "../../supabase/functions/_shared/anota-ai/send.ts";
import { openOrderIds, readMissedOrders, storeLink } from "../../supabase/functions/_shared/anota-ai/poll.ts";
import { ANOTA_AI_PAGE_ID, ANOTA_AI_PAGE_TOKEN } from "../../lib/integrations/anota-ai.ts";
import type { IntegrationLink } from "../../supabase/functions/_shared/integrations/link.ts";
import type { ClaimedIntegrationAction, ServiceCall } from "../../supabase/functions/_shared/integrations/outbox.ts";

const env = (values: Record<string, string>) => (name: string) => values[name];
const config = readAnotaConfig(env({ ANOTA_AI_CLIENT_ID: "client-1", ANOTA_AI_CLIENT_SECRET: "secret-1",
  SUPABASE_URL: "https://ref.supabase.co/" }))!;
const STORE = "4f1c2a8e-7b6d-4c3a-9e2f-1a2b3c4d5e6f";
const PAGE = "64f0c1a2b3c4d5e6f7a8b9c0";
const ORDER = "6650aa11bb22cc33dd44ee55";
const HOOK_TOKEN = "t".repeat(43);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const jwt = (claims: Record<string, unknown>) =>
  `e30.${btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.sig`;

/** A fake service role: answers by function name and remembers every call. */
function fakeService(answers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const service: ServiceCall = async (name, args) => {
    calls.push({ name, args });
    const answer = answers[name];
    if (!answer) return { ok: true, payload: null };
    const value = answer(args);
    return value instanceof Error ? { ok: false, payload: { message: value.message } } : { ok: true, payload: value };
  };
  return { service, calls, names: () => calls.map(call => call.name) };
}

const sampleOrder = (extra: Record<string, unknown> = {}) => ({
  id: ORDER, _id: ORDER, check: 1, shortReference: "1042", type: "DELIVERY",
  createdAt: "2026-12-21T19:00:00.000Z", time_max: "2026-12-21T19:45:00.000Z", salesChannel: "anotaai",
  merchant: { restaurantId: STORE, name: "Pizzaria", id: PAGE },
  customer: { id: "c1", name: "Ana Souza", phone: "(11) 98765-4321" },
  payments: [{ name: "Dinheiro", code: "money", value: 52.5, changeFor: 100, prepaid: false }],
  items: [{ name: "Pizza grande", quantity: 1, observation: "sem cebola", price: 45, total: 45,
    subItems: [{ name: "Calabresa", quantity: 1 }, { name: "Borda catupiry", quantity: 2 }] }],
  observation: "Interfone quebrado", total: 52.5, deliveryFee: 7.5,
  deliveryAddress: { formattedAddress: "Rua das Flores, 120 - Centro", city: "Itatiba", streetName: "Rua das Flores",
    streetNumber: "120", neighborhood: "Centro", postalCode: "13250000", reference: "Perto da padaria",
    complement: "Apto 12", coordinates: { latitude: -23.0, longitude: -46.84 } },
  ...extra,
});

// ---------------------------------------------------------------------------------------------
// Configuration, token and link
// ---------------------------------------------------------------------------------------------

test("anota ai: configuração só com client id, secret e a URL do Supabase", () => {
  assert.equal(readAnotaConfig(env({ ANOTA_AI_CLIENT_ID: "a", SUPABASE_URL: "https://r.supabase.co" })), null);
  assert.equal(config.webhookUrl, "https://ref.supabase.co/functions/v1/anota-ai-webhook");
  const request = tokenRequest(config);
  assert.equal(request.method, "POST");
  assert.equal(String(request.body), "grant_type=client_credentials&client_id=client-1&client_secret=secret-1");
  assert.match((request.headers as Record<string, string>)["user-agent"], /^rpmdelivery-anota-ai\/1\.0 \(/);
});

test("anota ai: token do parceiro vale até um minuto antes do fim", () => {
  const now = 1_000_000;
  assert.deepEqual(parseTokenAnswer({ accessToken: "a".repeat(40), tokenType: "Bearer", expiresIn: 3600 }, now),
    { accessToken: "a".repeat(40), expiresAt: now + 3540_000 });
  assert.equal(parseTokenAnswer({ accessToken: "curto" }, now), null);
  assert.equal(parseTokenAnswer(null, now), null);
  assert.equal(parseTokenAnswer({ accessToken: "a".repeat(40) }, now)?.expiresAt, now + 3540_000);
});

test("anota ai: token do webhook aleatório, comparado sem atalho", () => {
  assert.match(newWebhookToken(), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(newWebhookToken(), newWebhookToken());
  assert.equal(sameToken("abc", "abc"), true);
  assert.equal(sameToken("abc", "abd"), false);
  assert.equal(sameToken("abc", "abcd"), false);
  assert.equal(sameToken(null, "abc"), false);
  assert.equal(sameToken("abc", null), false);
  assert.deepEqual(readSecret({ webhookToken: HOOK_TOKEN, pageId: PAGE }), { webhookToken: HOOK_TOKEN, pageId: PAGE });
  assert.equal(readSecret({ webhookToken: "curto" }), null);
});

test("anota ai: formulário de ligar confere ID da loja e chave", () => {
  const key = "k".repeat(40);
  assert.deepEqual(readConnectBody({ restaurantId: STORE, pageId: ` ${PAGE} `, pageToken: key }),
    { restaurantId: STORE, pageId: PAGE, pageToken: key, finalize: true });
  assert.equal(readConnectBody({ restaurantId: STORE, pageId: PAGE, pageToken: key, finalize: false })?.finalize, false);
  assert.equal(readConnectBody({ restaurantId: "loja", pageId: PAGE, pageToken: key }), null);
  assert.equal(readConnectBody({ restaurantId: STORE, pageId: "a b", pageToken: key }), null);
  assert.equal(readConnectBody({ restaurantId: STORE, pageId: PAGE, pageToken: "curta" }), null);
  assert.equal(readConnectBody({ restaurantId: STORE, pageId: PAGE, pageToken: "com espaço no meio da chave" }), null);
  // The panel checks the same way before sending.
  assert.equal(ANOTA_AI_PAGE_ID.test(PAGE), true);
  assert.equal(ANOTA_AI_PAGE_TOKEN.test(key), true);
  assert.equal(ANOTA_AI_PAGE_TOKEN.test("curta"), false);
});

test("anota ai: id da loja dentro da chave quando ela é um JWT", () => {
  assert.equal(pageIdInToken(jwt({ idpage: PAGE, iat: 1 })), PAGE);
  assert.equal(pageIdInToken(jwt({ sub: "x" })), null);
  assert.equal(pageIdInToken("k".repeat(40)), null);
  assert.equal(pageIdInToken("a.!!!.b"), null);
});

test("anota ai: vínculo manda os três webhooks com o token da loja", () => {
  const body = linkBody(config, { restaurantId: STORE, pageId: PAGE, pageToken: "chave-da-loja-123456", finalize: true }, HOOK_TOKEN);
  assert.deepEqual(body, {
    pageToken: "chave-da-loja-123456", externalId: STORE, externalToken: HOOK_TOKEN, active: true,
    orderAccept: { url: "https://ref.supabase.co/functions/v1/anota-ai-webhook?event=accept", method: "POST" },
    orderUpdated: { url: "https://ref.supabase.co/functions/v1/anota-ai-webhook?event=update", method: "POST" },
    orderCancel: { url: "https://ref.supabase.co/functions/v1/anota-ai-webhook?event=cancel", method: "POST" },
  });
  assert.equal(linkAccepted(200, { success: true }), true);
  assert.equal(linkAccepted(200, { success: false, message: "Token inválido" }), false);
  assert.equal(linkAccepted(500, { success: true }), false);
});

// ---------------------------------------------------------------------------------------------
// Calls to Anota AI
// ---------------------------------------------------------------------------------------------

test("anota ai: sessão guarda o token, manda os cabeçalhos e renova uma vez no 401", async () => {
  const db = fakeService({ anota_ai_partner_token: () => null });
  const seen: { url: string; init: RequestInit }[] = [];
  let ordersCalls = 0;
  const fetcher = async (url: string, init: RequestInit = {}) => {
    seen.push({ url, init });
    if (url === TOKEN_URL) return json(200, { accessToken: `token-${seen.length}-${"x".repeat(30)}`, expiresIn: 3600 });
    ordersCalls += 1;
    return ordersCalls === 2 ? json(401, { message: "expired" }) : json(200, { success: true });
  };
  const session = anotaSession(config, db.service, { fetcher, now: () => 1_000_000 });
  const first = await session.call({ method: "POST", url: "https://x/order/finalize/1", pageId: PAGE });
  assert.equal(first.status, 200);
  const headers = seen[1].init.headers as Record<string, string>;
  assert.equal(headers["x-page-id"], PAGE);
  assert.equal(headers["content-length"], "0");
  assert.match(headers.authorization, /^Bearer token-1-/);
  assert.equal(seen[1].init.body, "");
  // The second call gets 401: the token is dropped and asked again, and the call goes once more.
  const second = await session.call({ method: "GET", url: "https://x/ping/get/1", pageId: PAGE });
  assert.equal(second.status, 200);
  assert.equal(seen.filter(call => call.url === TOKEN_URL).length, 2);
  assert.ok(db.names().includes("anota_ai_save_partner_token"));
  assert.ok(db.names().includes("anota_ai_drop_partner_token"));
});

test("anota ai: sessão usa o token guardado no banco e avisa credencial recusada", async () => {
  const stored = fakeService({ anota_ai_partner_token: () => ({ accessToken: "guardado-".padEnd(40, "z"),
    expiresAt: new Date(10_000_000).toISOString() }) });
  const urls: string[] = [];
  const session = anotaSession(config, stored.service, { now: () => 1_000_000,
    fetcher: async (url, init = {}) => { urls.push(`${url} ${(init.headers as Record<string, string>).authorization ?? ""}`); return json(200, {}); } });
  await session.call({ method: "GET", url: "https://x/ping/list" });
  assert.deepEqual(urls, [`https://x/ping/list Bearer ${"guardado-".padEnd(40, "z")}`]);

  const refused = anotaSession(config, fakeService({}).service, { fetcher: async () => json(401, { error: "invalid_client" }) });
  await assert.rejects(refused.call({ method: "GET", url: "https://x/ping/list" }), AnotaCredentialsRefused);
});

// ---------------------------------------------------------------------------------------------
// The notification and the order
// ---------------------------------------------------------------------------------------------

test("anota ai: lê o webhook e o que cada estado pede", () => {
  assert.equal(readHook("accept"), "accept");
  assert.equal(readHook("outro"), null);
  const n = parseNotification("update", sampleOrder({ check: 2 }))!;
  assert.equal(n.orderId, ORDER);
  assert.equal(n.pageId, PAGE);
  assert.equal(n.check, 2);
  assert.equal(notificationKey(n), `${ORDER}:update:2`);
  const cancel = parseNotification("cancel", { id: ORDER, justification: "Cliente desistiu", canceled: true, merchant: { id: PAGE } })!;
  assert.deepEqual({ check: cancel.check, order: cancel.order }, { check: 4, order: null });
  assert.equal(parseNotification("accept", { id: ORDER }), null);
  assert.deepEqual([1, 2, 4, 5, 3, 0, -2, 6].map(planFor), ["IMPORT", "IMPORT", "CANCEL", "CANCEL", "DONE", "WAIT", "WAIT", "WAIT"]);
});

test("anota ai: pedido de entrega vira os campos do RpmDelivery", () => {
  const plan = orderToImport(sampleOrder(), { ifoodDirect: false });
  assert.ok("import" in plan);
  assert.equal(plan.number, "1042");
  assert.deepEqual(plan.import, {
    p_items: [{ quantity: 1, name: "Pizza grande", details: ["Calabresa", "2x Borda catupiry", "Obs.: sem cebola"] }],
    p_external_id: ORDER, p_source_app: null, p_customer_name: "Ana Souza", p_customer_phone: "+5511987654321",
    p_customer_contact: null, p_delivery_address: "Rua das Flores, 120", p_complement: "Apto 12", p_neighborhood: "Centro",
    p_reference: "1042", p_notes: "Ref.: Perto da padaria · Interfone quebrado", p_latitude: -23, p_longitude: -46.84,
    p_ordered_at: "2026-12-21T19:00:00.000Z", p_promised_minutes: 45, p_payment_method: "CASH",
    p_amount_due_cents: 5250, p_change_for_cents: 10000,
  });
  assert.deepEqual(orderToImport(sampleOrder({ type: "TAKE" }), { ifoodDirect: false }), { skip: "NOT_DELIVERY" });
  assert.deepEqual(orderToImport(sampleOrder({ salesChannel: "ifood" }), { ifoodDirect: true }), { skip: "IFOOD_DIRECT" });
  const ifood = orderToImport(sampleOrder({ salesChannel: "ifood" }), { ifoodDirect: false });
  assert.ok("import" in ifood);
  assert.equal(ifood.import.p_source_app, "iFood");
  assert.equal(ifood.import.p_customer_contact, "Pelo app do iFood");
  assert.deepEqual(orderToImport(sampleOrder({ deliveryAddress: {} }), { ifoodDirect: false }), { skip: "INVALID" });
});

test("anota ai: pagamento, itens e contato", () => {
  assert.deepEqual(paymentFor([{ name: "Pix", code: "pix", value: 30, prepaid: true }]), { method: "PAID", amountDueCents: null, changeForCents: null });
  assert.deepEqual(paymentFor([{ name: "Cartão de crédito", code: "credit", value: 30 }]), { method: "CARD", amountDueCents: 3000, changeForCents: null });
  assert.deepEqual(paymentFor([{ name: "Pix na entrega", code: "pix", value: 12.9 }]), { method: "PIX", amountDueCents: 1290, changeForCents: null });
  assert.equal(paymentFor([{ name: "Dinheiro", value: 10 }, { name: "Cartão", value: 10 }]), null);
  assert.equal(paymentFor([]), null);
  assert.equal(itemsFor([{ quantity: 2 }]), null);
  assert.deepEqual(itemsFor([{ name: "Coca 2L", quantity: 2 }]), [{ quantity: 2, name: "Coca 2L", details: [] }]);
  assert.deepEqual(reachFor({ phone: "5511987654321" }, null), { phone: "+5511987654321", contact: null });
  assert.deepEqual(reachFor({}, null), { phone: null, contact: "Sem telefone no pedido" });
});

// ---------------------------------------------------------------------------------------------
// The webhook
// ---------------------------------------------------------------------------------------------

const LINK = { integrationId: "int-1", restaurantId: STORE, provider: "ANOTA_AI", status: "ACTIVE",
  externalAccountId: PAGE, settings: { statusSync: true }, actorId: "owner-1" };

function webhookService(extra: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  return fakeService({
    integration_find: () => LINK,
    integration_get_secret: () => ({ webhookToken: HOOK_TOKEN, pageId: PAGE }),
    integration_log_event: () => null,
    integration_import_order: () => ({ orderId: "order-1", deliveryId: "delivery-1", created: true }),
    integration_cancel_order: () => "CANCELLED",
    ...extra,
  });
}
const deps = (service: ServiceCall) => ({ service, ifoodDirect: () => false });

test("anota ai: webhook confere o token da loja", async () => {
  const db = webhookService();
  const n = parseNotification("accept", sampleOrder())!;
  assert.deepEqual(await handleNotification(n, "outro-token", deps(db.service)), { status: 401, body: { ok: false, outcome: "TOKEN" } });
  assert.ok(!db.names().includes("integration_import_order"));
  const none = webhookService({ integration_find: () => null });
  assert.equal((await handleNotification(n, HOOK_TOKEN, deps(none.service))).body.outcome, "NO_LINK");
});

test("anota ai: webhook traz o pedido aceito uma vez só", async () => {
  const db = webhookService();
  const n = parseNotification("accept", sampleOrder())!;
  const answer = await handleNotification(n, HOOK_TOKEN, deps(db.service));
  assert.deepEqual(answer, { status: 200, body: { ok: true, outcome: "IMPORTED" } });
  const imported = db.calls.find(call => call.name === "integration_import_order")!;
  assert.equal(imported.args.p_integration_id, "int-1");
  assert.equal((imported.args.p_order as { p_external_id: string }).p_external_id, ORDER);
  const logged = db.calls.filter(call => call.name === "integration_log_event").map(call => call.args.p_status);
  assert.deepEqual(logged, ["RECEIVED", "PROCESSED"]);

  const again = webhookService({ integration_log_event: () => "PROCESSED" });
  assert.equal((await handleNotification(n, `Bearer ${HOOK_TOKEN}`, deps(again.service))).body.outcome, "DUPLICATE");
  assert.ok(!again.names().includes("integration_import_order"));
});

test("anota ai: webhook ignora pedido em análise e cancela o cancelado", async () => {
  const waiting = webhookService();
  const answer = await handleNotification(parseNotification("accept", sampleOrder({ check: 0 }))!, HOOK_TOKEN, deps(waiting.service));
  assert.equal(answer.body.outcome, "WAIT");
  assert.ok(!waiting.names().includes("integration_import_order"));

  const cancelled = webhookService();
  const cancel = parseNotification("cancel", { id: ORDER, canceled: true, merchant: { id: PAGE } })!;
  assert.equal((await handleNotification(cancel, HOOK_TOKEN, deps(cancelled.service))).body.outcome, "CANCELLED");
  assert.equal(cancelled.calls.find(call => call.name === "integration_cancel_order")?.args.p_external_id, ORDER);
});

test("anota ai: banco fora do ar pede nova tentativa; pedido recusado avisa a loja", async () => {
  const down = webhookService({ integration_import_order: () => new Error("RPM_IMPORT_FAILED") });
  const n = parseNotification("accept", sampleOrder())!;
  assert.equal((await handleNotification(n, HOOK_TOKEN, deps(down.service))).status, 500);
  const refused = webhookService({ integration_import_order: () => new Error("RPM_INVALID_PHONE") });
  assert.deepEqual(await handleNotification(n, HOOK_TOKEN, deps(refused.service)), { status: 200, body: { ok: true, outcome: "REFUSED" } });
  const attention = refused.calls.find(call => call.name === "integration_log_event" && call.args.p_status === "ATTENTION");
  assert.equal(attention?.args.p_event_type, "ORDER_NOT_IMPORTED");
});

// ---------------------------------------------------------------------------------------------
// Back to Anota AI and the backstop read
// ---------------------------------------------------------------------------------------------

const action = (extra: Partial<ClaimedIntegrationAction> = {}): ClaimedIntegrationAction => ({
  actionId: "a1", integrationId: "int-1", action: "DELIVERED", orderId: "order-1", deliveryId: "delivery-1",
  routeId: "route-1", externalOrderId: ORDER, sourceApp: null, at: "2026-12-21T20:00:00Z", courier: null, ...extra,
});
const fakeSession = (answers: Response[]) => {
  const urls: string[] = [];
  return { urls, session: { call: async (request: { url: string; method: string }) => {
    urls.push(`${request.method} ${request.url}`);
    return answers.shift() ?? json(500, {});
  } } };
};

test("anota ai: entregue vira finalizado; o resto não vai", async () => {
  const db = webhookService();
  const { urls, session } = fakeSession([json(200, { success: true, message: "ok", info: { check: 3 } })]);
  const send = anotaSender({ service: db.service, session });
  assert.deepEqual(await send(action({ action: "DISPATCHED" })), { outcome: "SKIPPED" });
  assert.deepEqual(await send(action()), { outcome: "SENT" });
  assert.deepEqual(urls, [`POST https://gateway-partners.anota.ai/api-old/partnerauth/v2/order/finalize/${ORDER}`]);
});

test("anota ai: finalizar recusado olha onde o pedido está", async () => {
  const db = webhookService();
  const refused = fakeSession([json(500, { success: false, message: "transição inválida" }), json(200, { success: true, info: { check: 4 } })]);
  assert.deepEqual(await anotaSender({ service: db.service, session: refused.session })(action()), { outcome: "SKIPPED", error: "CANCELLED_THERE" });
  const busy = fakeSession([json(503, { message: "indisponível" })]);
  assert.equal((await anotaSender({ service: db.service, session: busy.session })(action())).outcome, "RETRY");
  assert.deepEqual(afterRefusal(3), { outcome: "SKIPPED", error: "ALREADY_FINALIZED" });
  assert.equal(afterRefusal(null).outcome, "FAILED");
});

test("anota ai: leitura de reserva traz o pedido que o webhook perdeu", async () => {
  assert.deepEqual(openOrderIds({ success: true, info: { docs: [{ _id: ORDER, check: 1 }, { _id: "aaaaaa11", check: 0 },
    { _id: "bbbbbb22", check: 2 }, { _id: "x" }] } }), [ORDER, "bbbbbb22"]);
  const db = webhookService({
    anota_ai_take_poll: () => true,
    anota_ai_known_orders: () => ["bbbbbb22"],
  });
  const { urls, session } = fakeSession([
    json(200, { success: true, info: { docs: [{ _id: ORDER, check: 1 }, { _id: "bbbbbb22", check: 2 }] } }),
    json(200, { success: true, info: sampleOrder() }),
  ]);
  const link = LINK as IntegrationLink;
  const counts = await readMissedOrders({ service: db.service, session, ifoodDirect: () => false }, link);
  assert.deepEqual(counts, { read: 1, imported: 1 });
  assert.deepEqual(urls, [
    "GET https://gateway-partners.anota.ai/api-old/partnerauth/v2/ping/list?inProduction=1&inFinished=1",
    `GET https://gateway-partners.anota.ai/api-old/partnerauth/v2/ping/get/${ORDER}`,
  ]);

  const notMyTurn = webhookService({ anota_ai_take_poll: () => false });
  const idle = fakeSession([]);
  assert.deepEqual(await readMissedOrders({ service: notMyTurn.service, session: idle.session, ifoodDirect: () => false }, link), { read: 0, imported: 0 });
  assert.deepEqual(idle.urls, []);
});

test("anota ai: leitura de reserva só para o vínculo ativo da loja", async () => {
  const db = webhookService();
  assert.equal(await storeLink(db.service, { integrations: [{ provider: "ANOTA_AI", status: "PAUSED", externalAccountId: PAGE }] }), null);
  assert.equal(await storeLink(db.service, null), null);
  assert.equal((await storeLink(db.service, { integrations: [{ provider: "ANOTA_AI", status: "ACTIVE", externalAccountId: PAGE }] }))?.integrationId, "int-1");
});
