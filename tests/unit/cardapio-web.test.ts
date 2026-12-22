import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authorizeLink, callbackError, codeChallenge, codeExchange, landing, parseIdentity, parseTokenAnswer, randomToken,
  readCwConfig, readSecret, refreshExchange, sameToken,
} from "../../supabase/functions/_shared/cardapio-web/api.ts";
import { itemsFor, orderToImport, parseEvent, paymentFor, planFor, reachFor } from "../../supabase/functions/_shared/cardapio-web/order.ts";
import { matchDriver, outcomeFor, parseDrivers, requestFor, sameName } from "../../supabase/functions/_shared/cardapio-web/progress.ts";
import { CwAuthLost, cwSession } from "../../supabase/functions/_shared/cardapio-web/client.ts";
import { handleEvent } from "../../supabase/functions/_shared/cardapio-web/webhook.ts";
import { cwSender } from "../../supabase/functions/_shared/cardapio-web/send.ts";
import { confirmationIn, optionsFor, parseCourierDrivers, parseDriverOptions, returnNotice } from "../../lib/integrations/cardapio-web.ts";
import { attentionText } from "../../lib/integrations/store-integrations.ts";
import type { ClaimedIntegrationAction, ServiceCall } from "../../supabase/functions/_shared/integrations/outbox.ts";

const env = (values: Record<string, string>) => (name: string) => values[name];
const config = readCwConfig(env({ CARDAPIO_WEB_CLIENT_ID: "app-1", CARDAPIO_WEB_WEBHOOK_TOKEN: "hook-1",
  SUPABASE_URL: "https://ref.supabase.co/", PUBLIC_SITE_URL: "https://painel.example/" }))!;

// ---------------------------------------------------------------------------------------------
// Configuration and OAuth
// ---------------------------------------------------------------------------------------------

test("cardápio web: configuração em produção por padrão, sandbox só quando pedido", () => {
  assert.equal(readCwConfig(env({ SUPABASE_URL: "https://ref.supabase.co" })), null);
  assert.equal(config.apiBase, "https://integracao.cardapioweb.com");
  assert.equal(config.authorizeUrl, "https://portal.cardapioweb.com/cw-apps");
  assert.equal(config.redirectUri, "https://ref.supabase.co/functions/v1/cardapio-web-oauth");
  assert.equal(config.siteUrl, "https://painel.example");
  const sandbox = readCwConfig(env({ CARDAPIO_WEB_CLIENT_ID: "a", SUPABASE_URL: "https://r.supabase.co", CARDAPIO_WEB_ENV: "sandbox" }))!;
  assert.equal(sandbox.apiBase, "https://integracao.sandbox.cardapioweb.com");
  assert.equal(sandbox.webhookToken, null);
  assert.equal(sandbox.siteUrl, "https://www.rpmdelivery.com.br");
});

test("cardápio web: state e verifier opacos, desafio PKCE S256 do RFC 7636", async () => {
  assert.match(randomToken(32), /^[A-Za-z0-9_-]{43}$/);
  assert.match(randomToken(48), /^[A-Za-z0-9_-]{64}$/);
  assert.notEqual(randomToken(32), randomToken(32));
  // RFC 7636, appendix B.
  assert.equal(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  const url = new URL(authorizeLink(config, "s".repeat(43), "challenge"));
  assert.equal(url.origin + url.pathname, "https://portal.cardapioweb.com/cw-apps");
  assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: "app-1", state: "s".repeat(43),
    redirect_uri: "https://ref.supabase.co/functions/v1/cardapio-web-oauth", code_challenge: "challenge", code_challenge_method: "S256" });
});

test("cardápio web: troca do código e renovação em formulário, sem segredo de cliente", () => {
  const code = new URLSearchParams(codeExchange(config, "c-1", "v-1").body as string);
  assert.deepEqual(Object.fromEntries(code), { grant_type: "authorization_code", code: "c-1",
    redirect_uri: "https://ref.supabase.co/functions/v1/cardapio-web-oauth", client_id: "app-1", code_verifier: "v-1" });
  const refresh = new URLSearchParams(refreshExchange(config, "r-1").body as string);
  assert.deepEqual(Object.fromEntries(refresh), { grant_type: "refresh_token", refresh_token: "r-1", client_id: "app-1" });
});

