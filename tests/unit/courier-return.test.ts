import { test } from "node:test";
import assert from "node:assert/strict";
import { courierReturns, couriersInOrder, courierTask, freeTimeText, nextBack, returnText } from "../../features/operations/courier-return.ts";
import { mapRoutes } from "../../features/operations/map/map-routes.ts";
import { legKey, returnSeconds, type StreetLeg, type StreetLegs } from "../../features/operations/map/street-legs.ts";
import type { DemoState } from "../../features/operations/model.ts";

const p = (latitude: number, longitude: number) => ({ latitude, longitude });
const STORE = p(-23, -46.8), A = p(-23.01, -46.8), B = p(-23.02, -46.8);
const way = (from: typeof STORE, to: typeof STORE, seconds: number): [string, StreetLeg] => [legKey(from, to), { seconds, meters: 1000, line: [from, to] }];
const legs: StreetLegs = new Map([way(STORE, A, 100), way(A, B, 200), way(B, STORE, 300)]);
const NOW = 1_800_000_000_000;

type Delivery = "NEXT" | "ON_ROUTE" | "DELIVERED" | "ATTEMPT_FAILED";
const board = (deliveries: [Delivery, Delivery], status = "ON_ROUTE", extra: object = {}) => ({
  couriers: [
    { id: "ana", name: "Ana Souza", activeLink: true, shift: status === "PREPARING" ? "AVAILABLE" : status, queueOrder: 1 },
    { id: "beto", name: "Beto Lima", activeLink: true, shift: "PENDING", queueOrder: 2 },
  ],
  orders: [
    { id: "a", reference: "1", customer: "A", delivery: deliveries[0], location: A },
    { id: "b", reference: "2", customer: "B", delivery: deliveries[1], location: B },
  ],
  routes: [{ id: "r", reference: "R-7", courierId: "ana", status, orderIds: ["a", "b"] }],
  routePositions: { r: { ...p(-23.005, -46.8), recordedAt: NOW } },
  ...extra,
}) as unknown as DemoState;
const seconds = (state: DemoState, known = legs) => {
  const value = returnSeconds(mapRoutes(state)[0], STORE, known);
  return value === null ? null : Math.round(value);
};

test("volta: o que falta do caminho, 3 min em cada porta que falta e a volta para a loja", () => {
  // Half of the first way, the second one, two doors and the way back.
  assert.equal(seconds(board(["NEXT", "ON_ROUTE"])), 50 + 200 + 2 * 180 + 300);
  const second = { routePositions: { r: { ...p(-23.015, -46.8), recordedAt: NOW } } };
  assert.equal(seconds(board(["DELIVERED", "NEXT"], "ON_ROUTE", second)), 100 + 180 + 300);
  const back = { routePositions: { r: { ...p(-23.01, -46.8), recordedAt: NOW } } };
  assert.equal(seconds(board(["DELIVERED", "DELIVERED"], "RETURNING", back)), 150);
  // Everything delivered, the app has not closed the route yet: already the way back.
  assert.equal(seconds(board(["DELIVERED", "DELIVERED"], "ON_ROUTE", back)), 150);
});

test("sem GPS, com ocorrência, na loja ou sem o caminho das ruas não há previsão", () => {
  assert.equal(seconds(board(["NEXT", "ON_ROUTE"], "ON_ROUTE", { routePositions: {} })), null);
  assert.equal(seconds(board(["ATTEMPT_FAILED", "ON_ROUTE"])), null);
  assert.equal(seconds(board(["NEXT", "ON_ROUTE"], "PREPARING")), null);
  assert.equal(seconds(board(["NEXT", "ON_ROUTE"]), new Map([way(STORE, A, 100), way(A, B, 200)])), null);
  const off = board(["NEXT", "ON_ROUTE"], "ON_ROUTE", { locationOff: { r: { since: NOW - 300_000, reason: "SWITCHED_OFF" } } });
  assert.deepEqual(courierReturns(off, mapRoutes(off), STORE, legs, NOW), { ana: null });
  assert.equal(returnText(null), "sem previsão");
  assert.equal(returnText(50), "chegando");
  assert.equal(returnText(700), "volta em ~12 min");
});

test("tempo livre: minutos até uma hora, depois horas e, passado um dia, dias", () => {
  const texts = [0, 59, 60, 90, 120, 1439, 1440, 1470, 1560, 4380].map(freeTimeText);
  assert.deepEqual(texts, ["0 min", "59 min", "1 h", "1 h 30 min", "2 h", "23 h 59 min", "1 d", "1 d", "1 d 2 h", "3 d 1 h"]);
});

test("quem volta antes fica em cima, logo depois da fila; a Montagem avisa só quando ninguém está livre", () => {
  const state = board(["NEXT", "ON_ROUTE"]);
  state.couriers = ["livre", "sem", "tarde", "cedo"].map((id, i) => ({ id, name: `${id} Silva`, initials: "", activeLink: true, queueOrder: i, availableMinutes: 0,
    shift: id === "livre" ? "AVAILABLE" : "ON_ROUTE" }));
  state.routes = [];
  const returns = { sem: null, tarde: 900, cedo: 240 };
  assert.deepEqual(couriersInOrder(state, returns).map(c => c.id), ["livre", "cedo", "tarde", "sem"]);
  assert.equal(nextBack(state, returns), null);
  state.couriers.shift();
  assert.equal(nextBack(state, returns), "cedo volta em ~4 min.");
  assert.equal(nextBack(state, { cedo: 20 }), "cedo está chegando.");
  assert.equal(nextBack(state, { cedo: null }), null);
});

test("a linha embaixo do nome diz o que falta", () => {
  const task = (state: DemoState, estimates = {}) => courierTask(state, state.couriers[0], mapRoutes(state), estimates);
  assert.equal(task(board(["NEXT", "ON_ROUTE"])), "Em rota · faltam 2 de 2 entregas");
  assert.equal(task(board(["DELIVERED", "NEXT"])), "Em rota · falta 1 de 2 entregas");
  assert.equal(task(board(["ATTEMPT_FAILED", "ON_ROUTE"])), "Em rota · com ocorrência");
  assert.equal(task(board(["DELIVERED", "DELIVERED"], "RETURNING")), "Retornando para a loja");
  assert.equal(task(board(["NEXT", "ON_ROUTE"], "PREPARING"), { r: "~16 min · 5,9 km" }), "R-7 · 2 entregas · ~16 min fora");
  const state = board(["NEXT", "ON_ROUTE"]);
  assert.equal(courierTask(state, state.couriers[1], mapRoutes(state)), null);
});
