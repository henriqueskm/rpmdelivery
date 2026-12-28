import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attentionText, cardState, integrationOrdersKey, linkOf, outboxesToPing, parseStoreIntegrations, shortTime,
} from "../../lib/integrations/store-integrations.ts";
import {
  OUTBOX_FUNCTIONS, drainOutbox, outboxFunctionsFor, pingOutboxes, readOutboxBody,
  type ClaimedIntegrationAction, type ServiceCall,
} from "../../supabase/functions/_shared/integrations/outbox.ts";
import { alreadyHandled, cancelOrder, findLink, importOrder, logEvent } from "../../supabase/functions/_shared/integrations/link.ts";

const answer = {
  canManage: true,
  integrations: [
    { provider: "CARDAPIO_WEB", status: "ACTIVE", externalAccountId: "cw-1", externalAccountName: "Pizzaria K",
      settings: {}, connectedAt: "2026-12-08T10:00:00Z", lastEventAt: "2026-12-08T17:32:00Z", lastErrorAt: null,
      lastError: null, received24h: 3, failed24h: 0, pendingActions: 1 },
    { provider: "SAIPOS", status: "PAUSED", externalAccountId: "s-1", externalAccountName: null, settings: { statusSync: true },
      connectedAt: "2026-12-08T10:00:00Z", lastEventAt: null, lastErrorAt: null, lastError: null,
      received24h: 0, failed24h: 0, pendingActions: 0 },
    { provider: "SUITABLE", status: "ACTIVE", externalAccountId: "t-1", externalAccountName: null, settings: { statusSync: false },
      connectedAt: "2026-12-08T10:00:00Z", lastEventAt: null, lastErrorAt: null, lastError: null,
      received24h: 0, failed24h: 0, pendingActions: 0 },
    { provider: "OTHER", status: "ACTIVE" },
  ],
  attention: [{ id: 7, provider: "SAIPOS", eventType: "ORDER_CANCELLED_ON_ROUTE", externalOrderId: "od-2", orderId: null, at: "2026-12-08T18:00:00Z" }],
  ifood: { linked: true, lastReadAt: "2026-12-08T18:01:00Z" },
};

test("integrações: lê a resposta, deixa de fora sistemas desconhecidos", () => {
  const data = parseStoreIntegrations(answer)!;
  assert.equal(data.canManage, true);
  assert.deepEqual(data.integrations.map(link => link.provider), ["CARDAPIO_WEB", "SAIPOS", "SUITABLE"]);
  assert.equal(data.ifood?.lastReadAt, "2026-12-08T18:01:00Z");
  assert.equal(linkOf(data, "ANOTA_AI"), null);
  assert.equal(linkOf(data, "CARDAPIO_WEB")?.externalAccountName, "Pizzaria K");
  assert.equal(parseStoreIntegrations({ ...answer, ifood: null })!.ifood, null);
  assert.equal(parseStoreIntegrations(null), null);
  assert.equal(parseStoreIntegrations({ integrations: "x" }), null);
});

test("integrações: o cartão diz o estado", () => {
  const now = new Date("2026-12-08T20:00:00Z");
  const data = parseStoreIntegrations(answer)!;
  assert.deepEqual(cardState(null, false, now), { label: "Em breve", tone: "soon", detail: null });
  assert.equal(cardState(null, true, now).label, "Desligado");
  assert.equal(cardState(linkOf(data, "SAIPOS"), true, now).label, "Pausado");
  const on = cardState(linkOf(data, "CARDAPIO_WEB"), true, now);
  assert.equal(on.label, "Ligado");
  assert.equal(on.detail, "Último pedido ou aviso às 14:32.");
  assert.equal(on.tone, "on");
  const failing = cardState({ ...linkOf(data, "CARDAPIO_WEB")!, failed24h: 2, lastErrorAt: "2026-12-08T19:10:00Z" }, true, now);
  assert.equal(failing.tone, "warning");
  assert.equal(failing.detail, "Falhou às 16:10. O sistema tenta de novo sozinho. Último pedido ou aviso às 14:32.");
  assert.equal(shortTime("2026-12-07T13:05:00Z", now), "07/12 10:05");
  assert.equal(shortTime(null, now), null);
});

