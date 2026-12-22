// How the list of orders waiting is arranged: by deadline or by bairro, always with the most urgent
// first, and in what order a whole group enters the route. Pure: no React, no clock of its own.
import { distanceMeters } from "../../lib/tracking/motion.ts";
import { normalizePlace } from "../route-planning/grouping.ts";
import { deadlineAt, deadlineInfo, NEAR_DEADLINE_MINUTES } from "./deadlines.ts";
import type { DemoOrder } from "./model";

type Point = { latitude: number; longitude: number };
export type OrderArrangement = "deadline" | "neighborhood";
export type OrderGroup = {
  id: string; name: string; tone?: "late" | "near"; orders: DemoOrder[];
  /** Every order of the group is in the bairro of its name: the row shows the street instead. */
  sameNeighborhood?: boolean;
};
/** The server takes at most this many deliveries in one route. */
export const ROUTE_LIMIT = 30;

const byDeadline = (a: DemoOrder, b: DemoOrder) => deadlineAt(a) - deadlineAt(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export function groupOrders(orders: DemoOrder[], { arrangement, now, filteredAs }: {
  arrangement: OrderArrangement; now: number;
  /** A search or filter is on: by deadline, what was found is one group with this name. */
  filteredAs?: string;
}): OrderGroup[] {
  const sorted = [...orders].sort(byDeadline);
  if (arrangement === "neighborhood") return byNeighborhood(sorted);
  if (filteredAs) return sorted.length ? [{ id: "found", name: filteredAs, orders: sorted }] : [];
  const statusOf = new Map(sorted.map(order => [order.id, deadlineInfo(order, now).status]));
  const band = (status: string) => sorted.filter(order => statusOf.get(order.id) === status);
  const bands: OrderGroup[] = [
    { id: "late", name: "Atrasados", tone: "late", orders: band("overdue") },
    { id: "near", name: `Vencem em até ${NEAR_DEADLINE_MINUTES} min`, tone: "near", orders: band("near") },
    { id: "on-time", name: "No prazo", orders: band("normal") },
  ];
  return bands.filter(group => group.orders.length);
}

/** Bairros by their most urgent order; those with a single order go together at the end. */
function byNeighborhood(sorted: DemoOrder[]): OrderGroup[] {
  const groups = new Map<string, OrderGroup>();
  for (const order of sorted) {
    const key = normalizePlace(order.neighborhood);
    const group = groups.get(key);
    if (group) group.orders.push(order);
    else groups.set(key, { id: `bairro:${key}`, name: order.neighborhood.trim() || "Sem bairro", orders: [order], sameNeighborhood: true });
  }
  const all = [...groups.values()];
  const alone = all.filter(group => group.orders.length === 1).flatMap(group => group.orders);
  return [...all.filter(group => group.orders.length > 1),
    ...(alone.length ? [{ id: "alone", name: "Sozinhos no bairro", orders: alone }] : [])];
}

/** The rows on screen: the first [limit] of them, group after group. Folded groups take none. */
export function cutGroups(groups: OrderGroup[], limit: number, folded: ReadonlySet<string>) {
  let left = limit, hidden = 0;
  const shown = groups.flatMap(group => {
    if (folded.has(group.id)) return [{ group, rows: [] as DemoOrder[] }];
    const rows = group.orders.slice(0, left);
    left -= rows.length;
    hidden += group.orders.length - rows.length;
    return rows.length ? [{ group, rows }] : [];
  });
  return { shown, hidden };
}

/** From [from], always to the nearest one left. Orders without a point on the map go last, as they came. */
export function nearestFirst(orders: DemoOrder[], from: Point | undefined): DemoOrder[] {
  const left = orders.filter(order => order.location);
  const route: DemoOrder[] = [];
  let at = from ?? left[0]?.location;
  while (at && left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++)
      if (distanceMeters(at, left[i].location!) < distanceMeters(at, left[best].location!)) best = i;
    const [next] = left.splice(best, 1);
    route.push(next);
    at = next.location;
  }
  return [...route, ...orders.filter(order => !order.location)];
}

/**
 * One click on a group: its missing orders enter the route after the last stop (or the store), nearest
 * first. Over [ROUTE_LIMIT], only the most urgent ones that fit. With all of them in, or no room for more, the click takes the group out.
 */
export function toggleGroup(group: OrderGroup, selected: string[], orders: DemoOrder[], store: Point | undefined): string[] {
  const missing = group.orders.filter(order => !selected.includes(order.id));
  const room = ROUTE_LIMIT - selected.length;
  if (!missing.length || room <= 0) return selected.filter(id => !group.orders.some(order => order.id === id));
  const last = selected.findLast(id => orders.some(order => order.id === id && order.location));
  const from = orders.find(order => order.id === last)?.location ?? store;
  return [...selected, ...nearestFirst(missing.slice(0, room), from).map(order => order.id)];
}
