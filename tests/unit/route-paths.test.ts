import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRoutePaths, missingStretches } from "../../lib/routing/paths-handler.ts";
import { fetchStreetPaths } from "../../services/routing/mapbox-directions.ts";
import { MatrixError } from "../../services/routing/mapbox-matrix.ts";
import { decodePolyline, encodePolyline } from "../../features/route-planning/polyline.ts";
import { withSupabase } from "./support/supabase-rpc.ts";

const at = (n: number) => ({ latitude: -23 - n / 1000, longitude: -46.8 });
const STORE = "11111111-1111-4111-8111-111111111111";
const pathsRequest = (points: unknown, headers: Record<string, string> = { authorization: "Bearer fake.test.signature" }, extra: object = {}) =>
  new Request("http://localhost/api/routing/paths", { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ restaurantId: STORE, points, ...extra }) });
const leg = (n: number) => ({ seconds: n, meters: n * 10, path: `p${n}` });

test("pede num pedido só do primeiro ao último trecho que falta; rota enorme é cortada em 25 pontos", () => {
  assert.deepEqual(missingStretches([true, true]), []);
  assert.deepEqual(missingStretches([false, false, false]), [[0, 3]]);
  // One more stop at the end: the last known pair is not asked again.
  assert.deepEqual(missingStretches([true, true, false, false]), [[2, 4]]);
  assert.deepEqual(missingStretches([true, false, true, false]), [[1, 4]]);
  assert.deepEqual(missingStretches(Array(30).fill(false)), [[0, 24], [24, 30]]);
});

test("caminhos: valida entrada e login", async () => {
  assert.equal((await handleRoutePaths(pathsRequest([at(0)]))).status, 400);
  assert.equal((await handleRoutePaths(pathsRequest(Array.from({ length: 41 }, (_, i) => at(i))))).status, 400);
  assert.equal((await handleRoutePaths(pathsRequest([at(0), at(1)], {}))).status, 401);
  assert.equal((await handleRoutePaths(pathsRequest([at(0), at(1)], { origin: "https://evil.invalid" }))).status, 403);
});

test("caminhos: tudo guardado não chama o Mapbox; faltando, pede só o pedaço e guarda", async () => {
  const saved: { p_paths: Record<string, unknown>[] }[] = [];
  let cached = [{ leg: 0, ...leg(1) }, { leg: 1, ...leg(2) }];
  const asked: unknown[] = [];
  const fetchPaths = async (points: { latitude: number; longitude: number }[]) => { asked.push(points); return points.slice(1).map((_, i) => leg(50 + i)); };
  await withSupabase((name, body) => {
    if (name === "read_route_paths") return Response.json(cached);
    saved.push(body as never); return Response.json({ saved: 1 });
  }, async () => {
    const all = await (await handleRoutePaths(pathsRequest([at(0), at(1), at(2)]), { fetchPaths })).json();
    assert.deepEqual(all, { legs: [leg(1), leg(2)], fetched: 0, partial: false });
    assert.deepEqual([asked, saved], [[], []]);
    cached = [{ leg: 0, ...leg(1) }];
    // The third order is at the second one's address: nothing to ride there.
    const some = await (await handleRoutePaths(pathsRequest([at(0), at(1), at(2), at(2)]), { fetchPaths })).json();
    assert.deepEqual(some.legs, [leg(1), leg(50), { seconds: 0, meters: 0, path: "" }]);
    assert.deepEqual(asked, [[at(1), at(2)]]);
    assert.deepEqual(saved[0].p_paths, [{ fromLatitude: at(1).latitude, fromLongitude: -46.8, toLatitude: at(2).latitude, toLongitude: -46.8, ...leg(50) }]);
  });
});