test("integrações: o que pede atenção e quais funções o painel chama", () => {
  const data = parseStoreIntegrations(answer)!;
  assert.equal(attentionText(data.attention[0]), "O Saipos cancelou um pedido (pedido od-2) que já está em rota. Avise o motoboy.");
  // Paused (Saipos) and without progress back (Suitable): nothing to send.
  assert.deepEqual(outboxesToPing(data), ["cardapio-web-outbox"]);
  assert.deepEqual(outboxesToPing(null), []);
});

test("integrações: o painel chama o envio na hora quando um pedido de integração muda", () => {
  const saipos = { id: "a", delivery: "ON_ROUTE", origin: { source: "OPEN_DELIVERY" } };
  const cw = { id: "b", delivery: "WAITING", origin: { source: "CARDAPIO_WEB" } };
  const typed = { id: "c", delivery: "WAITING" };
  const printed = { id: "d", delivery: "WAITING", origin: { source: "PRINTER" } };
  const ifood = { id: "e", delivery: "WAITING", origin: { source: "IFOOD" } };
  const before = integrationOrdersKey([cw, saipos, typed, printed, ifood]);
  assert.equal(before, "a:ON_ROUTE|b:WAITING");
  // A mesma situação em outra ordem não conta como mudança.
  assert.equal(integrationOrdersKey([saipos, cw]), before);
  // Cancelado (ou some do quadro): muda. Pedido digitado, da impressora ou do iFood: não.
  assert.notEqual(integrationOrdersKey([{ ...saipos, delivery: "CANCELLED" }, cw]), before);
  assert.notEqual(integrationOrdersKey([cw]), before);
  assert.equal(integrationOrdersKey([saipos, cw, { ...typed, delivery: "CANCELLED" }, { ...ifood, delivery: "CANCELLED" }]), before);
  assert.equal(integrationOrdersKey([typed, printed]), "");
});

const UUID = "11111111-1111-4111-8111-111111111111";
const item = (action: ClaimedIntegrationAction["action"], id: string): ClaimedIntegrationAction => ({
  actionId: id, integrationId: UUID, action, orderId: UUID, deliveryId: UUID, routeId: UUID,
  externalOrderId: "cw-1", sourceApp: null, at: "2026-12-08T18:00:00Z",
  courier: action === "COURIER_ASSIGNED" ? { id: UUID, name: "Ana", phone: "+5511912340000" } : null,
});

test("fila: manda em rodadas, registra cada resultado e para num RETRY", async () => {
  const rounds = [[item("COURIER_ASSIGNED", "a1")], [item("DISPATCHED", "a2")], [item("ARRIVED", "a3")]];
  const completed: Record<string, unknown>[] = [];
  const service: ServiceCall = async (name, args) => {
    if (name === "claim_integration_actions") {
      assert.deepEqual(args, { p_provider: "CARDAPIO_WEB", p_user_id: UUID, p_restaurant_id: null, p_route_id: UUID });
      return { ok: true, payload: rounds.shift() ?? [] };
    }
    completed.push(args);
    return { ok: true, payload: "SENT" };
  };
  const counts = await drainOutbox("CARDAPIO_WEB", { userId: UUID, routeId: UUID }, service, async (claimed) => {
    if (claimed.action === "COURIER_ASSIGNED") return { outcome: "SKIPPED", error: "DRIVER_NOT_MAPPED" };
    if (claimed.action === "DISPATCHED") throw new Error("network");
    return { outcome: "SENT" };
  });
  assert.deepEqual(counts, { sent: 0, skipped: 1, retry: 1, failed: 0 });
  assert.deepEqual(completed.map(c => [c.p_action_id, c.p_outcome]), [["a1", "SKIPPED"], ["a2", "RETRY"]]);
});

