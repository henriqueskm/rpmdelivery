import { test } from "node:test";
import assert from "node:assert/strict";
import { rebuildRoute, suggestRoutes, type SuggestionOrder } from "../../features/route-planning/grouping.ts";
import {
  arrivedSince, chooseCourier, couriersByRoute, dropRoute, onlyWaiting, openRoute, pinRole, planOf, putIn, takeOut, type Rebuild,
} from "../../features/operations/suggestions/suggested-routes.ts";

const NOW = Date.UTC(2026, 11, 27, 22, 0);
const store = { latitude: -23.0, longitude: -46.8 };
const order = (id: string, address: string, neighborhood: string, latitude: number, longitude: number, minutes: number): SuggestionOrder =>
  ({ id, reference: id, address, neighborhood, createdAt: NOW, deadlineAt: NOW + minutes * 60_000, location: { latitude, longitude } });
// South: two on one street and one next door. West, 8 km away: one alone. North: another alone.
const orders = [
  order("A", "Rua das Acácias, 55", "Centro", -23.04, -46.8, 40), order("B", "Rua das Acácias, 140", "Centro", -23.041, -46.8, 45),
  order("C", "Rua Sul, 1", "Vila Sul", -23.045, -46.8, 50), order("D", "Estrada Oeste, 9", "Chácaras", -23.0, -46.88, 60),
  order("E", "Rua Norte, 3", "Alto", -22.93, -46.8, 70),
];
const rebuild: Rebuild = ids => rebuildRoute(store, orders.filter(item => ids.includes(item.id)), NOW);
const plan = planOf(suggestRoutes(store, orders, NOW).suggestions);
const all = new Set(orders.map(item => item.id));
const ids = (route: { stops: { id: string }[] } | undefined) => route?.stops.map(stop => stop.id);

test("uma rota refeita com os mesmos pedidos dá a mesma sequência, tempo e motivos", () => {
  assert.deepEqual(plan.routes.map(ids), [["A", "B", "C"], ["D"], ["E"]]);
  const again = rebuild(["A", "B", "C"]);
  assert.deepEqual(ids(again), ["A", "B", "C"]);
  assert.equal(again.durationSeconds, plan.routes[0].durationSeconds);
  assert.equal(again.stops[1].reason, "same-street");
  assert.deepEqual(rebuild([]), { stops: [], durationSeconds: 0, distanceMeters: 0, lateCount: 0 });
});

test("tirar um pedido refaz a rota na hora; pôr de volta entra na rota aberta", () => {
  const without = takeOut(plan, "A", rebuild);
  assert.deepEqual(ids(openRoute(without)), ["B", "C"]);
  assert.equal(openRoute(without)!.stops[0].reason, undefined, "o mais urgente dos que ficaram");
  assert.ok(openRoute(without)!.durationSeconds < plan.routes[0].durationSeconds);
  assert.deepEqual(without.removed, ["A"]);
  const west = putIn({ ...without, openId: "s-2" }, "A", rebuild);
  assert.deepEqual([...ids(openRoute(west))!].sort(), ["A", "D"]);
  assert.deepEqual(west.removed, []);
  assert.equal(putIn(plan, "D", rebuild), plan, "quem já está numa rota não entra em outra");
});

test("rota atribuída ou vazia sai da lista e abre a seguinte, sem mudar os números", () => {
  const next = dropRoute({ ...plan, openId: "s-2" }, "s-2");
  assert.deepEqual(next.routes.map(route => route.number), [1, 3]);
  assert.equal(next.openId, "s-3");
  assert.equal(dropRoute(next, "s-3").openId, "s-1");
  assert.equal(dropRoute(plan, "s-3").openId, "s-1", "a aberta continua aberta");
  assert.equal(takeOut({ ...plan, openId: "s-2" }, "D", rebuild).openId, "s-3");
  assert.equal(["s-1", "s-2", "s-3"].reduce(dropRoute, plan).openId, null);
});

test("motoboys seguem a fila; a escolha da loja vale e os outros se ajeitam", () => {
  assert.deepEqual([...couriersByRoute(plan, ["ana", "beto"])], [["s-1", "ana"], ["s-2", "beto"]]);
  const chosen = chooseCourier(plan, "s-2", "ana");
  assert.deepEqual([...couriersByRoute(chosen, ["ana", "beto", "caio"])].sort(), [["s-1", "beto"], ["s-2", "ana"], ["s-3", "caio"]]);
  const moved = chooseCourier(chosen, "s-1", "ana");
  assert.deepEqual([...couriersByRoute(moved, ["ana", "beto"])].sort(), [["s-1", "ana"], ["s-2", "beto"]]);
  // Whoever left the line gives the place to the next one.
  assert.deepEqual([...couriersByRoute(chosen, ["beto"])], [["s-1", "beto"]]);
});

test("pedido despachado ou cancelado sai sozinho; pedido novo espera a loja atualizar", () => {
  assert.equal(onlyWaiting(plan, all, rebuild), plan);
  const waiting = new Set(["A", "C", "E", "F"]);
  const now = onlyWaiting(takeOut(plan, "B", rebuild), waiting, rebuild);
  assert.deepEqual(now.routes.map(ids), [["A", "C"], ["E"]]);
  assert.deepEqual(now.removed, []);
  assert.deepEqual(arrivedSince(now, waiting), ["F"]);
});

test("o pino diz por que o pedido está ali e o que o clique faz", () => {
  const without = takeOut(plan, "C", rebuild);
  assert.deepEqual(pinRole(without, "B"), { kind: "take-out", why: "Mesma rua de #A", action: "Tirar da rota 1" });
  assert.deepEqual(pinRole(without, "D"), { kind: "open", why: "Está na rota 2", action: "Ver a rota 2" });
  assert.equal(pinRole(without, "C").action, "Pôr na rota 1");
  assert.equal(pinRole({ routes: [], openId: null, removed: ["C"] }, "C").action, "Sugerir de novo");
});
