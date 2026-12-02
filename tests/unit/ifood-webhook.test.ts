import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { keepAlive, validSignature, webhookEvents } from "../../supabase/functions/_shared/ifood-webhook.ts";
import { takeEvents, type IntakeDeps } from "../../supabase/functions/_shared/ifood-intake.ts";
import { parseEvents } from "../../supabase/functions/_shared/ifood.ts";

const STORE = "11111111-1111-4111-8111-111111111111";
const OTHER_STORE = "22222222-2222-4222-8222-222222222222";
const MERCHANT = "8f4ed43f-84d5-40ff-be19-9cc661fc9090";
const OTHER_MERCHANT = "9a4ed43f-84d5-40ff-be19-9cc661fc9091";
const SECRET = "segredo-de-teste";
const config = { clientId: "id", clientSecret: SECRET, merchants: new Map([[STORE, MERCHANT], [OTHER_STORE, OTHER_MERCHANT]]) };
const bytes = (text: string) => new TextEncoder().encode(text);

test("webhook: aceita só a assinatura certa do corpo exato (HMAC-SHA256 com o client secret)", async () => {
  const body = JSON.stringify({ id: "e1", code: "PLC", orderId: "o1", merchantId: MERCHANT });
  const mac = createHmac("sha256", SECRET).update(body).digest();
  assert.equal(await validSignature(bytes(body), mac.toString("hex"), SECRET), true);
  assert.equal(await validSignature(bytes(body), mac.toString("hex").toUpperCase(), SECRET), true);
  assert.equal(await validSignature(bytes(body), `sha256=${mac.toString("hex")}`, SECRET), true);
  assert.equal(await validSignature(bytes(body), mac.toString("base64"), SECRET), true);
  // Another body, another secret, nothing or garbage: refused.
  assert.equal(await validSignature(bytes(body + " "), mac.toString("hex"), SECRET), false);
  assert.equal(await validSignature(bytes(body), createHmac("sha256", "outro").update(body).digest("hex"), SECRET), false);
  assert.equal(await validSignature(bytes(body), null, SECRET), false);
  assert.equal(await validSignature(bytes(body), "", SECRET), false);
  assert.equal(await validSignature(bytes(body), "abc", SECRET), false);
});

test("webhook: o exemplo assinado da documentação do iFood é aceito (secret dummysecret, hex)", async () => {
  // developer.ifood.com.br → Events → Webhook → Validação de assinatura, "Testando a validação".
  const body = '{"code":"PLC","createdAt":"2023-02-20T18:19:03.20162269Z","fullCode":"PLACED","id":"a38ba215-f949-4b2c-982a-0582a9d0c10e","merchantId":"cad65e8f-6fc6-438a-b159-e64a902a6b9a","orderId":"2c97e104-35ed-4c18-85d7-854a40b6b9e3"}';
  assert.equal(await validSignature(bytes(body), "6f9ed23a7b505a3b6907c5f6eb2ad1b056fbf35a643d365a9a072ed7aabca153", "dummysecret"), true);
  assert.equal(await validSignature(bytes(body), "invalid_signature_here", "dummysecret"), false);
});

test("webhook: KEEPALIVE (presença) responde sem tocar em pedidos; no modo por merchant, só as lojas daqui", () => {
  assert.deepEqual(keepAlive({ code: "KEEPALIVE", fullCode: "KEEPALIVE", id: "k1" }, config), {});
  assert.deepEqual(keepAlive({ code: "KEEPALIVE", fullCode: "KEEPALIVE", id: "k2",
    merchantIds: [MERCHANT.toUpperCase(), "cad65e8f-6fc6-438a-b159-e64a902a6b9a", OTHER_MERCHANT, 7] }, config),
  { merchantIds: [MERCHANT.toUpperCase(), OTHER_MERCHANT] });
  assert.equal(keepAlive({ code: "PLC", id: "e1", merchantId: MERCHANT }, config), null);
  assert.equal(keepAlive([{ code: "KEEPALIVE" }], config), null);
  assert.equal(keepAlive(null, config), null);
});

test("webhook: cada evento vai para a sua loja; loja não vinculada e evento sem id ficam de fora", () => {
  const groups = webhookEvents([
    { id: "e1", code: "PLC", orderId: "o1", merchantId: MERCHANT.toUpperCase() },
    { id: "e2", code: "CAN", orderId: "o2", merchantId: OTHER_MERCHANT },
    { id: "e3", code: "PLC", orderId: "o3", merchantId: "33333333-3333-4333-8333-333333333333" },
    { code: "PLC", orderId: "o4", merchantId: MERCHANT },
  ], config);
  assert.deepEqual(groups.map(g => [g.store, g.events.map(e => e.id)]), [[STORE, ["e1"]], [OTHER_STORE, ["e2"]]]);
  assert.deepEqual(webhookEvents({ id: "e5", code: "KEEPALIVE", merchantId: MERCHANT }, config)[0].events.map(e => e.id), ["e5"]);
  assert.deepEqual(webhookEvents("nada", config), []);
});

