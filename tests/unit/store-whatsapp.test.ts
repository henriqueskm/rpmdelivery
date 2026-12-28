import { test } from "node:test";
import assert from "node:assert/strict";
import { classifySend, connectInbox, createInbox, messageText, readFoundMessage, readInboxState, readOrkesioConfig, sendText }
  from "../../supabase/functions/_shared/store-whatsapp/orkesio.ts";
import { readStoreChannel, refreshState, sendRouteMessages, type StoreChannel }
  from "../../supabase/functions/_shared/store-whatsapp/inbox.ts";
import { readConnectBody } from "../../supabase/functions/_shared/store-whatsapp/request.ts";
import type { SendOutcome } from "../../supabase/functions/_shared/whatsapp.ts";
import { formatStorePhone, isStorePhone, offReason, parseStoreWhatsApp, parseWhatsAppNow, shownPairCode, shownPhone, whatsAppAlert, whatsAppCardState }
  from "../../lib/whatsapp/store-whatsapp.ts";

const config = { serverUrl: "https://rpm.orkesio.dev", siteUrl: "https://rpm.example" };
const inbox = { inboxId: "r1", token: "tok-123456" };
const token = "3F2504E0-4F89-41D3-9A0C-0305E82C3301";
const item = (id: string, type = "TRACKING_LINK") =>
  ({ notificationId: id, type, to: "+5511912345678", trackingToken: token, restaurantName: "  Pizzaria *Boa*  {{name}} " });

test("sem servidor ou site em https os avisos pela loja ficam desligados", () => {
  const read = (values: Record<string, string>) => readOrkesioConfig(name => values[name]);
  assert.equal(read({}), null);
  assert.equal(read({ ORKESIO_SERVER_URL: "http://rpm.orkesio.dev", PUBLIC_SITE_URL: "https://rpm.example" }), null);
  assert.equal(read({ ORKESIO_SERVER_URL: "https://rpm.orkesio.dev" }), null);
  assert.deepEqual(read({ ORKESIO_SERVER_URL: " https://rpm.orkesio.dev/ ", PUBLIC_SITE_URL: "https://rpm.example/app" }), config);
});

test("os avisos: as palavras aprovadas, sem marcas vindas do nome da loja", () => {
  const link = "https://rpm.example/acompanhar/3f2504e0-4f89-41d3-9a0c-0305e82c3301";
  const left = "🛵 Seu pedido de *Pizzaria Boa name* saiu para entrega!\n\n"
    + `No link você acompanha a entrega pelo mapa, vê a previsão e pode falar com o motoboy pelo chat:\n${link}`;
  assert.equal(messageText(config, item("n1")), left);
  assert.equal(messageText(config, { ...item("n1"), deliveryCode: false }), left);
  assert.equal(messageText(config, { ...item("n1"), deliveryCode: true }),
    `${left}\n\n🔑 O *código de entrega* também está no link. Informe ao motoboy quando ele chegar.`);
  assert.equal(messageText(config, item("n1", "COURIER_NEARBY")),
    `📍 Seu pedido de *Pizzaria Boa name* está chegando! O motoboy já está perto do seu endereço.\n\nAcompanhe por aqui:\n${link}`);
  const arrived = "🏠 O motoboy chegou com o seu pedido de *Pizzaria Boa name*! Ele está te esperando na porta.\n\n"
    + `Se precisar, fale com ele pelo chat:\n${link}`;
  assert.equal(messageText(config, item("n1", "COURIER_ARRIVED")), arrived);
  assert.equal(messageText(config, { ...item("n1", "COURIER_ARRIVED"), deliveryCode: true }),
    `${arrived}\n\n🔑 Informe o *código de entrega* que está no link.`);
  assert.throws(() => messageText(config, item("n1", "DELIVERY_COMPLETED")), /UNSUPPORTED_TYPE/);
  assert.throws(() => messageText(config, { ...item("n1"), trackingToken: "../x" }), /INVALID_TRACKING_TOKEN/);
  assert.throws(() => sendText(config, inbox, { ...item("n1"), to: "11912345678" }), /INVALID_PHONE/);
});

