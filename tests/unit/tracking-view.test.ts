import { test } from "node:test";
import assert from "node:assert/strict";
import {
  arrivalMinutes, clockTime, distanceText, parseTracking, refreshSeconds, stopsBeforeText, trackingTime, trackingView, wayText,
} from "../../lib/tracking/view.ts";
import { encodePolyline } from "../../features/route-planning/polyline.ts";
import {
  MAX_GLIDE_METERS, distanceMeters, glideMs, pointAlong, pointsBounds, publicMapToken,
} from "../../lib/tracking/motion.ts";

const base = {
  status: "ON_ROUTE", restaurantName: "Pizzaria Boa", issueReason: null, stopsBefore: 2,
  courier: null, courierArea: null, distanceMeters: null, destination: null,
  startedAt: "2026-11-13T22:40:00Z", deliveredAt: null,
};
const area = { latitude: -23.015, longitude: -46.835, radiusMeters: 800, recordedAt: "2026-11-13T22:50:00Z" };

test("área aproximada e distância só passam quando bem formadas", () => {
  assert.deepEqual(parseTracking({ ...base, courierArea: area, distanceMeters: 2000 })?.courierArea, area);
  assert.equal(parseTracking({ ...base, courierArea: area, distanceMeters: 2000 })?.distanceMeters, 2000);
  for (const bad of [{ ...area, radiusMeters: 0 }, { ...area, radiusMeters: 50_000 }, { ...area, recordedAt: "" },
    { latitude: -23, longitude: -46 }, "x"])
    assert.equal(parseTracking({ ...base, courierArea: bad })?.courierArea, null);
  for (const bad of [-1, "500", Number.NaN, null]) assert.equal(parseTracking({ ...base, distanceMeters: bad })?.distanceMeters, null);
  assert.deepEqual([distanceText(null, true), distanceText(2000, true), distanceText(1500, true), distanceText(650, false)],
    [null, "a menos de 2 km de você", "a menos de 1,5 km de você", "a 650 m de você"]);
});

test("resposta do get_tracking é validada antes de virar tela", () => {
  assert.deepEqual(parseTracking(base), { ...base, courierWay: null, stopsBefore: 2, promisedAt: null, arrivedAt: null, deliveryCode: false, deliveryCodeDigits: null, store: null, chat: null });
  // The arrival counts only on the customer's turn.
  assert.equal(parseTracking({ ...base, status: "NEXT", arrivedAt: "2026-11-13T22:55:00Z" })?.arrivedAt, "2026-11-13T22:55:00Z");
  assert.equal(parseTracking({ ...base, arrivedAt: "2026-11-13T22:55:00Z" })?.arrivedAt, null);
  assert.equal(parseTracking({ ...base, status: "NEXT", arrivedAt: 5 })?.arrivedAt, null);
  // The store's code at the door: only while the order is still coming, only a real true.
  assert.equal(parseTracking({ ...base, deliveryCode: true })?.deliveryCode, true);
  assert.equal(parseTracking({ ...base, status: "DELIVERED", deliveryCode: true })?.deliveryCode, false);
  assert.equal(parseTracking({ ...base, deliveryCode: "true" })?.deliveryCode, false);
  // Its digits: only with the code asked, and only four of them.
  const digits = (more: object) => parseTracking({ ...base, deliveryCode: true, deliveryCodeDigits: "0482", ...more })?.deliveryCodeDigits;
  assert.equal(digits({}), "0482");
  for (const none of [{ deliveryCode: false }, { status: "DELIVERED" }, { deliveryCodeDigits: "482" },
    { deliveryCodeDigits: 4821 }, { deliveryCodeDigits: "48a1" }, { deliveryCodeDigits: null }]) assert.equal(digits(none), null);
  assert.deepEqual(parseTracking({ ...base, storeLocation: { latitude: -23.01, longitude: -46.83 } })?.store,
    { latitude: -23.01, longitude: -46.83 });
  for (const bad of [null, [], "x", { ...base, status: "LOST" }, { ...base, restaurantName: "" }])
    assert.equal(parseTracking(bad), null);
  const odd = parseTracking({ ...base, stopsBefore: -1, courier: { latitude: 91, longitude: 0, recordedAt: "x" },
    destination: { latitude: "1", longitude: 2 } });
  assert.equal(odd?.stopsBefore, null);
  assert.equal(odd?.courier, null);
  assert.equal(odd?.destination, null);
  const next = parseTracking({ ...base, status: "NEXT",
    courier: { latitude: -23.5, longitude: -46.6, recordedAt: "2026-11-13T22:50:00Z" } });
  assert.deepEqual(next?.courier, { latitude: -23.5, longitude: -46.6, recordedAt: "2026-11-13T22:50:00Z" });
  assert.equal(parseTracking({ ...base, courier: { latitude: 1, longitude: 2 } })?.courier, null);
});

