import type { DemoOrder, DemoState, RouteStatus } from "../model.ts";
import { deliveryFinal } from "../issue-types.ts";

type Point = { latitude: number; longitude: number };
export type MapStopState = "done" | "failed" | "todo";
export type MapRouteStop = { id: string; reference: string; customer: string; number: number; state: MapStopState; at?: Point };
export type MapRoute = {
  id: string; reference: string; courier: string; status: Exclude<RouteStatus, "COMPLETED">; color: string;
  /** The courier's last GPS point (recent only). */
  position?: Point;
  failed: boolean;
  stops: MapRouteStop[];
};
export type MapLine = { points: Point[]; color: string; dim: boolean };

/** Routes stay in blues: green, amber and red are deadlines, the panel's orange is the route being built. */
const ROUTE_COLORS = ["#234f8c", "#1b87c9", "#0b7285", "#5b7fa8", "#123a5e"];
/** Built, still at the store. */
const PREPARING_COLOR = "#56635c";
export const BUILDER_COLOR = "#bd401b";

const point = (order: DemoOrder): Point | undefined => order.location;

/** Every route not finished yet, as the map draws it. */
export function mapRoutes(state: DemoState): MapRoute[] {
  return state.routes.flatMap(route => {
    if (route.status === "COMPLETED") return [];
    const stops = route.orderIds.flatMap((id, index): MapRouteStop[] => {
      const order = state.orders.find(o => o.id === id);
      if (!order) return [];
      const settled = !!state.routeOutcomes?.[`${route.id}:${id}`] || deliveryFinal(order.delivery);
      return [{ id, reference: order.reference, customer: order.customer, number: index + 1, at: point(order),
        state: settled ? "done" : order.delivery === "ATTEMPT_FAILED" ? "failed" : "todo" }];
    });
    const number = Number(route.reference.replace(/\D/g, "")) || 0;
    return [{
      id: route.id, reference: route.reference, status: route.status, stops,
      courier: state.couriers.find(c => c.id === route.courierId)?.name.split(" ")[0] ?? "Motoboy",
      color: route.status === "PREPARING" ? PREPARING_COLOR : ROUTE_COLORS[number % ROUTE_COLORS.length],
      position: route.status === "PREPARING" ? undefined : state.routePositions?.[route.id],
      failed: stops.some(stop => stop.state === "failed"),
    }];
  });
}

/**
 * The order of the stops as straight dashed lines: the sequence, not the streets. The real path would
 * ask Mapbox for directions on every change, and those are billed.
 */
export function routeLine(route: MapRoute, store: Point | undefined): Point[] {
  const from = route.position ?? (route.stops.some(stop => stop.state === "done")
    ? route.stops.findLast(stop => stop.state === "done")?.at : store);
  const ahead = route.status === "RETURNING" ? [store] : route.stops.filter(stop => stop.state !== "done").map(stop => stop.at);
  return [from, ...ahead].filter(at => at !== undefined);
}

/** What the map must fit on screen for the current view. */
export function framePoints({ store, orders, selected, routes, filters, routeId }: {
  store?: Point; orders: DemoOrder[]; selected: string[]; routes: MapRoute[];
  filters: { waiting: boolean; builder: boolean; routes: boolean }; routeId: string | null;
}): Point[] {
  const ofRoute = (route: MapRoute) => [...route.stops.map(stop => stop.at), route.position];
  const focused = routes.find(route => route.id === routeId);
  const points = focused ? ofRoute(focused) : [
    ...orders.filter(order => filters.waiting || (filters.builder && selected.includes(order.id))).map(point),
    ...(filters.routes ? routes.flatMap(ofRoute) : []),
  ];
  return [store, ...points].filter(at => at !== undefined);
}