test("pedidos à Orkesio: o token administrativo só cria, o da loja faz o resto", () => {
  const create = createInbox(config, "admin-1", "store-1", "Pizzaria Boa");
  assert.deepEqual(create.headers, { admintoken: "admin-1", "content-type": "application/json" });
  const send = sendText(config, inbox, item("n1"));
  assert.equal(send.url, "https://rpm.orkesio.dev/messages");
  assert.deepEqual(send.headers, { token: "tok-123456", inboxid: "r1", "content-type": "application/json" });
  const body = JSON.parse(send.body!);
  assert.equal(body.to, "5511912345678");
  assert.equal(body.track_id, "n1");
  assert.deepEqual(body.options, { async: false });
  assert.deepEqual(JSON.parse(connectInbox(config, inbox).body!), { history_days: 1 });
  assert.deepEqual(JSON.parse(connectInbox(config, inbox, "551145381234").body!), { history_days: 1, phone: "551145381234" });
});

test("estado do número: ligado, esperando o código, fora com motivo ou só caído", () => {
  assert.equal(readInboxState(null), null);
  assert.equal(readInboxState({ status: "connected", phone: "5511912345678", profile_name: "Boa" })?.phone, "5511912345678");
  const qr = readInboxState({ status: "connecting", qr_code: "aGVsbG8=" });
  assert.equal(qr?.qrCode, "data:image/png;base64,aGVsbG8=");
  assert.equal(readInboxState({ status: "connecting", qr_code: "data:image/png;base64,aGVsbG8=" })?.qrCode, "data:image/png;base64,aGVsbG8=");
  assert.equal(readInboxState({ status: "connecting", qr_code: "\"><script>" })?.qrCode, null);
  assert.deepEqual([readInboxState({ status: "disconnected", reason: "logged_out" })].map(s => [s?.reason, s?.recoverable]), [["logged_out", false]]);
  assert.deepEqual([readInboxState({ status: "disconnected", last_disconnect_reason: "QR Code timeout" })].map(s => [s?.reason, s?.recoverable]), [["code_timeout", false]]);
  assert.deepEqual([readInboxState({ status: "disconnected" })].map(s => [s?.reason, s?.recoverable]), [[null, true]]);
  assert.equal(readInboxState({ status: "hibernated" })?.reason, "plan_limit");
});

test("resposta do envio: enviado, tentar de novo ou falha definitiva, só com o código do erro", () => {
  assert.deepEqual(classifySend(200, { id: "m1", status: "pending" }), { outcome: "SENT", providerMessageId: "m1" });
  assert.equal(classifySend(200, { id: "m1", status: "queued" }).outcome, "SENT");
  assert.equal(classifySend(200, { id: "m1", status: "failed" }).outcome, "FAILED");
  assert.deepEqual(classifySend(400, { error: "recipient_unavailable", message: "5511912345678 não tem WhatsApp" }),
    { outcome: "FAILED", error: "ORKESIO_recipient_unavailable" });
  assert.equal(classifySend(403, { error: "new_chat_limit" }).outcome, "FAILED");
  assert.equal(classifySend(429, { error: "rate_limited" }).outcome, "RETRY");
  assert.deepEqual(classifySend(503, { error: "disconnected" }), { outcome: "RETRY", error: "ORKESIO_disconnected", unlinked: true });
  assert.equal(classifySend(500, { error: "send_failed" }).unsure, false);
  assert.equal(classifySend(502, null).unsure, true);
  assert.equal(readFoundMessage({ messages: [] }), null);
  assert.equal(readFoundMessage({ messages: [{ id: "m1", status: "failed" }] }), null);
  assert.deepEqual(readFoundMessage({ messages: [{ id: "m1", status: "sent" }] }), { outcome: "SENT", providerMessageId: "m1" });
});

