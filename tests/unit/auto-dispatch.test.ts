import { test } from "node:test";
import assert from "node:assert/strict";
import { autoDispatchNotice, autoDispatchStatus, autoRouteNotice, readAutoDispatchSettings } from "../../features/operations/live/auto-dispatch.ts";
import { boardToState, parseBoard } from "../../features/operations/live/board.ts";

const now = Date.parse("2026-12-02T20:00:00Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
/** An order created [age] minutes ago, promised in [promised] minutes, with a pin unless [pin] is false. */
const order = (reference: string, age: number, promised = 60, pin = true) => ({
  deliveryId: `d-${reference}`, orderId: `o-${reference}`, reference, customer: "Carla", phone: null,
  address: "Rua A, 10", neighborhood: "Centro", complement: null, notes: null,
  orderedAt: minutesAgo(age), createdAt: minutesAgo(age), promisedMinutes: promised,
  orderStatus: "OPEN", deliveryStatus: "WAITING", failedAttempts: 0,
  ...(pin ? { latitude: -23.0, longitude: -46.8 } : {}),
});
const courier = (shiftId: string, name: string) => ({ shiftId, name, status: "AVAILABLE", linkActive: true,
  requestedAt: minutesAgo(60), availableSince: minutesAgo(30) });
const state = (orders: ReturnType<typeof order>[], extra: Record<string, unknown> = {}) =>
  boardToState(parseBoard({
    serverNow: new Date(now).toISOString(),
    restaurant: { defaultPromiseMinutes: 60, issueTimeoutMinutes: 10 },
    couriers: [courier("s1", "Ana Souza"), courier("s2", "Bruno Alves")], routes: [], issues: [], orders,
    storeLocation: { latitude: -23.0, longitude: -46.8 }, ...extra,
  })!, { now }).state;
const on = { on: true, holdMinutes: 5, maxStops: 3 };

test("desligado: nada acontece", () => {
  assert.deepEqual(autoDispatchStatus(state([order("1", 30)]), now, { ...on, on: false }), { kind: "off" });
  assert.deepEqual(autoDispatchStatus(state([order("1", 30)]), now, null), { kind: "off" });
});

test("espera juntar pedidos até o mais antigo completar a espera da loja", () => {
  const waiting = autoDispatchStatus(state([order("1", 2), order("2", 1)]), now, on);
  assert.deepEqual(waiting, { kind: "waiting", courierId: "s1", courierName: "Ana Souza", waiting: 2, at: now + 3 * 60_000 });
  assert.deepEqual(autoDispatchStatus(state([order("1", 5), order("2", 1)]), now, on),
    { kind: "due", courierId: "s1", courierName: "Ana Souza", waiting: 2, reason: "hold" });
});

test("não espera quando um pedido está a 10 min do prazo ou a rota já enche", () => {
  // Promised in 14 min, created 4 min ago: 10 min left.
  assert.equal((autoDispatchStatus(state([order("1", 4, 14)]), now, on) as { reason: string }).reason, "urgent");
  // 3 waiting fill a route of 3.
  assert.equal((autoDispatchStatus(state([order("1", 1), order("2", 1), order("3", 0)]), now, on) as { reason: string }).reason, "full");
  // The wait ends earlier when a deadline gets close first.
  const soon = autoDispatchStatus(state([order("1", 0, 12)]), now, on);
  assert.deepEqual(soon, { kind: "waiting", courierId: "s1", courierName: "Ana Souza", waiting: 1, at: now + 2 * 60_000 });
});

test("sem motoboy livre ou só pedidos sem endereço no mapa: parado", () => {
  assert.deepEqual(autoDispatchStatus(state([order("1", 30, 60, false)]), now, on), { kind: "idle" });
  assert.deepEqual(autoDispatchStatus(state([order("1", 30)], { couriers: [] }), now, on), { kind: "idle" });
  // Still on the way to the store: not in line yet.
  const arriving = state([order("1", 30)], { couriers: [courier("s1", "Ana Souza")], shiftArrivals: [{ shiftId: "s1", arrivedAt: null }] });
  assert.deepEqual(autoDispatchStatus(arriving, now, on), { kind: "idle" });
  // A store without its pin cannot group orders.
  assert.deepEqual(autoDispatchStatus(state([order("1", 30)], { storeLocation: null }), now, on), { kind: "off" });
});

test("configuração: lida do get_route_settings; resposta estranha deixa desligado", () => {
  assert.deepEqual(readAutoDispatchSettings({ maxStops: 4, maxDetourMinutes: 7, neighborMeters: 1500,
    autoDispatch: true, autoDispatchHoldMinutes: 3, canEdit: false }), { on: true, holdMinutes: 3, maxStops: 4 });
  assert.equal(readAutoDispatchSettings({ maxStops: 4 }), null);
  assert.equal(readAutoDispatchSettings({ maxStops: 4, autoDispatch: "sim", autoDispatchHoldMinutes: 3 }), null);
  assert.equal(readAutoDispatchSettings(null), null);
});

test("aviso do motoboy livre com o despacho automático", () => {
  const clock = (at: number) => new Date(at).toISOString().slice(11, 16);
  const waiting = autoDispatchStatus(state([order("1", 2), order("2", 1)]), now, on);
  assert.deepEqual(autoDispatchNotice(waiting, false, false, clock),
    { courierId: "s1", name: "Ana Souza", detail: "Rota automática às 20:03, juntando pedidos · 2 pedidos esperando" });
  const due = autoDispatchStatus(state([order("1", 9)]), now, on);
  assert.equal(autoDispatchNotice(due, false, false, clock)!.detail, "Rota automática agora · 1 pedido esperando");
  assert.equal(autoDispatchNotice(due, true, false, clock)!.detail, "Montando a rota automática…");
  assert.equal(autoDispatchNotice(due, false, true, clock)!.detail,
    "Rota automática assim que você terminar a montagem · 1 pedido esperando");
  assert.equal(autoDispatchNotice({ kind: "idle" }, false, false, clock), null);
  assert.equal(autoDispatchNotice({ kind: "off" }, false, false, clock), null);
});

test("aviso da rota montada", () => {
  assert.equal(autoRouteNotice("Ana Souza", ["1050", "1051"]),
    "Rota montada sozinha para Ana Souza: #1050, #1051. Libere a retirada quando os pedidos estiverem prontos.");
  assert.equal(autoRouteNotice("Ana Souza", ["1050"]),
    "Rota montada sozinha para Ana Souza: #1050. Libere a retirada quando o pedido estiver pronto.");
});
