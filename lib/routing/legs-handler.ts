import "server-only";
import { fetchMatrixBlock, MatrixError } from "../../services/routing/mapbox-matrix.ts";
import { blockRequest, missingBlocks } from "./leg-blocks.ts";
import { readStorePoints, reply, rpcFailure } from "./store-points.ts";

/**
 * POST /api/routing/legs — street times among the store and its waiting orders, for "Sugerir rotas".
 * Body: { restaurantId, points: [{latitude, longitude}] } (2–60 points, the store first).
 * Reads what the store already has (read_route_legs, members only), asks Mapbox only for the legs
 * still missing (leg-blocks.ts), saves them (save_route_legs) and answers the full table, with null
 * where no time is known: the panel estimates those. Never returns the token, provider bodies or URLs.
 */
const MAX_POINTS = 60;
/** Mapbox requests in flight at once for one call (the token allows 60 a minute). */
const PARALLEL = 3;
const UNAVAILABLE = "Tempos pelas ruas indisponíveis no momento.";

export async function handleRouteLegs(request: Request, { fetchBlock = fetchMatrixBlock } = {}) {
  const input = await readStorePoints(request, MAX_POINTS, UNAVAILABLE);
  if (input instanceof Response) return input;
  const { restaurantId, points, client } = input;

  const n = points.length;
  const durations: (number | null)[][] = points.map((_, i) => points.map((__, j) => (i === j ? 0 : null)));
  const distances: (number | null)[][] = points.map((_, i) => points.map((__, j) => (i === j ? 0 : null)));
  const cached = await client.rpc("read_route_legs", { p_restaurant_id: restaurantId, p_points: points });
  if (cached.error) return rpcFailure(cached, UNAVAILABLE);
  for (const leg of Array.isArray(cached.data) ? cached.data as Record<string, unknown>[] : []) {
    const from = leg.from, to = leg.to;
    if (typeof from === "number" && typeof to === "number" && from >= 0 && from < n && to >= 0 && to < n
      && typeof leg.seconds === "number" && typeof leg.meters === "number") {
      durations[from][to] = leg.seconds; distances[from][to] = leg.meters;
    }
  }

  const fresh: Record<string, number>[] = [];
  let partial = false, stop = false, next = 0;
  const blocks = missingBlocks(n, (i, j) => durations[i][j] !== null);
  // A few requests at a time: the time of one or two, not of all of them in a row.
  const worker = async () => {
    while (!stop && next < blocks.length) {
      const block = blocks[next++];
      const request = blockRequest(block);
      try {
        const answer = await fetchBlock(request.points.map(i => points[i]), request.sources, request.destinations);
        block.sources.forEach((from, s) => block.destinations.forEach((to, d) => {
          const seconds = answer.durations[s][d], meters = answer.distances[s][d];
          if (from === to || seconds === null || meters === null || durations[from][to] !== null) return;
          durations[from][to] = Math.round(seconds); distances[from][to] = Math.round(meters);
          fresh.push({ fromLatitude: points[from].latitude, fromLongitude: points[from].longitude,
            toLatitude: points[to].latitude, toLongitude: points[to].longitude,
            seconds: Math.round(seconds), meters: Math.round(meters) });
        }));
      } catch (error) {
        // Rate limit, timeout or outage: answer what is known; the panel estimates the rest.
        partial = true;
        if (error instanceof MatrixError && ["rate-limit", "unavailable", "timeout"].includes(error.code)) stop = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, blocks.length) }, worker));
  if (durations.some((row, i) => row.some((seconds, j) => i !== j && seconds === null))) partial = true;
  // Saving is best effort: a failure only means asking Mapbox again next time.
  if (fresh.length) await client.rpc("save_route_legs", { p_restaurant_id: restaurantId, p_legs: fresh });
  return reply({ durations, distances, fetched: fresh.length, partial });
}
