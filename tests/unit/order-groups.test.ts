import { test } from "node:test";
import assert from "node:assert/strict";
import { cutGroups, groupOrders, nearestFirst, ROUTE_LIMIT, toggleGroup, type OrderGroup } from "../../features/operations/order-groups.ts";
import { MINUTE } from "../../features/operations/deadlines.ts";
import type { DemoOrder } from "../../features/operations/model.ts";

const NOW = 1_800_000_000_000;
const STORE = { latitude: -23, longitude: -46.8 };
/** Due in [minutes]; [km] north of the store. */
const order = (id: string, minutes: number, neighborhood = "Centro", km?: number) => ({
  id, reference: id, customer: id, neighborhood, orderedAt: NOW + (minutes - 60) * MINUTE, createdAt: NOW, promisedMinutes: 60,
  location: km === undefined ? undefined : { latitude: STORE.latitude + km / 111, longitude: STORE.longitude },
}) as unknown as DemoOrder;
const brief = (groups: OrderGroup[]) => groups.map(group => [group.name, group.orders.map(o => o.id).join(" ")]);
const byDeadline = { arrangement: "deadline", now: NOW } as const;
const byBairro = { arrangement: "neighborhood", now: NOW } as const;

test("por prazo: o que vence antes em cima, em faixas; faixa vazia não aparece", () => {
  const orders = [order("novo", 50), order("perto", 10), order("agora", 0), order("velho", -20), order("onze", 11)];
  assert.deepEqual(brief(groupOrders(orders, byDeadline)),
    [["Atrasados", "velho agora"], ["Vencem em até 10 min", "perto"], ["No prazo", "onze novo"]]);
  assert.deepEqual(brief(groupOrders([orders[0]], byDeadline)), [["No prazo", "novo"]]);
  assert.deepEqual(groupOrders([], byDeadline), []);
  assert.deepEqual(brief(groupOrders(orders.slice(0, 3), { ...byDeadline, filteredAs: "Encontrados" })), [["Encontrados", "agora perto novo"]]);
  assert.deepEqual(groupOrders([], { ...byDeadline, filteredAs: "Encontrados" }), []);
});

test("por bairro: o bairro com o pedido mais urgente em cima; grafias iguais juntas; sozinhos no fim", () => {
  const orders = [order("a", 40, "Centro"), order("b", 5, "Jd. Tereza"), order("c", 30, "centro "), order("d", 50, "Jardim Tereza"),
    order("e", -5, "Engenho"), order("f", 20, "")];
  const groups = groupOrders(orders, byBairro);
  assert.deepEqual(brief(groups), [["Jd. Tereza", "b d"], ["centro", "c a"], ["Sozinhos no bairro", "e f"]]);
  assert.deepEqual(groups.map(group => !!group.sameNeighborhood), [true, true, false]);
});

test("lista muito longa: corta as linhas, não os grupos dobrados", () => {
  const groups = groupOrders([order("a", -1), order("b", -2), order("c", 5), order("d", 50), order("e", 55)], byDeadline);
  const cut = cutGroups(groups, 3, new Set());
  assert.deepEqual(cut.shown.map(({ rows }) => rows.length), [2, 1]);
  assert.equal(cut.hidden, 2);
  const folded = cutGroups(groups, 3, new Set(["late"]));
  assert.deepEqual(folded.shown.map(({ rows }) => rows.length), [0, 1, 2]);
  assert.equal(folded.hidden, 0);
});

test("o grupo entra na rota do mais perto para o mais longe, a partir da última parada", () => {
  const near = order("perto", 50, "Centro", 1), middle = order("meio", 10, "Centro", 2), far = order("longe", 5, "Centro", 5);
  const noPoint = order("sem", 1, "Centro");
  assert.deepEqual(nearestFirst([noPoint, far, middle, near], STORE).map(o => o.id), ["perto", "meio", "longe", "sem"]);
  // No store on the map: starts at the most urgent one.
  assert.deepEqual(nearestFirst([far, middle, near], undefined).map(o => o.id), ["longe", "meio", "perto"]);
  const other = order("outra", 30, "Engenho", 6);
  const orders = [near, middle, far, other];
  const [centro] = groupOrders([near, middle, far], byBairro);
  assert.deepEqual(toggleGroup(centro, ["outra"], orders, STORE), ["outra", "longe", "meio", "perto"]);
  // What is already in keeps its place.
  assert.deepEqual(toggleGroup(centro, ["longe"], orders, STORE), ["longe", "meio", "perto"]);
  assert.deepEqual(toggleGroup(centro, ["longe", "outra", "perto", "meio"], orders, STORE), ["outra"]);
});

test("um clique nunca passa do limite de uma rota; no limite, o clique tira o grupo", () => {
  const many = Array.from({ length: 40 }, (_, i) => order(`p${i}`, 60 - i, "Centro", i + 1));
  const [group] = groupOrders(many, byBairro);
  const full = toggleGroup(group, [], many, STORE);
  assert.equal(full.length, ROUTE_LIMIT);
  // The 30 most urgent are the farthest ones here; they go in from the nearest on.
  assert.deepEqual([full[0], full.at(-1)], ["p10", "p39"]);
  assert.deepEqual(toggleGroup(group, full, many, STORE), []);
});
