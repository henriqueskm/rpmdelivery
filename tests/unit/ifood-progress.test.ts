import { test } from "node:test";
import assert from "node:assert/strict";
import { ifoodProgressView } from "../../features/operations/ifood-progress.ts";
import { boardToState, parseBoard } from "../../features/operations/live/board.ts";

test("andamento do iFood: aceito, enviando e recusado", () => {
  assert.deepEqual(ifoodProgressView({ sent: 4, failedStep: null, pending: false }),
    { tone: "ok", text: "iFood ✓ Saiu para entrega", title: "O iFood aceitou o andamento até \"Saiu para entrega\"." });
  assert.equal(ifoodProgressView({ sent: 5, failedStep: null, pending: false })!.text, "iFood ✓ Chegou no cliente");
  assert.equal(ifoodProgressView({ sent: 1, failedStep: null, pending: true })!.text, "iFood: enviando \"Indo à loja\"");
  assert.equal(ifoodProgressView({ sent: 0, failedStep: null, pending: true })!.tone, "waiting");
  const refused = ifoodProgressView({ sent: 3, failedStep: 4, pending: false })!;
  assert.equal(refused.tone, "refused");
  assert.equal(refused.text, "iFood recusou \"Saiu para entrega\"");
  assert.match(refused.title, /gestor do iFood/);
});

test("andamento do iFood: recusa vale mais que um passo esperando; nada a dizer sem passos", () => {
  assert.equal(ifoodProgressView({ sent: 0, failedStep: 1, pending: true })!.tone, "refused");
  assert.equal(ifoodProgressView({ sent: 0, failedStep: null, pending: false }), null);
  assert.equal(ifoodProgressView(undefined), null);
});

const now = Date.parse("2026-12-02T20:00:00Z");
const order = (deliveryId: string) => ({
  deliveryId, orderId: `o-${deliveryId}`, reference: deliveryId, customer: "Carla", phone: null,
  address: "Rua A, 10", neighborhood: "Centro", complement: null, notes: null,
  orderedAt: "2026-12-02T19:30:00Z", createdAt: "2026-12-02T19:31:00Z", promisedMinutes: 45,
  orderStatus: "DELIVERING", deliveryStatus: "ON_ROUTE", failedAttempts: 0,
});
const board = {
  serverNow: "2026-12-02T20:00:00Z",
  restaurant: { defaultPromiseMinutes: 45, issueTimeoutMinutes: 10 },
  couriers: [], routes: [], issues: [], orders: [order("d1"), order("d2")],
};

test("quadro: o andamento do iFood vai para o pedido certo; sem a lista, nada muda", () => {
  const withProgress = { ...board, ifoodProgress: [{ deliveryId: "d2", sent: 4, failedStep: 5, pending: false }] };
  const orders = boardToState(parseBoard(withProgress)!, { now }).state.orders;
  assert.deepEqual(orders.find(o => o.id === "d2")!.ifood, { sent: 4, failedStep: 5, pending: false });
  assert.equal("ifood" in orders.find(o => o.id === "d1")!, false);
  assert.equal(boardToState(parseBoard(board)!, { now }).state.orders.some(o => o.ifood), false);
});

test("quadro: andamento estranho recusa a resposta inteira", () => {
  for (const bad of [{ sent: -1, failedStep: null, pending: false }, { sent: 6, failedStep: null, pending: false },
    { sent: 1, failedStep: 0, pending: false }, { sent: 1, failedStep: null, pending: "sim" }, { sent: "1", failedStep: null, pending: true }])
    assert.equal(parseBoard({ ...board, ifoodProgress: [{ deliveryId: "d1", ...bad }] }), null);
});
