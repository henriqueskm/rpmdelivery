import "server-only";
import { isCoordinate } from "../../features/route-optimization/types.ts";
import { decodePolyline, encodePolyline } from "../../features/route-planning/polyline.ts";
import { MatrixError, readMapboxJson } from "./mapbox-matrix.ts";

export type StreetPath = { seconds: number; meters: number; path: string };
/** Mapbox takes at most 25 coordinates in one request (driving profile). */
export const MAX_DIRECTIONS_POINTS = 25;
/** Turn-by-turn steps of a long route take some hundreds of KB. */
const MAX_BYTES = 4_000_000;

/**
 * One Directions request (billed per request, whatever the number of points): the way along the streets
 * between each point and the next, as an encoded polyline, with its seconds and meters. Each leg stands on
 * its own (`continue_straight=false`: after a delivery the courier may turn back), so it can be kept and
 * reused in another order. Same rules as the Matrix: no retries, and never the provider's body or the URL
 * (it carries the token) in an error.
 */
export async function fetchStreetPaths(points: { latitude: number; longitude: number }[],
  { fetchImpl = fetch, token = process.env.MAPBOX_ACCESS_TOKEN, timeoutMs = 8000 }: {
    fetchImpl?: typeof fetch; token?: string; timeoutMs?: number;
  } = {}): Promise<StreetPath[]> {
  if (points.length < 2 || points.length > MAX_DIRECTIONS_POINTS || !points.every(isCoordinate)) throw new MatrixError("input");
  if (!token) throw new MatrixError("unavailable");
  const url = new URL(`https://api.mapbox.com/directions/v5/mapbox/driving/${points.map(p => `${p.longitude},${p.latitude}`).join(";")}`);
  // The geometry of each leg only comes in its steps.
  url.search = new URLSearchParams({ access_token: token, alternatives: "false", continue_straight: "false",
    geometries: "polyline", overview: "false", steps: "true" }).toString();
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetchImpl(url, { cache: "no-store", signal: timeout });
    if (response.status === 429) throw new MatrixError("rate-limit");
    // NoRoute and NoSegment (a pin far from any street) come with 422 or 200, by account and time.
    const body = response.ok || response.status === 422 ? await readMapboxJson(response, timeout, MAX_BYTES) as Record<string, unknown> | null : null;
    if (body?.code === "NoRoute" || body?.code === "NoSegment") throw new MatrixError("no-route");
    if (!response.ok) throw new MatrixError("unavailable");
    const legs = body?.code === "Ok" && Array.isArray(body.routes) ? body.routes[0]?.legs : null;
    if (!Array.isArray(legs) || legs.length !== points.length - 1) throw new MatrixError("malformed");
    return legs.map(readLeg);
  } catch (error) {
    if (timeout.aborted) throw new MatrixError("timeout");
    if (error instanceof MatrixError) throw error;
    throw new MatrixError(error instanceof SyntaxError ? "malformed" : "unavailable");
  }
}

function readLeg(value: unknown): StreetPath {
  const { duration, distance, steps } = (value ?? {}) as Record<string, unknown>;
  const amount = (n: unknown, max: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max;
  if (!amount(duration, 86400) || !amount(distance, 1_000_000) || !Array.isArray(steps)) throw new MatrixError("malformed");
  // Each step ends where the next begins: the repeated point goes once.
  const line = steps.flatMap(step => typeof step?.geometry === "string" ? decodePolyline(step.geometry) : [])
    .filter((at, i, all) => !i || at.latitude !== all[i - 1].latitude || at.longitude !== all[i - 1].longitude);
  if (!line.length || !line.every(isCoordinate)) throw new MatrixError("malformed");
  return { seconds: Math.round(duration), meters: Math.round(distance), path: encodePolyline(line) };
}