test("cardápio web: token de 2 h renovado 5 min antes; sem refresh novo, mantém o anterior", () => {
  const now = 1_000_000;
  assert.deepEqual(parseTokenAnswer({ access_token: "a", refresh_token: "r", expires_in: 7200, scope: "auth orders drivers" }, now),
    { accessToken: "a", refreshToken: "r", expiresAt: now + 6900_000, scope: "auth orders drivers" });
  assert.equal(parseTokenAnswer({ access_token: "a2", expires_in: 7200 }, now, "r-old")?.refreshToken, "r-old");
  assert.equal(parseTokenAnswer({ error: "invalid_grant" }, now), null);
  assert.equal(readSecret({ accessToken: "a", expiresAt: 5 })?.refreshToken, null);
  assert.equal(readSecret(null), null);
});

test("cardápio web: identidade lê a loja como texto; volta ao painel com o motivo", () => {
  assert.deepEqual(parseIdentity({ user: { id: 1 }, company: { id: 9001, name: " Pizzaria " } }), { companyId: "9001", companyName: "Pizzaria" });
  assert.deepEqual(parseIdentity({ company: { id: "abc-1" } }), { companyId: "abc-1", companyName: null });
  assert.equal(parseIdentity({ company: { id: "a b" } }), null);
  assert.equal(parseIdentity({}), null);
  assert.equal(landing(config, "confirmar", "c".repeat(43)), `https://painel.example/integracoes?cardapio-web=confirmar&conexao=${"c".repeat(43)}`);
  assert.equal(landing(config, "erro", "OUTRA_LOJA"), "https://painel.example/integracoes?cardapio-web=erro&motivo=OUTRA_LOJA");
  assert.equal(callbackError("access_denied"), "SO_PROPRIETARIO");
  assert.equal(callbackError("invalid_client"), "AUTORIZACAO");
});

test("cardápio web: token do webhook comparado por inteiro", () => {
  assert.equal(sameToken("hook-1", "hook-1"), true);
  assert.equal(sameToken("hook-", "hook-1"), false);
  assert.equal(sameToken("hook-2", "hook-1"), false);
  assert.equal(sameToken(null, "hook-1"), false);
  assert.equal(sameToken("x", null), false);
});

// ---------------------------------------------------------------------------------------------
// Webhook event and order
// ---------------------------------------------------------------------------------------------

test("cardápio web: evento do webhook e o que cada status pede", () => {
  assert.deepEqual(parseEvent({ event_id: "e-1", event_type: "ORDER_CREATED", merchant_id: 9001, order_id: 555, order_status: "confirmed" }),
    { eventId: "e-1", eventType: "ORDER_CREATED", merchantId: "9001", orderId: "555", orderStatus: "confirmed" });
  assert.equal(parseEvent({ event_id: "e-1", event_type: "ORDER_CREATED", merchant_id: 9001 }), null);
  assert.equal(parseEvent("x"), null);
  assert.equal(planFor("confirmed"), "IMPORT");
  assert.equal(planFor("ready"), "IMPORT");
  assert.equal(planFor("canceled"), "CANCEL");
  assert.equal(planFor("canceling"), "CANCEL");
  assert.equal(planFor("waiting_confirmation"), "WAIT");
  assert.equal(planFor("scheduled_confirmed"), "WAIT");
  assert.equal(planFor("released"), "DONE");
  assert.equal(planFor(null), "WAIT");
});

const order = (extra: Record<string, unknown> = {}) => ({
  id: 555, display_id: 42, status: "confirmed", order_type: "delivery", order_timing: "immediate",
  sales_channel: "catalog", delivered_by: "merchant", estimated_time: 45, observation: "Sem cebola\nobrigado",
  created_at: "2026-12-08T18:00:00-03:00",
  customer: { id: 1, name: "Ana Souza", phone: "(11) 91234-5678", ddi: "55" },
  delivery_address: { street: "Rua das Flores", number: "120", neighborhood: "Centro", complement: "Apto 3",
    address_block: "B", address_lot: null, reference: "Perto da praça", city: "Itatiba", state: "SP",
    latitude: "-23.0058", longitude: "-46.8389" },
  items: [{ name: "Pizza grande", quantity: 1, observation: "bem assada",
    options: [{ name: "Calabresa", quantity: 1 }, { name: "Borda", quantity: 2 }] }],
  payments: [{ total: 89.9, payment_method: "money", payment_type: "offline", change_for: 100, status: "pending" }],
  ...extra,
});