function deps(overrides: Partial<IntakeDeps> = {}) {
  const calls: string[] = [];
  const order = {
    id: "o1", displayId: "1234", orderType: "DELIVERY", createdAt: "2026-11-30T19:00:00.000Z",
    customer: { name: "Ana", phone: { number: "0800 123 4567", localizer: "12345678" } },
    payments: { prepaid: 50, pending: 0, methods: [{ value: 50, method: "CREDIT", type: "ONLINE" }] },
    delivery: { deliveredBy: "MERCHANT", deliveryAddress: { streetName: "Rua A", streetNumber: "1", neighborhood: "Centro" } },
  };
  const base: IntakeDeps = {
    known: async (ids) => { calls.push(`known:${ids.join(",")}`); return new Map([["o9", "rpm-9"]]); },
    importOrder: async (args) => { calls.push(`import:${args.p_external_id}`); return { ok: true, payload: { created: true } }; },
    cancelOrder: async (id) => { calls.push(`cancel:${id}`); return { ok: true, payload: "CANCELLED" }; },
    markCodeRequested: async (ids) => { calls.push(`code:${ids.join(",")}`); return { ok: true, payload: ids.length }; },
    fetchOrder: async (id) => { calls.push(`fetch:${id}`); return new Response(JSON.stringify({ ...order, id }), { status: 200 }); },
  };
  return { calls, deps: { ...base, ...overrides } };
}

test("eventos: pedido novo entra, pedido conhecido não é buscado de novo, cancelado cancela", async () => {
  const { calls, deps: d } = deps();
  const events = parseEvents([
    { id: "e1", code: "PLC", orderId: "o1", merchantId: MERCHANT },
    { id: "e2", code: "CFM", orderId: "o9", merchantId: MERCHANT },
    { id: "e3", code: "CAN", fullCode: "CANCELLED", orderId: "o9", merchantId: MERCHANT },
  ]);
  const taken = await takeEvents(events, MERCHANT, d);
  assert.equal(taken.error, undefined);
  assert.equal(taken.keep.size, 0);
  assert.deepEqual(calls, ["known:o1,o9", "fetch:o1", "import:o1", "cancel:rpm-9"]);
  assert.equal(taken.counts.imported, 1);
  assert.equal(taken.counts.cancelled, 1);
});

test("eventos: iFood fora do ar ou banco falhando pedem para tentar de novo", async () => {
  const down = deps({ fetchOrder: async () => { throw new Error("rede"); } });
  const one = parseEvents([{ id: "e1", code: "PLC", orderId: "o1", merchantId: MERCHANT }]);
  const first = await takeEvents(one, MERCHANT, down.deps);
  assert.deepEqual([...first.keep], ["o1"]);
  assert.equal(first.counts.retry, 1);

  const busy = deps({ fetchOrder: async () => new Response(null, { status: 503 }) });
  assert.deepEqual([...(await takeEvents(one, MERCHANT, busy.deps)).keep], ["o1"]);

  const gone = deps({ fetchOrder: async () => new Response(null, { status: 404 }) });
  const skipped = await takeEvents(one, MERCHANT, gone.deps);
  assert.equal(skipped.keep.size, 0);
  assert.equal(skipped.counts.skipped, 1);

  const blind = deps({ known: async () => null });
  assert.equal((await takeEvents(one, MERCHANT, blind.deps)).error, "IFOOD_SYNC_FAILED");

  const noCode = deps({ markCodeRequested: async () => ({ ok: false, payload: null }) });
  const code = parseEvents([{ id: "e4", code: "DDCR", fullCode: "DELIVERY_DROP_CODE_REQUESTED", orderId: "o9", merchantId: MERCHANT }]);
  assert.deepEqual([...(await takeEvents(code, MERCHANT, noCode.deps)).keep], ["o9"]);
});

test("eventos: pedido de código é registrado; já na rota, o cancelamento não volta", async () => {
  const { calls, deps: d } = deps({
    cancelOrder: async () => ({ ok: false, payload: { message: "RPM_ORDER_NOT_CANCELLABLE" } }),
  });
  const taken = await takeEvents(parseEvents([
    { id: "e1", code: "DDCR", fullCode: "DELIVERY_DROP_CODE_REQUESTED", orderId: "o9", merchantId: MERCHANT },
    { id: "e2", code: "CAN", fullCode: "CANCELLED", orderId: "o9", merchantId: MERCHANT },
  ]), MERCHANT, d);
  assert.equal(taken.counts.cancelledOnRoute, 1);
  assert.equal(taken.keep.size, 0);
  assert.ok(!calls.some(call => call.startsWith("code:")), "a cancelled order needs no code");
});