test("caminho pelas ruas: do entregador até o cliente, só na vez dele, com minutos e km", () => {
  const p = (latitude: number, longitude: number) => ({ latitude, longitude });
  const corners = [p(-23.56, -46.64), p(-23.555, -46.64), p(-23.555, -46.632)];
  // As the server sends it: the closest point, the next corner and the text after that corner.
  const rest = encodePolyline(corners).slice(encodePolyline(corners.slice(0, 1)).length);
  const way = { start: [p(-23.562, -46.64), corners[0]], rest, seconds: 301, meters: 1812 };
  const next = { ...base, status: "NEXT", courier: { ...p(-23.5621, -46.6401), recordedAt: "2026-11-13T22:50:00Z" },
    destination: p(-23.5549, -46.6319), courierWay: way };
  const parsed = parseTracking(next)!;
  assert.deepEqual(parsed.courierWay, { line: [p(-23.5621, -46.6401), p(-23.562, -46.64), ...corners, p(-23.5549, -46.6319)],
    seconds: 301, meters: 1812 });
  assert.equal(arrivalMinutes(parsed), "6 min");
  assert.equal(wayText(parsed.courierWay!), "a 1,8 km pelas ruas");
  assert.equal(wayText({ line: [], meters: 12, seconds: 3 }), "a 50 m pelas ruas");
  // The last corner before the door: nothing after it.
  assert.equal(parseTracking({ ...next, courierWay: { ...way, rest: "", seconds: 0 } })?.courierWay?.line.length, 4);
  assert.equal(arrivalMinutes(parseTracking({ ...next, courierWay: { ...way, seconds: 0 } })!), "1 min");
  // An old reading keeps the line and says no minutes; at the door there is nothing left to count.
  const old = parseTracking({ ...next, courierWay: { ...way, seconds: null } })!;
  assert.deepEqual([old.courierWay?.line.length, arrivalMinutes(old)], [6, null]);
  assert.equal(parseTracking({ ...next, arrivedAt: "2026-11-13T22:55:00Z" })?.courierWay, null);
  for (const bad of [null, "x", { ...way, start: [way.start[0]] }, { ...way, start: [p(91, 0), corners[0]] }, { ...way, rest: 5 },
    { ...way, meters: -1 }]) assert.equal(parseTracking({ ...next, courierWay: bad })?.courierWay, null);
  // Never before the turn, nor without the courier's own point.
  assert.equal(parseTracking({ ...next, status: "ON_ROUTE" })?.courierWay, null);
  assert.equal(parseTracking({ ...next, courier: null })?.courierWay, null);
});

test("cada status tem título, etapa e mapa quando é o próximo ou já há área do entregador", () => {
  const parsed = parseTracking(base)!;
  const view = (status: string, extra = {}) => trackingView({ ...parsed, ...extra, status } as typeof parsed);
  assert.deepEqual([view("PREPARING").step, view("ON_ROUTE").step, view("NEXT").step, view("DELIVERED").step],
    [0, 1, 2, 3]);
  assert.equal(view("NEXT").title, "Você é o próximo!");
  assert.equal(view("NEXT", { distanceMeters: 650 }).title, "Você é o próximo!");
  assert.equal(view("NEXT", { distanceMeters: 500 }).title, "Seu pedido está chegando!");
  assert.match(view("NEXT", { distanceMeters: 50 }).detail, /Vá recebê-lo na porta/);
  // At the door ("Cheguei" or GPS within 100 m): it wins over the distance, still the same step.
  const arrived = view("NEXT", { distanceMeters: 650, arrivedAt: "2026-11-13T22:55:00Z" });
  assert.deepEqual([arrived.title, arrived.step, arrived.showMap], ["O entregador chegou!", 2, true]);
  assert.match(arrived.detail, /no seu endereço/);
  assert.equal(view("ON_ROUTE", { distanceMeters: 500 }).title, "Seu pedido está a caminho");
  assert.deepEqual(["PREPARING", "ON_ROUTE", "ATTEMPT_FAILED", "RETURNING_TO_STORE", "DELIVERED", "CANCELLED"]
    .map(status => view(status).showMap), [false, false, false, false, false, false]);
  assert.equal(view("NEXT").showMap, true);
  // From the kitchen on: the store and the customer's pin together; one alone says nothing.
  const pins = { store: { latitude: -23.01, longitude: -46.83 }, destination: { latitude: -23.02, longitude: -46.84 } };
  assert.deepEqual([view("PREPARING", pins).showMap, view("ON_ROUTE", pins).showMap, view("DELIVERED", pins).showMap],
    [true, true, false]);
  assert.equal(view("PREPARING", { store: pins.store }).showMap, false);
  assert.equal(view("ON_ROUTE", { courierArea: area }).showMap, true);
  assert.match(view("ON_ROUTE").detail, /outra entrega/);
  assert.match(view("ON_ROUTE", { stopsBefore: 0 }).detail, /já está na rua/);
  assert.match(view("ATTEMPT_FAILED", { issueReason: "ADDRESS_PROBLEM" }).detail, /endereço\. Pizzaria Boa vai decidir/);
  assert.match(view("ATTEMPT_FAILED", { issueReason: "NEW_REASON" }).detail, /imprevisto/);
  assert.match(view("RETURNING_TO_STORE").detail, /Fale com Pizzaria Boa/);
});

