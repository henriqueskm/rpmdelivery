import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePolyline, encodePolyline } from "../../features/route-planning/polyline.ts";
import type { MapRoute, MapStopState } from "../../features/operations/map/map-routes.ts";
import { detourPoints, legKey, missesLeg, parseDetour, parseLegs, routeAhead, routeText, tripPoints, tripSegments, tripText, type StreetLegs } from "../../features/operations/map/street-legs.ts";

const p = (latitude: number, longitude: number) => ({ latitude, longitude });
const STORE = p(-23, -46.8);
const A = p(-23.01, -46.8), B = p(-23.01, -46.79), C = p(-23, -46.79);
/** Each way goes around a corner, so a street line is never the straight one. */
const corner = (from: typeof STORE, to: typeof STORE) => p(from.latitude, to.longitude + 0.001);
const answer = (points: (typeof STORE)[], seconds = 120, meters = 1000) =>
  ({ legs: points.slice(1).map((to, i) => ({ seconds, meters, path: encodePolyline([points[i], corner(points[i], to), to]) })) });
const known = (...trips: (typeof STORE)[][]): StreetLegs => new Map(trips.flatMap(points => parseLegs(answer(points), points)));
const route = (states: MapStopState[], extra: Partial<MapRoute> = {}): MapRoute => ({
  id: "r-1", reference: "R-1", courier: "Ana", status: "ON_ROUTE", color: "#000", failed: false,
  stops: states.map((state, i) => ({ id: `o-${i}`, reference: `${i}`, customer: "", number: i + 1, state, at: [A, B, C][i] })), ...extra,
});
const ends = (segments: { points: (typeof STORE)[]; street: boolean }[]) => segments.map(s => [s.points[0], s.points.at(-1), s.street]);

test("polyline: o exemplo público da codificação, ida e volta; texto cortado não inventa ponto", () => {
  const line = [p(38.5, -120.2), p(40.7, -120.95), p(43.252, -126.453)];
  assert.equal(encodePolyline(line), "_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.deepEqual(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@"), line);
  assert.deepEqual(decodePolyline("_p~iF~ps|U_ulLnnq"), line.slice(0, 1));
  assert.deepEqual(decodePolyline(""), []);
});

test("a viagem pedida é loja, paradas com endereço na ordem e loja; sem loja ou sem parada não se pede nada", () => {
  assert.deepEqual(tripPoints(STORE, [A, undefined, B]), [STORE, A, B, STORE]);
  assert.deepEqual(tripPoints(undefined, [A]), []);
  assert.deepEqual(tripPoints(STORE, [undefined]), []);
});

test("trocar a ordem só pede os trechos novos; a mesma viagem nunca pede de novo", () => {
  const legs = known([STORE, A, B, STORE]);
  assert.equal(missesLeg([STORE, A, B, STORE], legs), false);
  assert.equal(missesLeg([STORE, B, A, STORE], legs), true);
  assert.equal(legs.has(legKey(STORE, A)), true);
  // The answer must match the question.
  assert.deepEqual(parseLegs(answer([STORE, A]), [STORE, A, B]), []);
  assert.deepEqual(parseLegs({ legs: [null, { seconds: 1, meters: 1, path: "" }] }, [STORE, A, B]).map(([key]) => key), [legKey(A, B)]);
});

test("montagem: pelas ruas onde o caminho é conhecido, reta onde ainda não", () => {
  const legs = known([STORE, A]);
  assert.deepEqual(ends(tripSegments([STORE, A, B, C], legs)), [[STORE, A, true], [A, C, false]]);
  assert.deepEqual(ends(tripSegments([STORE, A, B, C], known([STORE, A, B, C]))), [[STORE, C, true]]);
  assert.deepEqual(tripSegments([STORE], legs), []);
});

test("montagem: tempo e km da volta inteira, com 3 min em cada porta; falta um trecho ou endereço, nada", () => {
  const legs = known([STORE, A, B, STORE]);
  assert.equal(tripText(STORE, [A, B], legs), "~12 min · 3 km");
  assert.equal(tripText(STORE, [B, A], legs), null);
  assert.equal(tripText(STORE, [A, undefined, B], legs), null);
  assert.equal(tripText(STORE, [], legs), null);
});

test("rota na rua: sai do motoboy, segue o que falta e conta só o que falta", () => {
  const legs = known([STORE, A, B, C, STORE]);
  const riding = route(["done", "todo", "todo"], { position: p(-23.0101, -46.7945) });
  const { segments, left } = routeAhead(riding, STORE, legs);
  assert.deepEqual(ends(segments), [[riding.position, C, true]]);
  // Some 5/6 of the way from A to B (which overshoots the corner) is still ahead... less than two whole legs.
  assert.ok(left!.meters > 1000 && left!.meters < 2000, String(left!.meters));
  assert.match(routeText(riding, STORE, legs)!, /^última entrega em ~\d+ min \(1,\d\u00a0km\)$/);
  // Nobody knows where the courier is: the line stays, the time does not.
  assert.deepEqual(ends(routeAhead({ ...riding, position: undefined }, STORE, legs).segments), [[A, C, true]]);
  assert.equal(routeText({ ...riding, position: undefined }, STORE, legs), null);
  // Far from the planned way: straight to the next stop, and the streets from there on.
  const away = { ...riding, position: p(-23.05, -46.85) };
  assert.deepEqual(ends(routeAhead(away, STORE, legs).segments), [[away.position, B, false], [B, C, true]]);
  assert.equal(routeText(away, STORE, legs), null);
  // Stopped on an issue: the store decides first.
  assert.equal(routeText({ ...riding, failed: true }, STORE, legs), null);
});

