// The way along the streets between two consecutive points of a route: what is known, the line it draws
// and what it says about the time and distance. Pure, no fetch and no Mapbox.
import { distanceMeters } from "../../../lib/tracking/motion.ts";
import { decodePolyline } from "../../route-planning/polyline.ts";
import { DEFAULT_SUGGESTION_PARAMETERS } from "../../route-planning/grouping.ts";
import { estimateText } from "../live/route-suggestions-text.ts";
import type { MapRoute } from "./map-routes.ts";

type Point = { latitude: number; longitude: number };
export type StreetLeg = { seconds: number; meters: number; line: Point[] };
export type StreetLegs = ReadonlyMap<string, StreetLeg>;
/** A piece of line: along the streets, or straight while the way is not known. */
export type Segment = { points: Point[]; street: boolean };

const DOOR_SECONDS = DEFAULT_SUGGESTION_PARAMETERS.serviceSeconds;
/** Farther than this from the planned way, the courier took another one. */
const ON_THE_WAY_METERS = 200;
const at = (p: Point) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`;
/** By the points, rounded like the store's cache: changing the order only misses the new pairs. */
export const legKey = (from: Point, to: Point) => `${at(from)}>${at(to)}`;

/** The route as it is asked for: store, each stop with an address in order, store again. */
export function tripPoints(store: Point | undefined, stops: (Point | undefined)[]): Point[] {
  const known = stops.filter(stop => stop !== undefined);
  return store && known.length ? [store, ...known, store].map(({ latitude, longitude }) => ({ latitude, longitude })) : [];
}
export const missesLeg = (points: Point[], legs: StreetLegs) =>
  points.slice(1).some((to, i) => !legs.has(legKey(points[i], to)));

/** The server's answer for [points] (/api/routing/paths); only what is valid. */
export function parseLegs(value: unknown, points: Point[]): [string, StreetLeg][] {
  const legs = (value as { legs?: unknown } | null)?.legs;
  if (!Array.isArray(legs) || legs.length !== points.length - 1) return [];
  return legs.flatMap((leg, i): [string, StreetLeg][] => {
    if (typeof leg?.seconds !== "number" || typeof leg.meters !== "number" || typeof leg.path !== "string") return [];
    // The streets start at the curb: the line still touches both pins.
    return [[legKey(points[i], points[i + 1]), { seconds: leg.seconds, meters: leg.meters,
      line: [points[i], ...decodePolyline(leg.path), points[i + 1]] }]];
  });
}

/** Two pieces of the same kind, one after the other, are one line. */
const join = (segments: Segment[], next: Segment) => {
  const last = segments.at(-1);
  if (last && last.street === next.street && at(last.points.at(-1)!) === at(next.points[0])) last.points = [...last.points, ...next.points.slice(1)];
  else segments.push(next);
};

/** The line of the route being built: store → stops, in the order chosen. */
export function tripSegments(points: Point[], legs: StreetLegs): Segment[] {
  const segments: Segment[] = [];
  points.slice(1).forEach((to, i) => {
    const leg = legs.get(legKey(points[i], to));
    join(segments, leg ? { points: leg.line, street: true } : { points: [points[i], to], street: false });
  });
  return segments;
}

/** Cuts [line] where the courier is; null when they are somewhere else. */
function cutAt(line: Point[], courier: Point): { line: Point[]; left: number } | null {
  let best = { away: Infinity, index: 0, point: line[0] };
  const cos = Math.cos(courier.latitude * Math.PI / 180);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const x = (b.longitude - a.longitude) * cos, y = b.latitude - a.latitude;
    const length = x * x + y * y;
    const t = length ? Math.min(1, Math.max(0,
      ((courier.longitude - a.longitude) * cos * x + (courier.latitude - a.latitude) * y) / length)) : 0;
    const point = { latitude: a.latitude + y * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
    const away = distanceMeters(courier, point);
    if (away < best.away) best = { away, index: i, point };
  }
  if (best.away > ON_THE_WAY_METERS) return null;
  const rest = [best.point, ...line.slice(best.index)];
  const total = lineMeters(line);
  return { line: [courier, ...rest], left: total ? lineMeters(rest) / total : 0 };
}
const lineMeters = (line: Point[]) => line.slice(1).reduce((sum, point, i) => sum + distanceMeters(line[i], point), 0);

/**
 * What is ahead of a route: from the courier (or the last delivery, or the store) through the stops still
 * to do, or back to the store. [left] is the ride until the last of them; null when some part, or where the courier is, is unknown.
 * It only uses the ways of the planned order, so following a route never asks for anything new.
 */
export function routeAhead(route: MapRoute, store: Point | undefined, legs: StreetLegs): {
  segments: Segment[]; left: { seconds: number; meters: number } | null;
} {
  const placed = route.stops.flatMap(stop => stop.at ? [{ at: stop.at, done: stop.state === "done" }] : []);
  const planned = store ? [store, ...placed.map(stop => stop.at), store] : [];
  const targets = route.status === "RETURNING" ? (store ? [placed.length] : [])
    : placed.flatMap((stop, i) => stop.done ? [] : [i]);
  const segments: Segment[] = [];
  let from = route.position ?? placed.findLast(stop => stop.done)?.at ?? store;
  let left: { seconds: number; meters: number } | null = { seconds: 0, meters: 0 };
  targets.forEach((index, n) => {
    const to = index < placed.length ? placed[index].at : store!;
    // The planned way starts at the stop before: after a delivery out of order it no longer leads here.
    const follows = n === 0 || targets[n - 1] === index - 1;
    const leg = store && follows ? legs.get(legKey(planned[index], planned[index + 1])) : undefined;
    const riding = n === 0 ? route.position : undefined;
    const cut = leg && riding && cutAt(leg.line, riding);
    // On another way than the planned one: nobody knows which, so that part is straight.
    if (leg && (cut || !riding)) {
      join(segments, { points: cut ? cut.line : leg.line, street: true });
      const share = cut ? cut.left : 1;
      // Without GPS nobody knows how much of the first part is done.
      left = left && (cut || n > 0) ? { seconds: left.seconds + leg.seconds * share, meters: left.meters + leg.meters * share } : null;
    } else {
      left = null;
      if (from) join(segments, { points: [from, to], street: false });
    }
    from = to;
  });
  return { segments, left: targets.length ? left : null };
}

/** The whole trip, back at the store, with the time at each door: the same count as "Sugerir rotas". */
export function tripText(store: Point | undefined, stops: (Point | undefined)[], legs: StreetLegs): string | null {
  const points = tripPoints(store, stops);
  // A stop without an address on the map: the numbers would leave it out.
  if (!points.length || stops.includes(undefined)) return null;
  let seconds = stops.length * DOOR_SECONDS, meters = 0;
  for (let i = 1; i < points.length; i++) {
    const leg = legs.get(legKey(points[i - 1], points[i]));
    if (!leg) return null;
    seconds += leg.seconds; meters += leg.meters;
  }
  return estimateText(seconds, meters);
}

/** How long until the courier is back at the store: what is left of the ride, each door still to knock and the way back. */
export function returnSeconds(route: MapRoute, store: Point | undefined, legs: StreetLegs): number | null {
  // Stopped on an issue, or going to an address nobody has on the map: nothing sure to say.
  if (route.status === "PREPARING" || route.failed || !store) return null;
  const pending = route.stops.filter(stop => stop.state !== "done");
  if (route.status === "ON_ROUTE" && pending.some(stop => !stop.at)) return null;
  // Everything delivered and the route still open: from here on it is the way back.
  const returning = route.status === "RETURNING" || !pending.length;
  const { left } = routeAhead(returning ? { ...route, status: "RETURNING" } : route, store, legs);
  if (!left || returning) return left?.seconds ?? null;
  const back = legs.get(legKey(pending.at(-1)!.at!, store));
  return back ? left.seconds + pending.length * DOOR_SECONDS + back.seconds : null;
}

/** What the route's card says besides how many deliveries it has; null when there is nothing sure to say. */
export function routeText(route: MapRoute, store: Point | undefined, legs: StreetLegs): string | null {
  if (route.status === "PREPARING") return tripText(store, route.stops.map(stop => stop.at), legs);
  // Stopped on an issue: the time depends on what the store decides.
  if (route.failed || (route.status !== "RETURNING" && route.stops.some(stop => stop.state !== "done" && !stop.at))) return null;
  const { left } = routeAhead(route, store, legs);
  if (!left) return null;
  if (route.status === "RETURNING") return estimateText(left.seconds, left.meters);
  const doors = route.stops.filter(stop => stop.state !== "done").length - 1;
  const [time, distance] = estimateText(left.seconds + doors * DOOR_SECONDS, left.meters).split(" · ");
  // The distance does not break in two lines.
  return `última entrega em ${time} (${distance.replace(" ", "\u00a0")})`;
}