test("cardápio web: pedido de entrega vira os argumentos do import_order", () => {
  const plan = orderToImport(order(), { ifoodDirect: false });
  assert.ok("import" in plan);
  assert.equal(plan.number, "42");
  assert.deepEqual(plan.import, {
    p_items: [{ quantity: 1, name: "Pizza grande", details: ["Calabresa", "2x Borda", "Obs.: bem assada"] }],
    p_external_id: "555", p_source_app: null, p_customer_name: "Ana Souza",
    p_customer_phone: "+5511912345678", p_customer_contact: null,
    p_delivery_address: "Rua das Flores, 120", p_complement: "Apto 3 · Qd. B", p_neighborhood: "Centro",
    p_reference: "42", p_notes: "Ref.: Perto da praça · Sem cebola obrigado",
    p_latitude: -23.0058, p_longitude: -46.8389, p_ordered_at: "2026-12-08T18:00:00-03:00", p_promised_minutes: 45,
    p_payment_method: "CASH", p_amount_due_cents: 8990, p_change_for_cents: 10000,
  });
});

test("cardápio web: retirada, entrega da plataforma e iFood já direto ficam de fora", () => {
  assert.deepEqual(orderToImport(order({ order_type: "takeout" }), { ifoodDirect: false }), { skip: "NOT_DELIVERY", status: "confirmed" });
  assert.deepEqual(orderToImport(order({ delivered_by: "ifood" }), { ifoodDirect: false }), { skip: "PLATFORM_DELIVERY", status: "confirmed" });
  assert.deepEqual(orderToImport(order({ sales_channel: "ifood" }), { ifoodDirect: true }), { skip: "IFOOD_DIRECT", status: "confirmed" });
  assert.deepEqual(orderToImport(order({ delivery_address: {} }), { ifoodDirect: false }), { skip: "INVALID", status: "confirmed" });
  assert.deepEqual(orderToImport({ id: "x y" }, { ifoodDirect: false }), { skip: "INVALID", status: null });
  const nobody = orderToImport(order({ delivered_by: null }), { ifoodDirect: false });
  assert.ok("import" in nobody);
});

test("cardápio web: pedido iFood pelo Cardápio Web nunca leva o telefone do cliente", () => {
  const plan = orderToImport(order({ sales_channel: "ifood", payments: [{ total: 50, payment_method: "ifood", payment_type: "online", status: "paid" }] }),
    { ifoodDirect: false });
  assert.ok("import" in plan);
  assert.equal(plan.import.p_source_app, "iFood");
  assert.equal(plan.import.p_customer_phone, null);
  assert.equal(plan.import.p_customer_contact, "Pelo app do iFood");
  assert.equal(plan.import.p_payment_method, "PAID");
});

test("cardápio web: agendado vence no fim da janela; sem ponto válido, sem coordenadas", () => {
  const plan = orderToImport(order({ order_timing: "scheduled", estimated_time: null,
    schedule: { scheduled_date_time_start: "2026-12-08T20:00:00-03:00", scheduled_date_time_end: "2026-12-08T20:30:00-03:00" },
    delivery_address: { street: "Rua A", number: null, neighborhood: "B", latitude: "0", longitude: "0" } }), { ifoodDirect: false });
  assert.ok("import" in plan);
  assert.equal(plan.import.p_ordered_at, "2026-12-08T20:00:00-03:00");
  assert.equal(plan.import.p_promised_minutes, 30);
  assert.equal(plan.import.p_delivery_address, "Rua A");
  assert.equal(plan.import.p_latitude, null);
  assert.equal(plan.import.p_longitude, null);
  assert.equal(plan.import.p_notes, "Sem cebola obrigado");
});

test("cardápio web: pedido sem ponto leva o que buscar no mapa; com ponto, nada", () => {
  const withPoint = orderToImport(order(), { ifoodDirect: false });
  assert.ok("import" in withPoint);
  assert.equal(withPoint.place, null);
  const counter = orderToImport(order({ delivery_address: { street: "Rua Rui Barbosa", number: "348", neighborhood: "Centro",
    city: "Itatiba", state: "SP", postal_code: "13250280", latitude: null, longitude: null } }), { ifoodDirect: false });
  assert.ok("import" in counter);
  assert.deepEqual(counter.place, { street: "Rua Rui Barbosa", number: "348", city: "Itatiba", neighborhood: "Centro",
    state: "SP", postalCode: "13250280" });
  assert.equal(counter.import.p_latitude, null);
  const noNumber = orderToImport(order({ delivery_address: { street: "Rua A", neighborhood: "B", city: "Itatiba" } }), { ifoodDirect: false });
  assert.ok("import" in noNumber);
  assert.equal(noNumber.place, null);
});

