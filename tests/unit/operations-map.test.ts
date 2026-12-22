import { test } from "node:test";
import assert from "node:assert/strict";
import { focusRoute, frameAgain, initialView, openDrawer, showFilter, toggleFilter } from "../../features/operations/map/view-state.ts";
import { framePoints, mapRoutes, routeLine } from "../../features/operations/map/map-routes.ts";
import type { DemoState } from "../../features/operations/model.ts";

const on = (view: { filters: Record<string, boolean> }) => Object.entries(view.filters).filter(([, value]) => value).map(([name]) => name);

test("abrir uma aba deixa só o filtro dela e fechar devolve os que estavam ligados", () => {
  const before = toggleFilter(initialView, "routes");
  const orders = openDrawer(before, "orders");
  assert.deepEqual(on(orders), ["waiting"]);
  assert.equal(orders.frame, before.frame + 1);
  // From one tab to the next: what comes back is still the store's choice, not the first tab's.
  const routes = openDrawer(orders, "routes");
  assert.deepEqual(on(routes), ["routes"]);
  const closed = openDrawer(routes, null);
  assert.equal(closed.drawer, null);
  assert.deepEqual(on(closed), ["waiting", "builder"]);
});

test("na Montagem os pedidos aguardando continuam no mapa, porque é neles que se clica", () => {
  assert.deepEqual(on(openDrawer(initialView, "builder")), ["waiting", "builder"]);
  assert.deepEqual(on(openDrawer(initialView, "couriers")), ["routes"]);
});

test("pôr um pedido na rota liga a Montagem; com outra aba aberta, vale ao fechar", () => {
  const off = toggleFilter(initialView, "builder");
  assert.deepEqual(on(showFilter(off, "builder")), ["waiting", "builder", "routes"]);
  assert.deepEqual(on(showFilter(openDrawer(off, "orders"), "builder")), ["waiting", "builder"]);
  const watching = showFilter(openDrawer(off, "routes"), "builder");
  assert.deepEqual(on(watching), ["routes"]);
  assert.deepEqual(on(openDrawer(watching, null)), ["waiting", "builder", "routes"]);
});

test("ver só uma rota abre a aba Rotas; mostrar tudo ou desligar o filtro volta a todas", () => {
  const one = focusRoute(toggleFilter(initialView, "routes"), "r-1");
  assert.equal(one.drawer, "routes");
  assert.equal(one.routeId, "r-1");
  assert.deepEqual(on(one), ["routes"]);
  assert.equal(frameAgain(one).routeId, null);
  assert.equal(toggleFilter(one, "routes").routeId, null);
  assert.deepEqual(on(openDrawer(one, null)), ["waiting", "builder"]);
});

const at = (n: number) => ({ latitude: -23 - n / 100, longitude: -46.8 });
const state = {
  couriers: [{ id: "c-1", name: "Ana Souza" }, { id: "c-2", name: "Beto Lima" }],
  orders: [
    { id: "o-1", reference: "1", customer: "A", delivery: "DELIVERED", location: at(1) },
    { id: "o-2", reference: "2", customer: "B", delivery: "NEXT", location: at(2) },
    { id: "o-3", reference: "3", customer: "C", delivery: "PENDING" },
    { id: "o-4", reference: "4", customer: "D", delivery: "ATTEMPT_FAILED", location: at(4) },
    { id: "o-5", reference: "5", customer: "E", delivery: "WAITING", location: at(5) },
  ],
  routes: [
    { id: "r-1", reference: "R-1", courierId: "c-1", status: "ON_ROUTE", orderIds: ["o-1", "o-2", "o-3"] },
    { id: "r-2", reference: "R-2", courierId: "c-2", status: "PREPARING", orderIds: ["o-4"] },
    { id: "r-3", reference: "R-3", courierId: "c-2", status: "COMPLETED", orderIds: [] },
  ],
  routePositions: { "r-1": at(3) },
} as unknown as DemoState;

test("rotas no mapa: as concluídas saem, cada parada com seu número e situação", () => {
  const routes = mapRoutes(state);
  assert.deepEqual(routes.map(route => route.id), ["r-1", "r-2"]);
  assert.deepEqual(routes[0].stops.map(stop => [stop.number, stop.state]), [[1, "done"], [2, "todo"], [3, "todo"]]);
  assert.equal(routes[0].courier, "Ana");
  assert.equal(routes[1].failed, true);
  assert.equal(routes[1].position, undefined);
});

test("a linha vai do motoboy para o que falta; sem GPS, da última entrega; parada sem endereço é pulada", () => {
  const [street] = mapRoutes(state);
  assert.deepEqual(routeLine(street, at(0)), [at(3), at(2)]);
  assert.deepEqual(routeLine({ ...street, position: undefined }, at(0)), [at(1), at(2)]);
  assert.deepEqual(routeLine({ ...street, status: "RETURNING" }, at(0)), [at(3), at(0)]);
});

test("o enquadramento cobre só o que os filtros mostram, ou só a rota escolhida, sempre com a loja", () => {
  const common = { store: at(0), orders: [state.orders[4]], selected: ["o-5"], routes: mapRoutes(state) };
  const filters = { waiting: false, builder: false, routes: false };
  assert.deepEqual(framePoints({ ...common, filters: { ...filters, waiting: true }, routeId: null }), [at(0), at(5)]);
  assert.deepEqual(framePoints({ ...common, filters: { ...filters, builder: true }, routeId: null }), [at(0), at(5)]);
  assert.deepEqual(framePoints({ ...common, filters, routeId: null }), [at(0)]);
  assert.deepEqual(framePoints({ ...common, filters: { ...filters, waiting: true, routes: true }, routeId: "r-2" }), [at(0), at(4)]);
});
