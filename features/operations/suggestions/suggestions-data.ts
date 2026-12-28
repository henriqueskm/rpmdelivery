// What the suggestions are computed from: the board at one moment, the store's limits, the times along the
// streets (cached per store) and where each bairro is. Used by "Sugerir rotas" and by the automatic dispatch.
import { getSupabase } from "@/lib/supabase/client";
import {
  DEFAULT_SUGGESTION_PARAMETERS, extendRoute, neighborhoodCenters, rebuildRoute, suggestRoutes, type NeighborhoodCenters, type RouteExtension,
  type SuggestionOrder, type SuggestionParameters, type SuggestionResult,
} from "../../route-planning/grouping";
import { parseStreetTable, streetLegs } from "../../route-planning/street-legs";
import { availableCouriers, type DemoRoute, type DemoState } from "../model";
import type { Rebuild } from "./suggested-routes";

/** Street times for at most this many points (the store and the most urgent orders). */
const STREET_POINTS = 60;

export type SuggestionLimits = SuggestionParameters & { canEdit: boolean };
export type Suggested = {
  result: SuggestionResult;
  limits: SuggestionLimits;
  /** Where the times come from: the streets, some of them, or the distance alone. */
  streets: "all" | "partial" | "none";
  /** The same store, limits and times for a route the store changes, at the moment it changes. */
  rebuildFor: (state: DemoState, now: number) => Rebuild;
};

/** The suggestions for the board as it is now; null without the store's pin. */
export async function loadSuggestions(restaurantId: string, state: DemoState, now: number): Promise<Suggested | null> {
  const input = snapshot(state, now);
  if (!input) return null;
  const [limits, table, centers] = await Promise.all([
    loadSettings(restaurantId), loadStreets(restaurantId, input.points), loadCenters(restaurantId)]);
  const streets = table ? streetLegs(input.points, table) : undefined;
  return {
    result: suggestRoutes(input.store, input.orders, input.now, limits, streets, centers, input.freeCouriers),
    limits, streets: !table ? "none" : table.partial ? "partial" : "all",
    rebuildFor: (current, at) => ids => rebuildRoute(input.store,
      ids.flatMap(id => current.orders.find(order => order.id === id) ?? []).map(suggestionOrder), at, limits, streets, centers),
  };
}

/** Despacho automático: only the routes. */
export const suggestNow = async (restaurantId: string, state: DemoState, now: number): Promise<SuggestionResult | null> =>
  (await loadSuggestions(restaurantId, state, now))?.result ?? null;

/**
 * Despacho automático: which waiting orders ride along with [route] (still at the store) by the same
 * rules as the suggestions, and the route's new sequence; null when none fits or the store has no pin.
 */
export async function extendNow(restaurantId: string, state: DemoState, now: number, route: DemoRoute): Promise<RouteExtension | null> {
  if (!state.restaurantLocation) return null;
  const store = { latitude: state.restaurantLocation.latitude, longitude: state.restaurantLocation.longitude };
  const byId = new Map(state.orders.map(order => [order.id, order]));
  const members = route.orderIds.map(id => byId.get(id)).filter(order => order !== undefined).map(suggestionOrder);
  const waiting = state.orders.filter(order => order.delivery === "WAITING" && order.location).map(suggestionOrder)
    .sort((a, b) => a.deadlineAt - b.deadlineAt || a.createdAt - b.createdAt);
  if (!waiting.length || members.length !== route.orderIds.length) return null;
  const located = [...members, ...waiting].filter(order => order.location).slice(0, STREET_POINTS - 1);
  const points = [store, ...located.map(order => order.location!)];
  const [settings, table, centers] = await Promise.all([
    loadSettings(restaurantId), loadStreets(restaurantId, points), loadCenters(restaurantId)]);
  const streets = table ? streetLegs(points, table) : undefined;
  return extendRoute(store, members, waiting, now, settings, streets, centers);
}

const suggestionOrder = (order: DemoState["orders"][number]): SuggestionOrder => ({
  id: order.id, reference: order.reference, address: order.address, neighborhood: order.neighborhood,
  deadlineAt: order.orderedAt + order.promisedMinutes * 60_000, createdAt: order.createdAt,
  ...(order.location ? { location: { latitude: order.location.latitude, longitude: order.location.longitude } } : {}),
});

/** The store and its waiting orders at the opening moment; null without the store's pin. */
function snapshot(state: DemoState, now: number) {
  if (!state.restaurantLocation) return null;
  const store = { latitude: state.restaurantLocation.latitude, longitude: state.restaurantLocation.longitude };
  const orders = state.orders.filter(order => order.delivery === "WAITING").map(suggestionOrder);
  // Street times for the store and the most urgent pinned orders; the rest are estimated.
  const pinned = orders.filter(order => order.location).sort((a, b) => a.deadlineAt - b.deadlineAt || a.createdAt - b.createdAt);
  const points = [store, ...pinned.slice(0, STREET_POINTS - 1).map(order => order.location!)];
  // Couriers waiting in line now: with more of them than routes, the longest routes are split.
  return { store, orders, points, now, freeCouriers: availableCouriers(state).length };
}

/** The store's limits; the defaults when they cannot be read. */
async function loadSettings(restaurantId: string): Promise<SuggestionLimits> {
  const fallback = { ...DEFAULT_SUGGESTION_PARAMETERS, canEdit: false };
  try {
    const { data, error } = await getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId });
    const value = data as Record<string, unknown> | null;
    if (error || !value || !Number.isInteger(value.maxStops) || !Number.isInteger(value.maxDetourMinutes)
      || !Number.isInteger(value.neighborMeters)) return fallback;
    return { ...DEFAULT_SUGGESTION_PARAMETERS, maxStops: value.maxStops as number,
      maxDetourSeconds: (value.maxDetourMinutes as number) * 60, neighborMeters: value.neighborMeters as number,
      canEdit: value.canEdit === true };
  } catch { return fallback; }
}

/** Where each bairro is, from the store's past orders; without it, neighbors go by the two orders' distance. */
async function loadCenters(restaurantId: string): Promise<NeighborhoodCenters | undefined> {
  try {
    const { data, error } = await getSupabase().rpc("get_neighborhood_centers", { p_restaurant_id: restaurantId });
    if (error || !Array.isArray(data)) return undefined;
    const valid = (data as Record<string, unknown>[]).filter(c => typeof c.neighborhood === "string"
      && typeof c.latitude === "number" && typeof c.longitude === "number" && Number.isInteger(c.orders)) as
      { neighborhood: string; latitude: number; longitude: number; orders: number }[];
    return neighborhoodCenters(valid);
  } catch { return undefined; }
}

/** Street times among [points] from the panel's server (cached per store); null when unavailable. */
async function loadStreets(restaurantId: string, points: { latitude: number; longitude: number }[]) {
  if (points.length < 2) return null;
  try {
    const { data } = await getSupabase().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    const response = await fetch("/api/routing/legs", {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ restaurantId, points }),
    });
    return response.ok ? parseStreetTable(await response.json(), points.length) : null;
  } catch { return null; }
}