test("cardápio web: telefone do cliente ou o contato no lugar", () => {
  assert.deepEqual(reachFor({ phone: "11912345678", ddi: "55" }, null), { phone: "+5511912345678", contact: null });
  assert.deepEqual(reachFor({ phone: "+55 (11) 3456-7890" }, null), { phone: "+551134567890", contact: null });
  assert.deepEqual(reachFor({ phone: "912345678", ddi: "351" }, null), { phone: null, contact: "+351 912345678" });
  assert.deepEqual(reachFor({ phone: "123" }, null), { phone: null, contact: "123" });
  assert.deepEqual(reachFor({}, null), { phone: null, contact: "Sem telefone no pedido" });
  assert.deepEqual(reachFor({ phone: "11912345678" }, "iFood"), { phone: null, contact: "Pelo app do iFood" });
});

test("cardápio web: pagamento na porta", () => {
  assert.equal(paymentFor([]), null);
  assert.deepEqual(paymentFor([{ total: 30, payment_method: "pix", payment_type: "online", status: "paid" }]),
    { method: "PAID", amountDueCents: null, changeForCents: null });
  assert.deepEqual(paymentFor([{ total: 30, payment_method: "credit_card", payment_type: "offline", status: "pending" }]),
    { method: "CARD", amountDueCents: 3000, changeForCents: null });
  assert.deepEqual(paymentFor([{ total: 30, payment_method: "pix", payment_type: "offline", status: "pending" }]),
    { method: "PIX", amountDueCents: 3000, changeForCents: null });
  assert.deepEqual(paymentFor([{ total: 30, payment_method: "money", payment_type: "offline", change_for: 20, status: "pending" }]),
    { method: "CASH", amountDueCents: 3000, changeForCents: null });
  // Part paid online, the rest in cash at the door.
  assert.deepEqual(paymentFor([
    { total: 10, payment_method: "online_credit_card", payment_type: "online", status: "paid" },
    { total: 20, payment_method: "money", payment_type: "offline", change_for: 50, status: "pending" }]),
    { method: "CASH", amountDueCents: 2000, changeForCents: 5000 });
  // Two ways to pay at the door, or one we do not know: "não informado".
  assert.equal(paymentFor([
    { total: 10, payment_method: "money", payment_type: "offline", status: "pending" },
    { total: 20, payment_method: "debit_card", payment_type: "offline", status: "pending" }]), null);
  assert.equal(paymentFor([{ total: 30, payment_method: "debt_book", payment_type: "offline", status: "pending" }]), null);
  assert.equal(paymentFor([{ total: 30, payment_method: "money", payment_type: "offline", status: "cancelled" }]), null);
});

test("cardápio web: itens com opções e observação", () => {
  assert.equal(itemsFor(null), null);
  assert.equal(itemsFor([{ quantity: 1 }]), null);
  assert.deepEqual(itemsFor([{ name: "Coca", quantity: 2.5, options: [{ name: " " }] }]), [{ quantity: 2, name: "Coca", details: [] }]);
});

// ---------------------------------------------------------------------------------------------
// Progress back to Cardápio Web
// ---------------------------------------------------------------------------------------------

const step = (action: ClaimedIntegrationAction["action"], extra: Partial<ClaimedIntegrationAction> = {}): ClaimedIntegrationAction => ({
  actionId: `a-${action}`, integrationId: "link-1", action, orderId: "o-1", deliveryId: "d-1", routeId: "r-1",
  externalOrderId: "555", sourceApp: null, at: "2026-12-08T21:00:00Z",
  courier: action === "COURIER_ASSIGNED" ? { id: "courier-1", name: "José Silva", phone: "+5511912340000" } : null, ...extra,
});

test("cardápio web: cada etapa vira a chamada certa", () => {
  assert.deepEqual(requestFor(step("COURIER_ASSIGNED"), 42), { method: "PUT", path: "/api/partner/v1/orders/555/driver", body: { driver_id: 42 } });
  assert.deepEqual(requestFor(step("COURIER_ASSIGNED"), null), { outcome: "SKIPPED", error: "NO_DRIVER" });
  assert.deepEqual(requestFor(step("DISPATCHED"), null), { method: "POST", path: "/api/partner/v1/orders/555/dispatch" });
  assert.deepEqual(requestFor(step("DELIVERED"), null), { method: "POST", path: "/api/partner/v1/orders/555/delivered" });
  assert.deepEqual(requestFor(step("ARRIVED"), null), { outcome: "SKIPPED" });
  assert.deepEqual(requestFor(step("CANCELLED"), null), { outcome: "SKIPPED" });
  assert.deepEqual(requestFor(step("DELIVERED", { externalOrderId: "../x" }), null), { outcome: "FAILED", error: "ORDER_ID" });
});

