// "Mapa inteiro": what the map shows and which side tab is open. Pure rules, no DOM and no Mapbox.

export type MapFilter = "waiting" | "builder" | "routes";
export type MapFilters = Record<MapFilter, boolean>;
export type MapDrawer = "orders" | "builder" | "routes" | "couriers";

export type MapView = {
  filters: MapFilters;
  /** The filters the store had on before opening a tab; back when it closes. */
  saved: MapFilters | null;
  drawer: MapDrawer | null;
  /** The one route in evidence, the others faded. */
  routeId: string | null;
  /** Changes whenever the map must frame what it shows again. */
  frame: number;
};

export const initialView: MapView = {
  filters: { waiting: true, builder: true, routes: true }, saved: null, drawer: null, routeId: null, frame: 0,
};

/** An open tab shows only what is its own. "Montagem" keeps the waiting orders: they are what the store clicks. */
const drawerFilters: Record<MapDrawer, MapFilter[]> = {
  orders: ["waiting"], builder: ["waiting", "builder"], routes: ["routes"], couriers: ["routes"],
};
const only = (list: MapFilter[]): MapFilters =>
  ({ waiting: list.includes("waiting"), builder: list.includes("builder"), routes: list.includes("routes") });

function withDrawer(view: MapView, drawer: MapDrawer | null): MapView {
  if (drawer === view.drawer) return view;
  if (!drawer) return { ...view, drawer: null, filters: view.saved ?? view.filters, saved: null };
  return { ...view, drawer, filters: only(drawerFilters[drawer]), saved: view.saved ?? view.filters };
}

/** Opens a tab (one at a time) or, with null, closes the open one. */
export function openDrawer(view: MapView, drawer: MapDrawer | null): MapView {
  return { ...withDrawer(view, drawer), routeId: null, frame: view.frame + 1 };
}

export function toggleFilter(view: MapView, filter: MapFilter): MapView {
  const filters = { ...view.filters, [filter]: !view.filters[filter] };
  return { ...view, filters, routeId: filters.routes ? view.routeId : null };
}

/** An action needs a filter on. With a tab open, only the ones it shares with the tab turn on now. */
export function showFilter(view: MapView, filter: MapFilter): MapView {
  const now = !view.drawer || drawerFilters[view.drawer].includes(filter)
    // Picking in "Pedidos" shows the pick on the map right away.
    || (view.drawer === "orders" && filter === "builder");
  return {
    ...view,
    filters: now ? { ...view.filters, [filter]: true } : view.filters,
    saved: view.saved && { ...view.saved, [filter]: true },
  };
}

/** One route alone, with its tab open; null shows them all again. */
export function focusRoute(view: MapView, routeId: string | null): MapView {
  const next = routeId ? withDrawer(view, "routes") : view;
  return { ...next, routeId, filters: routeId ? { ...next.filters, routes: true } : next.filters, frame: view.frame + 1 };
}

export const frameAgain = (view: MapView): MapView => ({ ...view, routeId: null, frame: view.frame + 1 });
