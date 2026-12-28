import { test } from "node:test";
import assert from "node:assert/strict";
import { frameFor, frameOf, imageUrl, liveMap, readLive, readRequest, routePoints, type Frame, type Point } from "../../supabase/functions/_shared/route-map.ts";

const routeId = "11111111-1111-4111-8111-111111111111";
const deliveryId = "33333333-3333-4333-8333-333333333333", otherId = "22222222-2222-4222-8222-222222222222";
const store = { longitude: -46.8389, latitude: -23.0058 };
const stops = [{ longitude: -46.8291, latitude: -23.0112 }, { longitude: -46.8478, latitude: -22.9987 }, { longitude: -46.8402, latitude: -23.0149 }];

/** Where a point falls in the image, as the app projects it (dp from the top left corner). */
function place(point: Point, frame: Frame, width: number, height: number) {
  const scale = 512 * 2 ** frame.zoom;
  const x = (longitude: number) => ((longitude + 180) / 360) * scale;
  const y = (latitude: number) => (0.5 - Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) / (2 * Math.PI)) * scale;
  return [width / 2 + x(point.longitude) - x(frame.longitude), height / 2 + y(point.latitude) - y(frame.latitude)];
}

test("mapa da rota: pedido só com rota, tamanho de celular e tema", () => {
  assert.deepEqual(readRequest({ routeId, width: 358, height: 164, dark: true }), { routeId, deliveryId: null, width: 358, height: 164, dark: true, ownCredits: false });
  assert.equal(readRequest({ routeId, width: 358, height: 164 })?.dark, false);
  assert.equal(readRequest({ routeId, width: 358, height: 164, ownCredits: true })?.ownCredits, true);
  assert.equal(readRequest({ routeId: "x", width: 358, height: 164 }), null);
  assert.equal(readRequest({ routeId, width: 1280, height: 164 }), null);
  assert.equal(readRequest({ routeId, width: 358.5, height: 164 }), null);
  assert.equal(readRequest({ routeId, width: "358", height: 164 }), null);
  assert.equal(readRequest({ routeId, deliveryId, width: 600, height: 840 })?.deliveryId, deliveryId);
  assert.equal(readRequest({ routeId, deliveryId: "x", width: 600, height: 840 }), null);
  assert.equal(readRequest(null), null);
});

test("mapa da rota: loja e paradas com ponto, só da rota pedida", () => {
  const route = { routeId, restaurant: { name: "Loja", ...store }, stops: [
    { deliveryId, status: "NEXT", ...stops[0] },
    { status: "ON_ROUTE", latitude: null, longitude: null },
    { status: "CANCELLED", ...stops[1] },
    { deliveryId: otherId, status: "DELIVERED", latitude: "-23.0149", longitude: "-46.8402" },
  ] };
  assert.deepEqual(routePoints(route, routeId), [store, { ...stops[0], deliveryId }, { ...stops[2], deliveryId: otherId }]);
  assert.equal(routePoints({ ...route, routeId: otherId }, routeId), null);
  assert.equal(routePoints(null, routeId), null);
  assert.deepEqual(routePoints({ routeId }, routeId), []);
});

test("mapa da rota: todos os pontos cabem com folga para o pino, na faixa e no mapa grande", () => {
  for (const [width, height, top, side, bottom] of [[358, 164, 28, 40, 32], [328, 150, 28, 40, 32], [390, 560, 116, 44, 40], [412, 640, 116, 44, 40]]) {
    const frame = frameOf([store, ...stops], width, height)!;
    assert.equal(frame.zoom, Number(frame.zoom.toFixed(2)));
    for (const point of [store, ...stops]) {
      const [x, y] = place(point, frame, width, height);
      assert.ok(x >= side - 0.5 && x <= width - side + 0.5, `x ${x} em ${width}`);
      assert.ok(y >= top - 0.5 && y <= height - bottom + 0.5, `y ${y} em ${height}`);
    }
  }
});

test("mapa da rota: um ponto só, ou todos no mesmo lugar, não passa do zoom de rua", () => {
  assert.equal(frameOf([store], 358, 164)?.zoom, 16);
  assert.equal(frameOf([store, store], 358, 164)?.zoom, 16);
  assert.equal(frameOf([], 358, 164), null);
});

test("mapa da rota: de perto, a imagem é centrada na entrega", () => {
  const request = { routeId, deliveryId, width: 600, height: 840, dark: false, ownCredits: false };
  const pins = [store, { ...stops[0], deliveryId }];
  assert.deepEqual(frameFor(pins, request), { ...stops[0], zoom: 16.5 });
  assert.equal(frameFor(pins, { ...request, deliveryId: otherId }), null);
  assert.deepEqual(frameFor(pins, { ...request, deliveryId: null }), frameOf(pins, 600, 840));
});

test("mapa da rota: o mapa grande recebe o token do celular e os mesmos estilos das imagens", () => {
  assert.equal(readLive({ routeId: routeId.toUpperCase(), live: true }), routeId);
  for (const body of [null, { routeId }, { routeId, live: "true" }, { routeId: "x", live: true }]) assert.equal(readLive(body), null);
  assert.deepEqual(liveMap("pk.app"), { token: "pk.app", dark: "mapbox://styles/rpmhenrique/ctjss7adxvyhg9x2z4ru9y58x", light: "mapbox://styles/mapbox/streets-v12" });
});