test("cardápio web: resposta do Cardápio Web vira o resultado da etapa", () => {
  assert.deepEqual(outcomeFor("DISPATCHED", 200), { outcome: "SENT" });
  assert.deepEqual(outcomeFor("DISPATCHED", 429), { outcome: "RETRY", error: "CW_429" });
  assert.deepEqual(outcomeFor("DISPATCHED", 503), { outcome: "RETRY", error: "CW_503" });
  assert.deepEqual(outcomeFor("DISPATCHED", 403), { outcome: "FAILED", error: "CW_403_SCOPE" });
  assert.deepEqual(outcomeFor("DISPATCHED", 422, "released"), { outcome: "SKIPPED", error: "CW_ALREADY" });
  assert.deepEqual(outcomeFor("DELIVERED", 422, "closed"), { outcome: "SKIPPED", error: "CW_ALREADY" });
  assert.deepEqual(outcomeFor("DELIVERED", 422, "canceled"), { outcome: "SKIPPED", error: "CW_CANCELED" });
  assert.deepEqual(outcomeFor("DELIVERED", 422, "ready"), { outcome: "FAILED", error: "CW_422" });
});

test("cardápio web: entregador só pelo nome exato e único", () => {
  const drivers = [{ id: 1, name: "José Silva" }, { id: 2, name: "Maria" }, { id: 3, name: "maria" }];
  assert.equal(sameName("  JOSÉ   silva "), "jose silva");
  assert.deepEqual(matchDriver("jose silva", drivers), { id: 1, name: "José Silva" });
  assert.equal(matchDriver("Maria", drivers), null);
  assert.equal(matchDriver("José", drivers), null);
  assert.equal(matchDriver(null, drivers), null);
  assert.deepEqual(parseDrivers({ data: [{ id: 1, name: "A", status: "active" }, { id: 2, name: "B", status: "inactive" }, { id: "3", name: "C" }],
    meta: { total_pages: 2 } }), { drivers: [{ id: 1, name: "A" }], pages: 2 });
  assert.deepEqual(parseDrivers(null), { drivers: [], pages: 1 });
});

// ---------------------------------------------------------------------------------------------
// The token, the webhook and the outbox with fakes
// ---------------------------------------------------------------------------------------------

