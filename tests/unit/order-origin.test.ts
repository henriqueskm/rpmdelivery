import { test } from "node:test";
import assert from "node:assert/strict";
import { originLabel, originTitle } from "../../features/operations/order-origin.ts";
import { boardToState, parseBoard } from "../../features/operations/live/board.ts";

test("etiqueta: o nome do app, ou o caminho quando o sistema não tem nome", () => {
  assert.equal(originLabel({ source: "OPEN_DELIVERY", app: "99Food", externalId: "A1" }), "99Food");
  assert.equal(originLabel({ source: "PRINTER", app: null, externalId: "5127" }), "Impressora");
  assert.equal(originLabel({ source: "OPEN_DELIVERY", app: "  ", externalId: "A1" }), "App de delivery");
});

test("dica: de onde veio e o código no outro sistema", () => {
  assert.equal(originTitle({ source: "PRINTER", app: "Balcão", externalId: "5127" }), "Veio da impressora (Balcão) · código 5127");
  assert.equal(originTitle({ source: "OPEN_DELIVERY", app: null, externalId: "XY-9" }), "Veio do app de delivery · código XY-9");
});

test("iFood: etiqueta iFood e dica sem o id interno (o número do pedido vai nas observações)", () => {
  const ifood = { source: "IFOOD", app: "iFood", externalId: "9c964c28-c833-44bb-9457-9b9accca3a6c" } as const;
  assert.equal(originLabel(ifood), "iFood");
  assert.equal(originLabel({ ...ifood, app: null }), "iFood");
  assert.equal(originTitle(ifood), "Veio do iFood");
});

test("Cardápio Web e Anota AI: o sistema, e o canal quando é outro", () => {
  assert.equal(originLabel({ source: "CARDAPIO_WEB", app: null, externalId: "123" }), "Cardápio Web");
  assert.equal(originLabel({ source: "CARDAPIO_WEB", app: "iFood", externalId: "123" }), "iFood (CW)");
  assert.equal(originTitle({ source: "CARDAPIO_WEB", app: "iFood", externalId: "123" }), "Veio do Cardápio Web (iFood) · código 123");
  assert.equal(originTitle({ source: "CARDAPIO_WEB", app: "Cardápio Web", externalId: "9" }), "Veio do Cardápio Web · código 9");
  assert.equal(originLabel({ source: "ANOTA_AI", app: null, externalId: "A" }), "Anota AI");
  // Saipos and Suitable come as Open Delivery with their name.
  assert.equal(originLabel({ source: "OPEN_DELIVERY", app: "Saipos", externalId: "od-1" }), "Saipos");
});

const now = Date.parse("2026-11-30T20:00:00Z");
const order = (deliveryId: string) => ({
  deliveryId, orderId: `o-${deliveryId}`, reference: deliveryId, customer: "Carla", phone: "+5511987654321",
  address: "Rua A, 10", neighborhood: "Centro", complement: null, notes: null,
  orderedAt: "2026-11-30T19:30:00Z", createdAt: "2026-11-30T19:31:00Z", promisedMinutes: 45,
  orderStatus: "OPEN", deliveryStatus: "WAITING", failedAttempts: 0,
});
const board = {
  serverNow: "2026-11-30T20:00:00Z",
  restaurant: { defaultPromiseMinutes: 45, issueTimeoutMinutes: 10 },
  couriers: [], routes: [], issues: [], orders: [order("d1"), order("d2")],
};

test("quadro: pedido importado mostra de onde veio; pedido do painel não mostra nada", () => {
  const withSources = { ...board, orderSources: [{ deliveryId: "d2", source: "PRINTER", app: "Balcão", externalId: "5127" }] };
  const orders = boardToState(parseBoard(withSources)!, { now }).state.orders;
  assert.deepEqual(orders.find(o => o.id === "d2")!.origin, { source: "PRINTER", app: "Balcão", externalId: "5127" });
  assert.equal("origin" in orders.find(o => o.id === "d1")!, false);
  const fromIfood = { ...board, orderSources: [{ deliveryId: "d1", source: "IFOOD", app: "iFood", externalId: "abc" }] };
  assert.deepEqual(boardToState(parseBoard(fromIfood)!, { now }).state.orders.find(o => o.id === "d1")!.origin,
    { source: "IFOOD", app: "iFood", externalId: "abc" });
  const fromCw = { ...board, orderSources: [{ deliveryId: "d1", source: "CARDAPIO_WEB", app: "iFood", externalId: "555" }] };
  assert.equal(boardToState(parseBoard(fromCw)!, { now }).state.orders.find(o => o.id === "d1")!.origin?.source, "CARDAPIO_WEB");
  // Before the import migration there is no list: nothing changes.
  assert.equal(boardToState(parseBoard(board)!, { now }).state.orders.some(o => o.origin), false);
});

test("quadro: origem estranha recusa a resposta inteira", () => {
  for (const bad of [{ source: "PANEL", app: null, externalId: "1" }, { source: "PRINTER", app: 3, externalId: "1" },
    { source: "OPEN_DELIVERY", app: null, externalId: null }])
    assert.equal(parseBoard({ ...board, orderSources: [{ deliveryId: "d2", ...bad }] }), null);
});