test("motoboy fora do caminho previsto: pede de onde ele está, segue as ruas e só pede de novo se sair dele", () => {
  // The delivery is beside the store and the courier comes from the other side of town.
  const planned = known([STORE, A, STORE]);
  const far = route(["todo"], { position: p(-23.05, -46.85) });
  const asked = detourPoints(far, STORE, planned);
  assert.deepEqual(asked, [far.position, A, STORE]);
  const legs: StreetLegs = new Map([...planned, ...parseDetour(answer(asked, 600, 6000), asked, "r-1")]);
  const { segments, left } = routeAhead(far, STORE, legs);
  assert.deepEqual(ends(segments), [[far.position, A, true]]);
  assert.deepEqual([left!.seconds, left!.meters].map(Math.round), [600, 6000]);
  assert.match(routeText(far, STORE, legs)!, /^última entrega em ~10 min \(6\u00a0km\)$/);
  assert.deepEqual(detourPoints(far, STORE, legs), []);
  // Riding along it: nothing to ask, and less ahead.
  const closer = { ...far, position: p(-23.05, -46.82) };
  assert.deepEqual(detourPoints(closer, STORE, legs), []);
  assert.ok(routeAhead(closer, STORE, legs).left!.meters < 6000);
  // Another turn: from the new place. The way is that courier's alone.
  const lost = { ...far, position: p(-23.09, -46.7) };
  assert.deepEqual(detourPoints(lost, STORE, legs), [lost.position, A, STORE]);
  assert.deepEqual(detourPoints({ ...closer, id: "r-2" }, STORE, legs), [closer.position, A, STORE]);
});

test("caminho novo só com o previsto já conhecido, com GPS e na rua; na volta vai direto à loja", () => {
  const planned = known([STORE, A, B, STORE]);
  const position = p(-23.05, -46.85);
  assert.deepEqual(detourPoints(route(["todo", "todo"], { position }), STORE, new Map()), []);
  assert.deepEqual(detourPoints(route(["todo", "todo"]), STORE, planned), []);
  assert.deepEqual(detourPoints(route(["todo", "todo"], { position, status: "PREPARING" }), STORE, planned), []);
  assert.deepEqual(detourPoints(route(["done", "todo"], { position }), STORE, planned), [position, B, STORE]);
  assert.deepEqual(detourPoints(route(["done", "done"], { position, status: "RETURNING" }), STORE, planned), [position, STORE]);
});

test("entrega fora da ordem: com GPS pede o resto da rota, que passa a seguir as ruas", () => {
  const planned = known([STORE, A, B, C, STORE]);
  const skipped = route(["todo", "done", "todo"], { position: STORE });
  const asked = detourPoints(skipped, STORE, planned);
  assert.deepEqual(asked, [STORE, A, C, STORE]);
  const legs: StreetLegs = new Map([...planned, ...parseDetour(answer(asked), asked, "r-1")]);
  assert.deepEqual(ends(routeAhead(skipped, STORE, legs).segments), [[STORE, C, true]]);
  assert.deepEqual(detourPoints(skipped, STORE, legs), []);
});

test("entrega fora da ordem e sem GPS: aquele trecho fica reto", () => {
  const legs = known([STORE, A, B, C, STORE]);
  const { segments, left } = routeAhead(route(["todo", "done", "todo"]), STORE, legs);
  assert.deepEqual(ends(segments), [[STORE, A, true], [A, C, false]]);
  assert.equal(left, null);
});

test("sem nenhum caminho conhecido a linha é a de sempre: do motoboy, ou da última entrega, para o que falta", () => {
  const none: StreetLegs = new Map();
  const line = (r: MapRoute) => routeAhead(r, STORE, none).segments.map(s => s.points);
  assert.deepEqual(line(route(["done", "todo", "todo"], { position: p(-23.005, -46.8) })), [[p(-23.005, -46.8), B, C]]);
  assert.deepEqual(line(route(["done", "todo", "todo"])), [[A, B, C]]);
  assert.deepEqual(line(route(["done", "done", "done"], { status: "RETURNING", position: B })), [[B, STORE]]);
  assert.deepEqual(routeAhead(route(["todo"]), undefined, none).segments, []);
});

test("rota em preparação e volta para a loja", () => {
  const legs = known([STORE, A, B, C, STORE]);
  assert.equal(routeText(route(["todo", "todo", "todo"], { status: "PREPARING" }), STORE, legs), "~17 min · 4 km");
  const back = route(["done", "done", "done"], { status: "RETURNING", position: C });
  assert.deepEqual(ends(routeAhead(back, STORE, legs).segments), [[C, STORE, true]]);
  assert.match(routeText(back, STORE, legs)!, /^~2 min · /);
});
