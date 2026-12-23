import "server-only";
import { fetchStreetPaths, MAX_DIRECTIONS_POINTS, type StreetPath } from "../../services/routing/mapbox-directions.ts";
import { readStorePoints, reply, rpcFailure, type RoutePoint } from "./store-points.ts";

/**
 * POST /api/routing/paths — the way along the streets of one route, for the panel's maps.
 * Body: { restaurantId, points: [{latitude, longitude}] }: the store, each stop in order, the store again.
 * With { fromCourier: true } the first point is where the courier is, off the planned way: that first
 * stretch is answered and never saved, so the cache keeps no trail of anybody.
 * Reads what the store already has (read_route_paths, members only) and asks Mapbox, in one request, only
 * for the stretch still missing; saves it (save_route_paths) so the same pair is never paid twice.
 * Answers { legs: [{ seconds, meters, path } | null] }, one per point and the next; null where no way is
 * known, and the panel draws those straight. Never returns the token, provider bodies or URLs.
 */
const MAX_POINTS = 40;
const UNAVAILABLE = "Caminho pelas ruas indisponível no momento.";

const samePlace = (a: RoutePoint, b: RoutePoint) =>
  a.latitude.toFixed(5) === b.latitude.toFixed(5) && a.longitude.toFixed(5) === b.longitude.toFixed(5);

/**
 * The stretches to ask for, as [first, last] point indexes: from the first missing leg to the last one, cut
 * at 25 points. One request with a known leg in the middle costs less than two without it.
 */
export function missingStretches(known: boolean[]): [number, number][] {
  const first = known.indexOf(false), last = known.lastIndexOf(false);
  if (first < 0) return [];
  const stretches: [number, number][] = [];
  for (let from = first; from <= last; from += MAX_DIRECTIONS_POINTS - 1) {
    const to = Math.min(from + MAX_DIRECTIONS_POINTS - 1, last + 1);
    if (known.slice(from, to).includes(false)) stretches.push([from, to]);
  }
  return stretches;
}

export async function handleRoutePaths(request: Request, { fetchPaths = fetchStreetPaths } = {}) {
  const input = await readStorePoints(request, MAX_POINTS, UNAVAILABLE);
  if (input instanceof Response) return input;
  const { restaurantId, points, fromCourier, client } = input;
  const cached = await client.rpc("read_route_paths", { p_restaurant_id: restaurantId, p_points: points });
  if (cached.error) return rpcFailure(cached, UNAVAILABLE);

  // Two orders at the same address: nothing to ride.
  const legs: (StreetPath | null)[] = points.slice(1).map((to, i) => samePlace(points[i], to) ? { seconds: 0, meters: 0, path: "" } : null);
  for (const item of Array.isArray(cached.data) ? cached.data as Record<string, unknown>[] : []) {
    const { leg, seconds, meters, path } = item;
    if (typeof leg === "number" && leg in legs && typeof seconds === "number" && typeof meters === "number" && typeof path === "string")
      legs[leg] = { seconds, meters, path };
  }

  const fresh: Record<string, number | string>[] = [];
  let partial = false;
  for (const [from, to] of missingStretches(legs.map(leg => !!leg))) {
    try {
      (await fetchPaths(points.slice(from, to + 1))).forEach((leg, i) => {
        const at = from + i;
        if (legs[at]) return;
        legs[at] = leg;
        if (fromCourier && at === 0) return;
        fresh.push({ fromLatitude: points[at].latitude, fromLongitude: points[at].longitude,
          toLatitude: points[at + 1].latitude, toLongitude: points[at + 1].longitude, ...leg });
      });
    } catch {
      // Rate limit, timeout, outage or a pin out of reach: answer what is known.
      partial = true;
      break;
    }
  }
  // Saving is best effort: a failure only means asking Mapbox again next time.
  if (fresh.length) await client.rpc("save_route_paths", { p_restaurant_id: restaurantId, p_paths: fresh });
  return reply({ legs, fetched: fresh.length, partial });
}