test("fila: erro ao reservar sobe com o código", async () => {
  const service: ServiceCall = async () => ({ ok: false, payload: { message: "RPM_STORE_NOT_FOUND" } });
  await assert.rejects(drainOutbox("SAIPOS", { userId: UUID, restaurantId: UUID }, service, async () => ({ outcome: "SENT" })),
    /RPM_STORE_NOT_FOUND/);
});

test("fila: corpo aceito e funções chamadas para a rota", async () => {
  assert.deepEqual(readOutboxBody({ routeId: UUID }), { routeId: UUID, restaurantId: undefined });
  assert.equal(readOutboxBody({ routeId: "x" }), null);
  assert.deepEqual(outboxFunctionsFor(["SAIPOS", "SUITABLE", "CARDAPIO_WEB", "X"]), ["open-delivery-outbox", "cardapio-web-outbox"]);
  assert.equal(OUTBOX_FUNCTIONS.ANOTA_AI, "anota-ai-outbox");
  const called: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    called.push(`${url} ${init.body}`);
    if (url.endsWith("open-delivery-outbox")) throw new Error("down");
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  const service: ServiceCall = async (name, args) => {
    assert.equal(name, "integration_route_providers");
    assert.deepEqual(args, { p_user_id: UUID, p_route_id: UUID });
    return { ok: true, payload: ["CARDAPIO_WEB", "SAIPOS"] };
  };
  assert.equal(await pingOutboxes("https://x.supabase.co", "Bearer jwt", UUID, service, UUID, fetcher), 2);
  assert.deepEqual(called.sort(), [
    `https://x.supabase.co/functions/v1/cardapio-web-outbox {"routeId":"${UUID}"}`,
    `https://x.supabase.co/functions/v1/open-delivery-outbox {"routeId":"${UUID}"}`,
  ]);
});

test("vínculo: achar, registrar evento, importar e cancelar", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const replies: Record<string, unknown> = {
    integration_find: { integrationId: UUID, restaurantId: UUID, provider: "CARDAPIO_WEB", status: "ACTIVE",
      externalAccountId: "cw-1", settings: {}, actorId: UUID },
    integration_log_event: "PROCESSED",
    integration_import_order: { orderId: UUID, deliveryId: UUID, created: true },
    integration_cancel_order: "ON_ROUTE",
  };
  const service: ServiceCall = async (name, args) => { calls.push([name, args]); return { ok: true, payload: replies[name] }; };
  assert.equal((await findLink(service, "CARDAPIO_WEB", { accountId: "cw-1" }))?.integrationId, UUID);
  const previous = await logEvent(service, { provider: "CARDAPIO_WEB", direction: "IN", eventType: "ORDER_CREATED",
    status: "RECEIVED", integrationId: UUID, externalEventId: "evt-1" });
  assert.equal(alreadyHandled(previous), true);
  assert.equal(alreadyHandled(null), false);
  assert.equal(alreadyHandled("FAILED"), false);
  assert.deepEqual(await importOrder(service, UUID, { p_external_id: "1", p_customer_name: "A", p_delivery_address: "Rua" }),
    { ok: true, orderId: UUID, deliveryId: UUID, created: true });
  assert.equal(await cancelOrder(service, UUID, "1"), "ON_ROUTE");
  assert.deepEqual(calls[1][1], { p_provider: "CARDAPIO_WEB", p_direction: "IN", p_event_type: "ORDER_CREATED",
    p_status: "RECEIVED", p_integration_id: UUID, p_external_event_id: "evt-1", p_external_order_id: null,
    p_order_id: null, p_http_status: null, p_error: null });

  const none: ServiceCall = async () => ({ ok: true, payload: null });
  assert.equal(await findLink(none, "SAIPOS", { clientId: "c" }), null);
  const off: ServiceCall = async () => ({ ok: false, payload: { message: "RPM_INTEGRATION_OFF" } });
  assert.deepEqual(await importOrder(off, UUID, { p_external_id: "1", p_customer_name: "A", p_delivery_address: "Rua" }),
    { ok: false, error: "RPM_INTEGRATION_OFF" });
});