test("contagem de entregas antes, atualização e horário", () => {
  assert.deepEqual([null, 0, 1, 3].map(stopsBeforeText),
    [null, null, "1 entrega antes da sua", "3 entregas antes da sua"]);
  assert.deepEqual(["PREPARING", "ON_ROUTE", "NEXT", "ATTEMPT_FAILED", "RETURNING_TO_STORE", "DELIVERED", "CANCELLED"]
    .map(status => refreshSeconds(status as never)), [30, 15, 15, 15, 30, null, null]);
  assert.equal(clockTime("2026-11-13T22:40:00Z", "America/Sao_Paulo"), "19:40");
  assert.equal(clockTime("x"), null);
  assert.equal(clockTime(null), null);
});

test("horário grande: previsão da loja, previsão passada ou hora da entrega", () => {
  const parsed = parseTracking({ ...base, promisedAt: "2026-11-13T22:51:00Z" })!;
  const at = (status: string, now: string, extra = {}) =>
    trackingTime({ ...parsed, ...extra, status } as typeof parsed, Date.parse(now), "America/Sao_Paulo");
  assert.equal(parsed.promisedAt, "2026-11-13T22:51:00Z");
  for (const status of ["PREPARING", "ON_ROUTE", "NEXT"])
    assert.deepEqual(at(status, "2026-11-13T22:45:00Z"), { label: "Previsão de entrega até", time: "19:51", late: false });
  assert.deepEqual(at("NEXT", "2026-11-13T22:52:00Z"), { label: "Passou da previsão de", time: "19:51", late: true });
  assert.deepEqual(at("DELIVERED", "2026-11-13T23:30:00Z", { deliveredAt: "2026-11-13T22:58:00Z" }),
    { label: "Entregue às", time: "19:58", late: false });
  for (const status of ["ATTEMPT_FAILED", "RETURNING_TO_STORE", "CANCELLED"]) assert.equal(at(status, "2026-11-13T22:45:00Z"), null);
  assert.equal(at("ON_ROUTE", "2026-11-13T22:45:00Z", { promisedAt: null }), null);
});

test("mapa usa só token público", () => {
  assert.equal(publicMapToken(undefined), null);
  assert.equal(publicMapToken(""), null);
  assert.equal(publicMapToken("sk.secret"), null);
  assert.equal(publicMapToken("pk.abc"), "pk.abc");
});

test("entregador desliza entre leituras e salta quando o GPS some", () => {
  const a = { latitude: -23.55, longitude: -46.633 };
  const b = { latitude: -23.551, longitude: -46.633 };
  assert.ok(Math.abs(distanceMeters(a, b) - 111) < 1);
  assert.equal(distanceMeters(a, a), 0);
  assert.equal(glideMs(null, b, 15_000, false), 0, "primeira posição aparece direto");
  assert.equal(glideMs(a, b, 15_000, false), 15_000, "desliza até a próxima leitura");
  assert.equal(glideMs(a, b, 15_000, true), 0, "respeita movimento reduzido");
  assert.equal(glideMs(a, a, 15_000, false), 0, "parado não anima");
  const far = { latitude: a.latitude + (MAX_GLIDE_METERS + 500) / 111_000, longitude: a.longitude };
  assert.equal(glideMs(a, far, 15_000, false), 0, "lacuna de GPS salta");
  assert.deepEqual(pointAlong(a, b, 0.5), { latitude: -23.5505, longitude: -46.633 });
  assert.deepEqual(pointAlong(a, b, 2), b);
  assert.deepEqual(pointAlong(a, b, -1), a);
});

test("enquadramento cobre entregador e endereço", () => {
  assert.equal(pointsBounds([]), null);
  assert.deepEqual(pointsBounds([{ latitude: -23.56, longitude: -46.64 }, { latitude: -23.55, longitude: -46.63 }]),
    [[-46.64, -23.56], [-46.63, -23.55]]);
});