/** A fake Orkesio: answers by "METHOD /path"; a function may throw, as a call that never came back. */
type Reply = { status: number; json?: unknown };
function orkesio(answers: Record<string, (body: Record<string, unknown>) => Reply>) {
  const calls: string[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const key = `${init?.method} ${new URL(url).pathname}`;
    calls.push(key);
    const answer = answers[key]?.(init?.body ? JSON.parse(String(init.body)) : {});
    if (!answer) throw new Error("offline");
    return new Response(answer.json === undefined ? null : JSON.stringify(answer.json), { status: answer.status });
  };
  return { calls, fetcher };
}
function database(items: unknown[] = []) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const service = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return { ok: true, payload: name === "claim_route_notifications" ? items : true };
  };
  const states = () => calls.filter(c => c.name === "whatsapp_store_status").map(c => [c.args.p_status, c.args.p_reason]);
  return { calls, service, states };
}
const channel = (changes: Partial<StoreChannel> = {}): StoreChannel =>
  ({ ...inbox, restaurantId: "s1", status: "CONNECTED", paused: false, waiting: 2, ...changes });
async function send(answers: Parameters<typeof orkesio>[0], items: unknown[], over: Partial<StoreChannel> = {}) {
  const api = orkesio(answers), db = database(items), results: [string, SendOutcome][] = [];
  await sendRouteMessages(config, db.service, channel(over), { userId: "u1", routeId: "r1" },
    async (id, result) => { results.push([id, result]); }, { fetcher: api.fetcher, pause: async () => {} });
  return { api, db, results };
}
const up = () => ({ status: 200, json: { status: "connected", phone: "5511912345678" } });

test("envia um aviso por vez pelo número da loja e registra cada um", async () => {
  const { api, results } = await send({ "GET /inbox/status": up,
    "POST /messages": body => ({ status: 200, json: { id: `m-${body.track_id}`, status: "pending" } }) }, [item("n1"), item("n2")]);
  assert.deepEqual(api.calls, ["GET /inbox/status", "POST /messages", "POST /messages"]);
  assert.deepEqual(results.map(([id, r]) => [id, r.outcome, r.providerMessageId]), [["n1", "SENT", "m-n1"], ["n2", "SENT", "m-n2"]]);
});

test("pausado ou sem aviso esperando: nem pergunta à Orkesio", async () => {
  for (const over of [{ paused: true }, { waiting: 0 }]) {
    const { api, db } = await send({}, [item("n1")], over);
    assert.deepEqual([api.calls, db.calls], [[], []]);
  }
});

test("número fora: nada é reservado, e a loja fica sabendo o motivo", async () => {
  const { api, db, results } = await send({ "GET /inbox/status": () => ({ status: 200, json: { status: "disconnected", reason: "logged_out" } }) }, [item("n1")]);
  assert.deepEqual(api.calls, ["GET /inbox/status"]);
  assert.deepEqual(results, []);
  assert.ok(!db.calls.some(c => c.name === "claim_route_notifications"));
  assert.deepEqual(db.states(), [["DISCONNECTED", "logged_out"]]);
});

test("desconectou no meio: os que faltam voltam para a fila", async () => {
  const { api, results } = await send({ "GET /inbox/status": up,
    "POST /messages": () => ({ status: 503, json: { error: "disconnected" } }) }, [item("n1"), item("n2")]);
  assert.equal(api.calls.filter(c => c === "POST /messages").length, 1);
  assert.deepEqual(results.map(([, r]) => r.outcome), ["RETRY", "RETRY"]);
});

test("envio sem resposta: procura pelo nosso código antes de tentar de novo", async () => {
  const sent = await send({ "GET /inbox/status": up, "GET /messages": () => ({ status: 200, json: { messages: [{ id: "m9", status: "sent" }] } }) }, [item("n1")]);
  assert.deepEqual(sent.results, [["n1", { outcome: "SENT", providerMessageId: "m9", error: undefined }]]);
  const lost = await send({ "GET /inbox/status": up, "GET /messages": () => ({ status: 200, json: { messages: [] } }) }, [item("n1")]);
  assert.deepEqual(lost.results.map(([, r]) => [r.outcome, r.error]), [["RETRY", "ORKESIO_UNREACHABLE"]]);
});

