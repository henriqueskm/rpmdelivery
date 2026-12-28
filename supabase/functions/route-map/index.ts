// O mapa parado da rota, para o app do motoboy.
// POST { routeId, deliveryId?, width, height, dark } with the courier's JWT (width and height in dp). With a
// deliveryId, the image is the close-up of that stop. Reads the route as
// the courier (get_courier_route, with their own token), so nobody draws a route that is not theirs nor
// uses this as an open map service. Answers:
//   200 the image (webp, twice the size asked) and x-map-frame: longitude,latitude,zoom
//   400 RPM_MAP_FIELDS; 401 RPM_AUTH_REQUIRED; 404 RPM_ROUTE_NOT_FOUND; 422 RPM_MAP_NO_POINTS
//   502 MAP_UNAVAILABLE; 503 MAP_NOT_CONFIGURED
// POST { routeId, live: true }, since app 1.0.22: the large map is drawn by the phone itself. Only a courier with that
// route gets 200 { token, dark, light } (MAPBOX_APP_TOKEN and the two styles), so no token goes inside the public APK.
// For an image, Mapbox receives only the center, the zoom and the size: no address, name or pin. Nothing is stored here.
import { frameFor, imageUrl, liveMap, readLive, readRequest, routePoints } from "../_shared/route-map.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const refuse = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

runtime.serve(async (request) => {
  if (request.method !== "POST") return refuse(405, "METHOD_NOT_ALLOWED");

  const baseUrl = runtime.env.get("SUPABASE_URL");
  const anonKey = runtime.env.get("SUPABASE_ANON_KEY");
  const mapToken = runtime.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  // The phone's own token: public (pk.) and apart from the server's, so either can be replaced alone.
  const appToken = runtime.env.get("MAPBOX_APP_TOKEN")?.trim();
  if (!baseUrl || !anonKey || !mapToken) return refuse(503, "MAP_NOT_CONFIGURED");

  const authorization = request.headers.get("authorization");
  if (!authorization) return refuse(401, "RPM_AUTH_REQUIRED");
  const body = await request.json().catch(() => null);
  const live = readLive(body), wanted = live ? null : readRequest(body);
  const routeId = live ?? wanted?.routeId;
  if (!routeId) return refuse(400, "RPM_MAP_FIELDS");
  if (live && !appToken?.startsWith("pk.")) return refuse(503, "MAP_NOT_CONFIGURED");

  const read = await fetch(`${baseUrl}/rest/v1/rpc/get_courier_route`, {
    method: "POST", headers: { apikey: anonKey, authorization, "content-type": "application/json" }, body: "{}",
  });
  if (!read.ok) {
    await read.body?.cancel();
    return read.status === 401 ? refuse(401, "RPM_AUTH_REQUIRED") : refuse(404, "RPM_ROUTE_NOT_FOUND");
  }
  const points = routePoints(await read.json().catch(() => null), routeId);
  if (!points) return refuse(404, "RPM_ROUTE_NOT_FOUND");
  if (!wanted) return Response.json(liveMap(appToken!), { headers: { "cache-control": "private, no-store" } });
  const frame = frameFor(points, wanted);
  if (!frame) return refuse(422, "RPM_MAP_NO_POINTS");

  try {
    const image = await fetch(imageUrl(frame, wanted, mapToken), { signal: AbortSignal.timeout(12_000) });
    if (!image.ok || !image.headers.get("content-type")?.startsWith("image/")) {
      await image.body?.cancel();
      console.warn(`route-map: Mapbox → ${image.status}`);
      return refuse(502, "MAP_UNAVAILABLE");
    }
    return new Response(await image.arrayBuffer(), { headers: {
      "content-type": image.headers.get("content-type")!,
      "cache-control": "private, no-store",
      "x-map-frame": `${frame.longitude},${frame.latitude},${frame.zoom}`,
    } });
  } catch {
    // Never the error itself: it could carry the address with the token.
    console.warn("route-map: Mapbox → unreachable");
    return refuse(502, "MAP_UNAVAILABLE");
  }
});