test("caminhos: de onde o motoboy está responde, mas aquele ponto não fica guardado", async () => {
  const saved: { p_paths: Record<string, unknown>[] }[] = [];
  const fetchPaths = async (points: unknown[]) => points.slice(1).map((_, i) => leg(50 + i));
  let cached: unknown[] = [{ leg: 1, ...leg(2) }];
  await withSupabase((name, body) => {
    if (name === "read_route_paths") return Response.json(cached);
    saved.push(body as never); return Response.json({ saved: 1 });
  }, async () => {
    const ask = async () => (await (await handleRoutePaths(pathsRequest([at(9), at(1), at(2)], undefined, { fromCourier: true }), { fetchPaths })).json()).legs;
    assert.deepEqual(await ask(), [leg(50), leg(2)]);
    assert.equal(saved.length, 0);
    cached = [];
    assert.deepEqual(await ask(), [leg(50), leg(51)]);
    assert.deepEqual(saved.map(call => call.p_paths.map(path => path.fromLatitude)), [[at(1).latitude]]);
  });
});

test("caminhos: Mapbox fora do ar responde o que se sabe; função ainda não publicada no banco vira 503", async () => {
  await withSupabase(name => Response.json(name === "read_route_paths" ? [{ leg: 0, ...leg(1) }] : {}), async () => {
    const response = await handleRoutePaths(pathsRequest([at(0), at(1), at(2)]), { fetchPaths: async () => { throw new MatrixError("rate-limit"); } });
    assert.deepEqual(await response.json(), { legs: [leg(1), null], fetched: 0, partial: true });
  });
  await withSupabase(() => Response.json({ code: "PGRST202", message: "not found" }, { status: 404 }), async () => {
    assert.equal((await handleRoutePaths(pathsRequest([at(0), at(1)]))).status, 503);
  });
  await withSupabase(() => Response.json({ message: "RPM_MEMBER_REQUIRED" }, { status: 403 }), async () => {
    assert.equal((await handleRoutePaths(pathsRequest([at(0), at(1)]))).status, 403);
  });
});

const directions = (body: unknown, status = 200) => async () => Response.json(body, { status });
test("Directions: um pedido, cada trecho com a linha dos seus passos", async () => {
  const urls: URL[] = [];
  const step = (...line: number[]) => ({ geometry: encodePolyline(line.map(at)) });
  const paths = await fetchStreetPaths([at(0), at(4), at(6)], { token: "test-token", fetchImpl: async url => {
    urls.push(new URL(String(url)));
    return Response.json({ code: "Ok", routes: [{ legs: [
      { duration: 61.4, distance: 420.6, steps: [step(0, 1, 2), step(2, 4), step(4)] }, { duration: 30, distance: 200, steps: [step(4, 6)] }] }] });
  } });
  assert.equal(urls.length, 1);
  assert.equal(urls[0].pathname, "/directions/v5/mapbox/driving/-46.8,-23;-46.8,-23.004;-46.8,-23.006");
  assert.equal(urls[0].searchParams.get("continue_straight"), "false");
  assert.deepEqual([paths[0].seconds, paths[0].meters], [61, 421]);
  assert.deepEqual(decodePolyline(paths[0].path), [at(0), at(1), at(2), at(4)]);
  assert.equal(paths.length, 2);
});

test("Directions: erros viram um código, sem o corpo nem o endereço (que leva o token)", async () => {
  const code = (options: Parameters<typeof fetchStreetPaths>[1], points = [at(0), at(1)]) =>
    fetchStreetPaths(points, { token: "secret-token", ...options }).then(() => "ok", (error: MatrixError) => {
      assert.equal(JSON.stringify([error.message, error.stack]).includes("secret-token"), false);
      return error.code;
    });
  assert.equal(await code({ fetchImpl: directions({}, 429) }), "rate-limit");
  assert.equal(await code({ fetchImpl: directions({}, 500) }), "unavailable");
  assert.equal(await code({ fetchImpl: directions({ code: "NoSegment" }, 422) }), "no-route");
  assert.equal(await code({ fetchImpl: directions({ code: "Ok", routes: [{ legs: [] }] }) }), "malformed");
  assert.equal(await code({ fetchImpl: directions({ code: "Ok", routes: [{ legs: [{ duration: -1, distance: 1, steps: [] }] }] }) }), "malformed");
  assert.equal(await code({ fetchImpl: async () => { throw new Error("https://api.mapbox.com/?access_token=secret-token"); } }), "unavailable");
  assert.equal(await code({ token: "" }), "unavailable");
  assert.equal(await code({}, [at(0)]), "input");
});