test("mapa da rota: ao Mapbox vai só centro, zoom, tamanho e tema", () => {
  const frame = frameOf([store, ...stops], 358, 164)!;
  const url = new URL(imageUrl(frame, { routeId, deliveryId: null, width: 358, height: 164, dark: true, ownCredits: false }, "tok"));
  assert.equal(url.origin + url.pathname,
    `https://api.mapbox.com/styles/v1/rpmhenrique/ctjss7adxvyhg9x2z4ru9y58x/static/${frame.longitude},${frame.latitude},${frame.zoom},0/358x164@2x`);
  assert.deepEqual(Object.fromEntries(url.searchParams), { format: "webp", access_token: "tok" });
  const large = imageUrl(frame, { routeId, deliveryId, width: 600, height: 840, dark: false, ownCredits: false }, "tok");
  assert.match(large, /\/mapbox\/streets-v12\/.*logo=false&attribution=false/);
  assert.ok(!large.includes(deliveryId));
  // The app since 1.0.21 draws the credits over the strip too.
  assert.match(imageUrl(frame, { routeId, deliveryId: null, width: 358, height: 164, dark: true, ownCredits: true }, "tok"), /logo=false&attribution=false/);
  assert.ok(!url.toString().includes(routeId));
});

test("mapa da rota: a função lê a rota com o login do motoboy e devolve só a imagem e o recorte", async () => {
  const env: Record<string, string> = { SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "public", MAPBOX_ACCESS_TOKEN: "tok" };
  let handler: (request: Request) => Response | Promise<Response> = () => new Response();
  Object.assign(globalThis, { Deno: { env: { get: (name: string) => env[name] }, serve: (given: typeof handler) => { handler = given; } } });
  const realFetch = globalThis.fetch;
  const calls: { url: string; authorization: string | null }[] = [];
  let mapbox = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/webp" } });
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    return String(input).startsWith("https://db.test")
      ? Response.json({ routeId, restaurant: store, stops: [{ deliveryId, status: "NEXT", customerName: "Helena", address: "Rua A, 1", ...stops[0] }] })
      : mapbox();
  };
  const ask = (body: unknown, authorization: string | null = "Bearer jwt") => handler(new Request("https://db.test/functions/v1/route-map", {
    method: "POST", headers: authorization ? { authorization } : {}, body: JSON.stringify(body) }));
  try {
    await import("../../supabase/functions/route-map/index.ts");
    const answer = await ask({ routeId, width: 358, height: 164, dark: true });
    assert.equal(answer.status, 200);
    assert.deepEqual([...new Uint8Array(await answer.arrayBuffer())], [1, 2, 3]);
    assert.match(answer.headers.get("x-map-frame")!, /^-46\.\d+,-23\.\d+,\d+(\.\d+)?$/);
    assert.deepEqual([calls[0].url, calls[0].authorization], ["https://db.test/rest/v1/rpc/get_courier_route", "Bearer jwt"]);
    // The courier's login never goes to Mapbox, nor anything about the customer.
    assert.equal(calls[1].authorization, null);
    assert.ok(!/Helena|Rua|jwt/.test(decodeURIComponent(calls[1].url)));

    calls.length = 0;
    assert.equal((await ask({ routeId, width: 358, height: 164 }, null)).status, 401);
    assert.equal((await ask({ routeId })).status, 400);
    assert.equal(calls.length, 0);
    // Another courier's route: Mapbox is never asked.
    assert.equal((await ask({ routeId: otherId, width: 358, height: 164 })).status, 404);
    assert.equal(calls.length, 1);
    mapbox = () => new Response("no", { status: 429 });
    const refused = await ask({ routeId, width: 358, height: 164 });
    assert.equal(refused.status, 502);
    assert.ok(!(await refused.text()).includes("tok"));

    // The large map: without its own public token there is none, and the server's never takes its place.
    calls.length = 0;
    for (const token of [undefined, "sk.secret"]) {
      if (token) env.MAPBOX_APP_TOKEN = token;
      const none = await ask({ routeId, live: true });
      assert.equal(none.status, 503);
      assert.ok(!/tok|sk\./.test(await none.text()));
    }
    assert.equal(calls.length, 0);
    env.MAPBOX_APP_TOKEN = "pk.app";
    assert.equal((await ask({ routeId, live: true }, null)).status, 401);
    assert.equal((await ask({ routeId: otherId, live: true })).status, 404);
    const live = await ask({ routeId, live: true });
    assert.equal(live.status, 200);
    assert.equal(live.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await live.json(), liveMap("pk.app"));
    assert.ok(calls.every(({ url }) => url.startsWith("https://db.test/")), "o Mapbox não é consultado");

    delete env.MAPBOX_ACCESS_TOKEN;
    assert.equal((await ask({ routeId, width: 358, height: 164 })).status, 503);
  } finally {
    globalThis.fetch = realFetch;
    Reflect.deleteProperty(globalThis, "Deno");
  }
});
