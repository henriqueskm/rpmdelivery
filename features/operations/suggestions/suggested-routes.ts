// "Sugestões de rota" on the map: which route is open, who takes each one, and what the store took out or
// put back. Pure rules, no React and no Mapbox; the times and reasons come from route-planning/grouping.ts.
import type { Suggestion } from "../../route-planning/grouping.ts";
import { reasonText } from "../live/route-suggestions-text.ts";

export type SuggestedRoute = Suggestion & {
  id: string;
  /** "Rota 2": stays the same when the others are assigned. */
  number: number;
  /** Chosen by the store; without one, the next courier in line. */
  courierId?: string;
};
export type SuggestionPlan = {
  routes: SuggestedRoute[];
  openId: string | null;
  /** Orders the store took out of the routes: still waiting. */
  removed: string[];
};
/** The same route for exactly these orders: sequence, times and reasons again. */
export type Rebuild = (ids: string[]) => Suggestion;

export function planOf(suggestions: Suggestion[]): SuggestionPlan {
  const routes = suggestions.map((suggestion, index) => ({ ...suggestion, id: `s-${index + 1}`, number: index + 1 }));
  return { routes, openId: routes[0]?.id ?? null, removed: [] };
}

const idsOf = (route: SuggestedRoute) => route.stops.map(stop => stop.id);
export const openRoute = (plan: SuggestionPlan) => plan.routes.find(route => route.id === plan.openId);
export const routeOf = (plan: SuggestionPlan, orderId: string) =>
  plan.routes.find(route => route.stops.some(stop => stop.id === orderId));

/** Who takes each route: the store's choice; the others follow the line. [line]: ids of the free couriers, in order. */
export function couriersByRoute(plan: SuggestionPlan, line: string[]): Map<string, string> {
  const free = [...line];
  const taken = new Map<string, string>();
  for (const route of plan.routes) {
    const index = route.courierId ? free.indexOf(route.courierId) : -1;
    if (index >= 0) taken.set(route.id, free.splice(index, 1)[0]);
  }
  for (const route of plan.routes) {
    if (taken.has(route.id)) continue;
    const next = free.shift();
    if (next) taken.set(route.id, next);
  }
  return taken;
}

/** The store's choice for a route; whoever had that courier by choice goes back to the line. */
export const chooseCourier = (plan: SuggestionPlan, routeId: string, courierId: string): SuggestionPlan => ({
  ...plan,
  routes: plan.routes.map(route => route.id === routeId ? { ...route, courierId }
    : route.courierId === courierId ? { ...route, courierId: undefined } : route),
});

/** The routes with [change] applied to each; one that ends empty leaves, and the next one opens in its place. */
function withRoutes(plan: SuggestionPlan, change: (route: SuggestedRoute) => SuggestedRoute | null): SuggestionPlan {
  const openIndex = plan.routes.findIndex(route => route.id === plan.openId);
  const changed = plan.routes.map(change);
  const routes = changed.filter(route => route !== null);
  const next = changed.slice(Math.max(0, openIndex)).find(route => route !== null) ?? routes[0];
  return { ...plan, routes, openId: next?.id ?? null };
}
const rebuilt = (route: SuggestedRoute, ids: string[], rebuild: Rebuild): SuggestedRoute | null =>
  ids.length ? { id: route.id, number: route.number, courierId: route.courierId, ...rebuild(ids) } : null;

/** Assigned: the route leaves the list. */
export const dropRoute = (plan: SuggestionPlan, routeId: string): SuggestionPlan =>
  withRoutes(plan, route => route.id === routeId ? null : route);

export function takeOut(plan: SuggestionPlan, orderId: string, rebuild: Rebuild): SuggestionPlan {
  const from = routeOf(plan, orderId);
  if (!from) return plan;
  return { ...withRoutes(plan, route => route === from ? rebuilt(route, idsOf(route).filter(id => id !== orderId), rebuild) : route),
    removed: [...plan.removed, orderId] };
}

/** Puts a waiting order that is in no route into the open one. */
export function putIn(plan: SuggestionPlan, orderId: string, rebuild: Rebuild): SuggestionPlan {
  if (routeOf(plan, orderId)) return plan;
  return { ...withRoutes(plan, route => route.id === plan.openId ? rebuilt(route, [...idsOf(route), orderId], rebuild) : route),
    removed: plan.removed.filter(id => id !== orderId) };
}

/** Orders assigned or cancelled since then leave their routes. The same plan when nothing changed. */
export function onlyWaiting(plan: SuggestionPlan, waiting: ReadonlySet<string>, rebuild: Rebuild): SuggestionPlan {
  const gone = (id: string) => !waiting.has(id);
  if (!plan.removed.some(gone) && !plan.routes.some(route => idsOf(route).some(gone))) return plan;
  return { ...withRoutes(plan, route => {
    const ids = idsOf(route).filter(id => waiting.has(id));
    return ids.length === route.stops.length ? route : rebuilt(route, ids, rebuild);
  }), removed: plan.removed.filter(id => waiting.has(id)) };
}

/** Waiting orders in no route and not taken out by the store: they arrived after the suggestions. */
export const arrivedSince = (plan: SuggestionPlan, waiting: ReadonlySet<string>) =>
  [...waiting].filter(id => !plan.removed.includes(id) && !routeOf(plan, id));

export type PinRole = {
  kind: "take-out" | "open" | "put-in" | "suggest";
  /** What this order is doing there. */
  why: string;
  /** What a click does, in the same words for the mouse, the finger and the screen reader. */
  action: string;
};
export function pinRole(plan: SuggestionPlan, orderId: string): PinRole {
  const route = routeOf(plan, orderId), open = openRoute(plan);
  if (route && route === open)
    return { kind: "take-out", why: reasonText(route.stops.find(stop => stop.id === orderId)!), action: `Tirar da rota ${route.number}` };
  if (route) return { kind: "open", why: `Está na rota ${route.number}`, action: `Ver a rota ${route.number}` };
  return open ? { kind: "put-in", why: "Fora das rotas sugeridas", action: `Pôr na rota ${open.number}` }
    : { kind: "suggest", why: "Fora das rotas sugeridas", action: "Sugerir de novo" };
}