type Call = { name: string; args: Record<string, unknown> };
function fakeService(answers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: Call[] = [];
  const service: ServiceCall = async (name, args) => {
    calls.push({ name, args });
    const answer = answers[name];
    if (!answer) return { ok: true, payload: null };
    const payload = answer(args);
    return payload instanceof Error ? { ok: false, payload: { message: payload.message } } : { ok: true, payload };
  };
  return { service, calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("cardápio web: token vencido é renovado e salvo; 401 renova uma vez", async () => {
  const { service, calls } = fakeService({ integration_get_secret: () => ({ accessToken: "old", refreshToken: "r1", expiresAt: 0 }) });
  const seen: string[] = [];
  const session = cwSession(config, service, "link-1", { now: () => 1000, fetcher: async (url, init) => {
    if (url.endsWith("/oauth/token")) return json(200, { access_token: "new", refresh_token: "r2", expires_in: 7200 });
    seen.push(String((init?.headers as Record<string, string>).authorization));
    return json(200, { ok: true });
  } });
  assert.equal((await session.call("GET", "/api/partner/v1/orders/1")).status, 200);
  assert.deepEqual(seen, ["Bearer new"]);
  const saved = calls.find(c => c.name === "integration_set_secret");
  assert.equal((saved?.args.p_secret as { refreshToken: string }).refreshToken, "r2");
});

test("cardápio web: renovação recusada e ninguém renovou: acesso perdido", async () => {
  const { service } = fakeService({ integration_get_secret: () => ({ accessToken: "old", refreshToken: "r1", expiresAt: Date.now() + 60_000 }) });
  const session = cwSession(config, service, "link-1", { fetcher: async (url) =>
    url.endsWith("/oauth/token") ? json(400, { error: "invalid_grant" }) : json(401, {}) });
  await assert.rejects(session.call("GET", "/x"), CwAuthLost);
});

const link = { integrationId: "link-1", restaurantId: "store-1", provider: "CARDAPIO_WEB", status: "ACTIVE",
  externalAccountId: "9001", settings: {}, actorId: "owner-1" };
const event = { eventId: "e-1", eventType: "ORDER_CREATED", merchantId: "9001", orderId: "555", orderStatus: "confirmed" };
const sessionWith = (handler: (method: string, path: string) => Response) => () => ({
  call: async (method: string, path: string) => handler(method, path),
});

test("cardápio web webhook: pedido aceito entra e o evento fica PROCESSED", async () => {
  const { service, calls } = fakeService({
    integration_find: () => link,
    integration_log_event: () => null,
    integration_import_order: () => ({ orderId: "o-1", deliveryId: "d-1", created: true }),
  });
  const answer = await handleEvent(event, { service, session: sessionWith(() => json(200, order())),
    ifoodDirect: () => false, today: () => "2026-12-08" });
  assert.deepEqual(answer, { status: 200, body: { ok: true, outcome: "IMPORTED" } });
  const imported = calls.find(c => c.name === "integration_import_order")!;
  assert.equal((imported.args.p_order as { p_external_id: string }).p_external_id, "555");
  assert.deepEqual(calls.filter(c => c.name === "integration_log_event").map(c => c.args.p_status), ["RECEIVED", "PROCESSED"]);
});

test("cardápio web webhook: pedido sem ponto entra com o ponto do mapa; sem certeza, entra sem", async () => {
  const counter = order({ delivery_address: { street: "Rua Rui Barbosa", number: "348", neighborhood: "Centro",
    city: "Itatiba", state: "SP", latitude: null, longitude: null } });
  const run = async (body: unknown, locate?: (place: { street: string }) => Promise<unknown>) => {
    const { service, calls } = fakeService({ integration_find: () => link, integration_log_event: () => null,
      integration_import_order: () => ({ orderId: "o-1", deliveryId: "d-1", created: true }) });
    const asked: unknown[] = [];
    const answer = await handleEvent(event, { service, session: sessionWith(() => json(200, body)),
      ifoodDirect: () => false, today: () => "d",
      ...(locate ? { locate: async (place) => { asked.push(place); return await locate(place) as never; } } : {}) });
    assert.equal(answer.body.outcome, "IMPORTED");
    return { order: calls.find(c => c.name === "integration_import_order")!.args.p_order as Record<string, unknown>, asked };
  };
  const found = await run(counter, async () => ({ latitude: -23.0061, longitude: -46.8392, providerId: "mbx-1" }));
  assert.equal(found.asked.length, 1);
  assert.deepEqual([found.order.p_latitude, found.order.p_longitude, found.order.p_address_provider, found.order.p_address_provider_id],
    [-23.0061, -46.8392, "mapbox", "mbx-1"]);
  const unsure = await run(counter, async () => null);
  assert.deepEqual([unsure.order.p_latitude, unsure.order.p_address_provider], [null, undefined]);
  const failing = await run(counter, async () => { throw new Error("down"); });
  assert.equal(failing.order.p_latitude, null);
  const notSetUp = await run(counter);
  assert.equal(notSetUp.order.p_latitude, null);
  // Cardápio Web sent the point: the map is not asked.
  const sent = await run(order(), async () => { throw new Error("not asked"); });
  assert.equal(sent.asked.length, 0);
  assert.equal(sent.order.p_latitude, -23.0058);
});

test("cardápio web webhook: repetido, sem loja, pausado ou não aceito: 200 sem buscar o pedido", async () => {
  let fetched = 0;
  const session = sessionWith(() => { fetched += 1; return json(200, order()); });
  const deps = (answers: Record<string, (args: Record<string, unknown>) => unknown>) =>
    ({ service: fakeService(answers).service, session, ifoodDirect: () => false, today: () => "2026-12-08" });
  assert.equal((await handleEvent(event, deps({ integration_find: () => null }))).body.outcome, "NO_LINK");
  assert.equal((await handleEvent(event, deps({ integration_find: () => link, integration_log_event: () => "PROCESSED" }))).body.outcome, "DUPLICATE");
  assert.equal((await handleEvent(event, deps({ integration_find: () => ({ ...link, status: "PAUSED" }) }))).body.outcome, "OFF");
  assert.equal((await handleEvent({ ...event, orderStatus: "waiting_confirmation" }, deps({ integration_find: () => link }))).body.outcome, "WAIT");
  assert.equal(fetched, 0);
});

test("cardápio web webhook: cancelado cancela; cancelado depois do evento também", async () => {
  const { service, calls } = fakeService({ integration_find: () => link, integration_cancel_order: () => "CANCELLED" });
  const deps = { service, session: sessionWith(() => json(200, order({ status: "canceled" }))), ifoodDirect: () => false, today: () => "d" };
  assert.deepEqual(await handleEvent({ ...event, orderStatus: "canceled" }, deps), { status: 200, body: { ok: true, outcome: "CANCELLED" } });
  assert.deepEqual(await handleEvent(event, deps), { status: 200, body: { ok: true, outcome: "CANCELLED" } });
  assert.equal(calls.filter(c => c.name === "integration_cancel_order").length, 2);
});

test("cardápio web webhook: Cardápio Web fora do ar pede nova tentativa; banco recusando avisa a loja", async () => {
  const failing = fakeService({ integration_find: () => link });
  assert.equal((await handleEvent(event, { service: failing.service, session: sessionWith(() => json(503, {})),
    ifoodDirect: () => false, today: () => "d" })).status, 500);
  const refused = fakeService({ integration_find: () => link,
    integration_import_order: () => new Error("RPM_ORDER_FIELDS") });
  const answer = await handleEvent(event, { service: refused.service, session: sessionWith(() => json(200, order())),
    ifoodDirect: () => false, today: () => "d" });
  assert.deepEqual(answer, { status: 200, body: { ok: true, outcome: "REFUSED" } });
  const attention = refused.calls.find(c => c.name === "integration_log_event" && c.args.p_status === "ATTENTION")!;
  assert.equal(attention.args.p_event_type, "ORDER_NOT_IMPORTED");
  assert.equal(attention.args.p_external_order_id, "42");
  const lost = fakeService({ integration_find: () => link });
  const lostAnswer = await handleEvent(event, { service: lost.service,
    session: () => ({ call: async () => { throw new CwAuthLost(); } }), ifoodDirect: () => false, today: () => "2026-12-08" });
  assert.deepEqual(lostAnswer, { status: 200, body: { ok: true, outcome: "AUTH_LOST" } });
  assert.ok(lost.calls.some(c => c.args.p_event_type === "AUTH_LOST" && c.args.p_external_event_id === "auth-lost:link-1:2026-12-08"));
});

test("cardápio web outbox: entregador pela escolha da loja ou pelo nome; sem entregador, pula", async () => {
  const sent: string[] = [];
  const handler = (method: string, path: string) => {
    sent.push(`${method} ${path}`);
    return path.includes("/drivers") ? json(200, { data: [{ id: 7, name: "Jose Silva", status: "active" }], meta: { total_pages: 1 } })
      : json(200, {});
  };
  const picked = fakeService({ cardapio_web_driver_for: () => 42 });
  const send = cwSender({ config, service: picked.service, session: sessionWith(handler), today: () => "d" });
  assert.deepEqual(await send(step("COURIER_ASSIGNED")), { outcome: "SENT" });
  const byName = fakeService({ cardapio_web_driver_for: () => null });
  const send2 = cwSender({ config, service: byName.service, session: sessionWith(handler), today: () => "d" });
  assert.deepEqual(await send2(step("COURIER_ASSIGNED")), { outcome: "SENT" });
  assert.ok(byName.calls.some(c => c.name === "cardapio_web_remember_driver" && c.args.p_driver_id === 7));
  assert.deepEqual(await send2(step("COURIER_ASSIGNED", { courier: { id: "c-2", name: "Pedro", phone: null } })),
    { outcome: "SKIPPED", error: "NO_DRIVER" });
  assert.equal(sent.filter(s => s.includes("/drivers")).length, 1);
  assert.deepEqual(sent.filter(s => s.includes("/driver") && !s.includes("/drivers")),
    ["PUT /api/partner/v1/orders/555/driver", "PUT /api/partner/v1/orders/555/driver"]);
  assert.deepEqual(await send2(step("ARRIVED")), { outcome: "SKIPPED" });
});

test("cardápio web outbox: despacho recusado com pedido só confirmado marca pronto e despacha", async () => {
  const sent: string[] = [];
  let dispatched = 0;
  const handler = (method: string, path: string) => {
    sent.push(`${method} ${path}`);
    if (path.endsWith("/dispatch")) return (dispatched += 1) === 1 ? json(422, {}) : json(200, {});
    if (method === "GET") return json(200, { status: "confirmed" });
    return json(200, {});
  };
  const send = cwSender({ config, service: fakeService({}).service, session: sessionWith(handler), today: () => "d" });
  assert.deepEqual(await send(step("DISPATCHED")), { outcome: "SENT" });
  assert.deepEqual(sent, ["POST /api/partner/v1/orders/555/dispatch", "GET /api/partner/v1/orders/555",
    "POST /api/partner/v1/orders/555/prepared", "POST /api/partner/v1/orders/555/dispatch"]);
  const already = cwSender({ config, service: fakeService({}).service, today: () => "d",
    session: sessionWith((method) => method === "GET" ? json(200, { status: "delivered" }) : json(422, {})) });
  assert.deepEqual(await already(step("DELIVERED")), { outcome: "SKIPPED", error: "CW_ALREADY" });
  const lost = fakeService({});
  const authLost = cwSender({ config, service: lost.service, today: () => "d",
    session: () => ({ call: async () => { throw new CwAuthLost(); } }) });
  assert.deepEqual(await authLost(step("DELIVERED")), { outcome: "RETRY", error: "CW_AUTH_LOST" });
  assert.ok(lost.calls.some(c => c.args.p_event_type === "AUTH_LOST"));
});

// ---------------------------------------------------------------------------------------------
// The Integrações page
// ---------------------------------------------------------------------------------------------

test("cardápio web na tela: o que a volta do Cardápio Web diz", () => {
  assert.equal(returnNotice(""), null);
  assert.equal(returnNotice("?cardapio-web=ligado")?.tone, "ok");
  assert.match(returnNotice("?cardapio-web=erro&motivo=OUTRA_LOJA")!.text, /já está ligada a outra loja/);
  assert.match(returnNotice("?cardapio-web=erro&motivo=SO_PROPRIETARIO")!.text, /proprietário/);
  assert.match(returnNotice("?cardapio-web=erro&motivo=XYZ")!.text, /Tente de novo em alguns minutos/);
  assert.match(returnNotice("?cardapio-web=instalar")!.text, /Conectar ao Cardápio Web/);
  assert.equal(confirmationIn(`?cardapio-web=confirmar&conexao=${"c".repeat(43)}`), "c".repeat(43));
  assert.equal(confirmationIn("?cardapio-web=confirmar&conexao=curto"), null);
  assert.equal(confirmationIn(`?cardapio-web=ligado&conexao=${"c".repeat(43)}`), null);
  assert.equal(returnNotice(`?cardapio-web=confirmar&conexao=${"c".repeat(43)}`), null);
});

test("cardápio web na tela: motoboys, entregadores e o escolhido que saiu da lista", () => {
  const rows = parseCourierDrivers([{ courierId: "c-1", name: "Ana", driverId: 9, driverName: "Ana CW", matched: "NAME" },
    { courierId: "c-2", name: "Bia", driverId: null, driverName: null, matched: null }, { name: "sem id" }])!;
  assert.equal(rows.length, 2);
  assert.equal(parseCourierDrivers(null), null);
  const drivers = parseDriverOptions({ drivers: [{ id: 1, name: "Zé" }, { id: "2", name: "x" }] })!;
  assert.deepEqual(drivers, [{ id: 1, name: "Zé" }]);
  assert.deepEqual(optionsFor(rows[0], drivers), [{ id: 1, name: "Zé" }, { id: 9, name: "Ana CW (inativo)" }]);
  assert.deepEqual(optionsFor(rows[1], drivers), drivers);
});

test("cardápio web na tela: avisos de pedido que não entrou e de acesso perdido", () => {
  const base = { id: 1, provider: "CARDAPIO_WEB" as const, orderId: null, at: "2026-12-08T18:00:00Z" };
  assert.equal(attentionText({ ...base, eventType: "ORDER_NOT_IMPORTED", externalOrderId: "42" }),
    "Um pedido do Cardápio Web (pedido 42) não entrou no painel. Confira no Cardápio Web e cadastre à mão.");
  assert.equal(attentionText({ ...base, eventType: "AUTH_LOST", externalOrderId: null }),
    "O Cardápio Web não aceitou mais o acesso do RpmDelivery. Desligue e conecte de novo em Integrações.");
});
