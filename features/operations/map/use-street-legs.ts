import { useEffect, useEffectEvent, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { missesLeg, parseLegs, tripPoints, type StreetLeg, type StreetLegs } from "./street-legs";

type Point = { latitude: number; longitude: number };
/** Building a route: ask only when the store stops clicking. Each request to Mapbox is billed. */
const SETTLE_MS = 1_200;
/** Mapbox or the connection failed: the lines stay straight and it tries again later, a few times. */
const RETRY_MS = 5 * 60_000;
const RETRIES = 3;

async function askLegs(restaurantId: string, points: Point[]): Promise<[string, StreetLeg][]> {
  try {
    const { data } = await getSupabase().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return [];
    const response = await fetch("/api/routing/paths", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ restaurantId, points }),
    });
    return response.ok ? parseLegs(await response.json(), points) : [];
  } catch { return []; }
}

/**
 * The ways along the streets for the routes on screen and for the one being built. Each trip is asked
 * once: the answer stays here and in the store's cache, and only another stop or another order misses
 * something. The courier moving, a delivery made or the board refreshing never asks again.
 */
export function useStreetLegs({ restaurantId, store, routes, building }: {
  /** Absent: demonstration, or no map on screen. */
  restaurantId?: string; store?: Point;
  /** The stops of each route, in order. */
  routes: (Point | undefined)[][]; building: (Point | undefined)[];
}): StreetLegs {
  const [legs, setLegs] = useState<StreetLegs>(() => new Map());
  const asking = useRef(new Set<string>());
  // As text: a new board with the same trips changes nothing.
  const trips = JSON.stringify(restaurantId ? routes.map(stops => tripPoints(store, stops)).filter(points => points.length) : []);
  const draft = JSON.stringify(restaurantId ? tripPoints(store, building) : []);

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
  return legs;
}