test("ligação que só caiu: pede para voltar sozinha e só avisa a loja se continuar fora", async () => {
  const down = { "GET /inbox/status": () => ({ status: 200, json: { status: "disconnected" } }), "POST /inbox/reset": () => ({ status: 202, json: { status: "started" } }) };
  const look = async (status: string) => {
    const api = orkesio(down), db = database();
    await refreshState(config, db.service, { ...inbox, restaurantId: "s1", status }, api.fetcher);
    return [api.calls.at(-1), ...db.states()];
  };
  assert.deepEqual(await look("CONNECTED"), ["POST /inbox/reset", ["CONNECTING", null]]);
  assert.deepEqual(await look("CONNECTING"), ["POST /inbox/reset", ["DISCONNECTED", "dropped"]]);
  // Orkesio did not answer: nothing is known, nothing changes.
  const db = database();
  assert.equal(await refreshState(config, db.service, { ...inbox, restaurantId: "s1", status: "CONNECTED" }, orkesio({}).fetcher), null);
  assert.deepEqual(db.calls, []);
});

test("o que a função aceita", () => {
  const restaurantId = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(readConnectBody({ restaurantId, action: "connect", phone: "(11) 4538-1234" }), { restaurantId, action: "connect", phone: "551145381234" });
  assert.deepEqual(readConnectBody({ restaurantId, action: "status" }), { restaurantId, action: "status" });
  for (const bad of [null, {}, { restaurantId, action: "drop" }, { restaurantId: "x", action: "status" }, { restaurantId, action: "connect", phone: "123" },
    { restaurantId, action: "status", phone: "11912345678" }]) assert.equal(readConnectBody(bad), null);
  assert.equal(readStoreChannel(null), null);
  assert.equal(readStoreChannel({ restaurantId: "s1", inboxId: "r1", token: "t", status: "CONNECTED", paused: false, waiting: 3 })?.waiting, 3);
});

test("cartão e aviso do painel", () => {
  const link = { status: "CONNECTED", paused: false, phone: "5511912345678", profileName: null, reason: null, connectedAt: "2026-12-26T12:00:00Z",
    lastSentAt: "2026-12-26T15:30:00Z", sent24h: 12, failed24h: 1 };
  const data = (changes = {}) => parseStoreWhatsApp({ canManage: true, link: { ...link, ...changes } })!;
  const now = new Date("2026-12-26T16:00:00Z");
  assert.equal(parseStoreWhatsApp({ canManage: true, link: { status: "X" } }), null);
  assert.deepEqual(whatsAppCardState({ canManage: true, link: null }), { label: "Desligado", tone: "off", detail: null });
  assert.equal(whatsAppCardState(data({ connectedAt: null, status: "CONNECTING" })).label, "Desligado");
  assert.match(whatsAppCardState(data(), now).detail!, /^Último aviso enviado às 12:30\. 12 nas últimas 24 horas\. 1 não saiu/);
  assert.equal(whatsAppCardState(data({ paused: true })).label, "Pausado");
  assert.equal(whatsAppCardState(data({ paused: true, status: "DISCONNECTED", reason: "banned" })).label, "Desconectado");
  const off = { status: "DISCONNECTED" as const, reason: "logged_out" };
  assert.match(whatsAppAlert(data().link, off)!, /desconectou.*Aparelhos conectados/);
  assert.equal(whatsAppAlert(data({ paused: true }).link, off), null);
  assert.equal(whatsAppAlert(data({ connectedAt: null }).link, off), null);
  assert.equal(whatsAppAlert(data().link, { status: "CONNECTING", reason: null }), null);
  assert.notEqual(offReason("banned"), offReason(null));
  assert.equal(parseWhatsAppNow({ status: "CONNECTING", qrCode: "https://x/y.png" })?.qrCode, null);
});

test("telefone da loja: celular ou fixo", () => {
  assert.equal(formatStorePhone("11912345678"), "(11) 91234-5678");
  assert.equal(formatStorePhone("1145381234"), "(11) 4538-1234");
  assert.equal(formatStorePhone("+55 11 91234-5678"), "(11) 91234-5678");
  assert.ok(isStorePhone("(11) 4538-1234") && isStorePhone("(11) 91234-5678"));
  assert.ok(!isStorePhone("") && !isStorePhone("4538-1234"));
  assert.equal(shownPhone("551145381234"), "(11) 4538-1234");
  assert.equal(shownPhone("351912345678"), "+351912345678");
  assert.equal(shownPairCode("abcd1234"), "ABCD-1234");
});
