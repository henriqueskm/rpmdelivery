import { useEffect, useEffectEvent, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import type { MapRoute } from "./map-routes";
import { detourPoints, missesLeg, parseDetour, parseLegs, tripPoints, type StreetLeg, type StreetLegs } from "./street-legs";

type Point = { latitude: number; longitude: number };
/** Building a route: ask only when the store stops clicking. Each request to Mapbox is billed. */
const SETTLE_MS = 1_200;
/** Mapbox or the connection failed: the lines stay straight and it tries again later, a few times. */
const RETRY_MS = 5 * 60_000;
const RETRIES = 3;
/** A courier off the known way: asked at once, then each new time waits a minute more, up to five. */
const DETOUR_MS = 60_000;
const DETOUR_STEPS = 5;

/** [courierOf]: the points start where the courier of this route is, a place not worth keeping. */
async function askLegs(restaurantId: string, points: Point[], courierOf?: string): Promise<[string, StreetLeg][]> {
  try {
    const { data } = await getSupabase().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return [];
    const response = await fetch("/api/routing/paths", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ restaurantId, points, ...(courierOf ? { fromCourier: true } : {}) }),
    });
    if (!response.ok) return [];
    const answer: unknown = await response.json();
    return courierOf ? parseDetour(answer, points, courierOf) : parseLegs(answer, points);
  } catch { return []; }
}

/**
 * The ways along the streets for the routes on screen and for the one being built. Each trip is asked
 * once: the answer stays here and in the store's cache, and only another stop or another order misses
 * something. A courier on a known way never asks again, moving or delivering; one who takes another way,
 * or delivers out of order, has the rest of the route asked from where they are.
 */
export function useStreetLegs({ restaurantId, store, routes, building }: {
  /** Absent: demonstration, or no map on screen. */
  restaurantId?: string; store?: Point;
  routes: MapRoute[]; building: (Point | undefined)[];
}): StreetLegs {
  const [legs, setLegs] = useState<StreetLegs>(() => new Map());
  const asking = useRef(new Set<string>());
  const detours = useRef(new Map<string, { asks: number; next: number }>());
  // As text: a new board with the same trips changes nothing.
  const trips = JSON.stringify(restaurantId ? routes.map(route => tripPoints(store, route.stops.map(stop => stop.at))).filter(points => points.length) : []);
  const draft = JSON.stringify(restaurantId ? tripPoints(store, building) : []);

  const astray = JSON.stringify(restaurantId ? routes.flatMap(route => {
    const points = detourPoints(route, store, legs);
    return points.length ? [{ id: route.id, points }] : [];
  }) : []);

  /** False when the trip still misses some way. */
  const ask = useEffectEvent(async (points: Point[]) => {
    const key = JSON.stringify(points);
    if (!restaurantId || asking.current.has(key) || !missesLeg(points, legs)) return true;
    asking.current.add(key);
    const found = await askLegs(restaurantId, points);
    asking.current.delete(key);
    if (found.length) setLegs(current => new Map([...current, ...found]));
    return found.length === points.length - 1;
  });

  useEffect(() => {
    let stopped = false, tries = 0;
    let retry: number | undefined;
    const run = async () => {
      let complete = true;
      for (const points of JSON.parse(trips) as Point[][]) {
        if (stopped) return;
        complete = await ask(points) && complete;
      }
      if (!complete && !stopped && tries++ < RETRIES) retry = window.setTimeout(() => void run(), RETRY_MS);
    };
    void run();
    return () => { stopped = true; window.clearTimeout(retry); };
  }, [trips]);
  useEffect(() => {
    const points = JSON.parse(draft) as Point[];
    if (!points.length) return;
    const settled = window.setTimeout(() => void ask(points), SETTLE_MS);
    return () => window.clearTimeout(settled);
  }, [draft]);
  useEffect(() => {
    // Each new position starts over here: what goes out is always the latest one.
    const timers = (JSON.parse(astray) as { id: string; points: Point[] }[]).map(({ id, points }) =>
      window.setTimeout(async () => {
        if (!restaurantId) return;
        const asks = (detours.current.get(id)?.asks ?? 0) + 1;
        detours.current.set(id, { asks, next: Date.now() + Math.min(asks, DETOUR_STEPS) * DETOUR_MS });
        const found = await askLegs(restaurantId, points, id);
        if (found.length) setLegs(current => new Map([...current, ...found]));
      }, Math.max(0, (detours.current.get(id)?.next ?? 0) - Date.now())));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [astray, restaurantId]);
  return legs;
}
