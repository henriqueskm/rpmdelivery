"use client";
import type { ReactNode } from "react";
import { plural, type DemoState } from "../model";
import { OrderHoverCard } from "../order-card";
import { RouteList, RoutesSummary, type RouteActions } from "../route-tracker";
import { Icon } from "../ui";
import { MapTabs } from "./map-tabs";
import { MapTones } from "./map-tones";
import { OperationsMap, type MapGuide } from "./operations-map";
import type { StreetLegs } from "./street-legs";
import type { MapLayout } from "./use-map-layout";
import type { MapDrawer } from "./view-state";

const nothing = () => {};
const PHONE = 760;
/** How far the map is seen behind the floating parts: the open tab, the filters, the notices below. */
function padding(drawer: MapDrawer | null, suggesting: boolean, bare: boolean) {
  const { innerWidth: width, innerHeight: height } = window;
  const wanted = width <= PHONE
    ? { top: 190, left: suggesting ? 60 : 44, right: suggesting ? 60 : 44, bottom: drawer ? height * (suggesting ? 0.52 : 0.44) + (bare ? 22 : 86) : 175 }
    : { top: 150, left: (drawer ? 550 : 160) - (bare ? 88 : 0), right: 120, bottom: 150 };
  // A small window keeps at least a strip of map, or Mapbox refuses to frame.
  return { ...wanted, left: Math.min(wanted.left, Math.max(0, width - wanted.right - 120)),
    bottom: Math.min(wanted.bottom, Math.max(0, height - wanted.top - 60)) };
}

/**
 * "Mapa inteiro": the map over the whole screen, with the panel's columns as side tabs that open one at
 * a time. The panels themselves are the same ones of the columns layout.
 */
export function MapWorkspace({ layout, state, now, selected, toRelease, pendingShifts, panels, routeActions, legs, suggestion, bare = false, hidden = false }: {
  legs: StreetLegs; layout: MapLayout; state: DemoState; now: number; selected: string[];
  toRelease: number; pendingShifts: number;
  panels: Record<Exclude<MapDrawer, "routes">, ReactNode>; routeActions: RouteActions;
  /** "Sugestões de rota" in the place of the Montagem: [selected] are the open route's orders. */
  suggestion?: { title: string; panel: ReactNode; guide?: MapGuide; onPin: (id: string) => void };
  /** Over the columns layout: no side tabs, and it leaves with the suggestions. */
  bare?: boolean;
  /** The columns are back; the map waits here for the next time, because Mapbox bills each new one. */
  hidden?: boolean;
}) {
  const { view, orders, routes, hover } = layout;
  const hovered = hover && orders.find(order => order.id === hover.id);
  const missing = orders.filter(order => !order.location).length;
  const onRoute = (id: string) => { if (!bare) layout.focus(view.routeId === id ? null : id); };
  return <>
    <OperationsMap className="ops-map-full" hidden={hidden} guide={suggestion?.guide} padding={() => padding(view.drawer, !!suggestion, bare)}
      label={`Mapa da operação com ${plural(orders.length, "pedido aguardando", "pedidos aguardando")} e ${plural(routes.length, "rota", "rotas")}`}
      unavailable={`Mapa indisponível no momento. ${suggestion ? "A lista das rotas continua" : "As abas continuam"} funcionando.`}
      store={state.restaurantLocation} orders={orders} selected={selected} routes={routes} view={view} now={now} peek={layout.peek} legs={legs}
      events={{ onToggle: suggestion?.onPin ?? layout.toggleOrder, onTap: layout.setTapped, onHover: layout.onHover, onRoute,
        onBackground: layout.onBackground, onShowAll: layout.showAll }} />
    {!hidden && <><div className="ops-map-legend">
      <p><MapTones /></p>
      {missing > 0 && !suggestion && <button type="button" onClick={() => layout.open("orders")}>
        {plural(missing, "pedido sem endereço no mapa", "pedidos sem endereço no mapa")}</button>}
    </div>
    <MapTabs open={view.drawer} standIn={suggestion?.title} bare={bare} onToggle={layout.open} badges={{
      builder: { count: suggestion ? 0 : selected.length, label: "na rota em montagem" },
      routes: { count: toRelease, label: "esperando liberação" },
      couriers: { count: pendingShifts, label: pendingShifts === 1 ? "turno pendente" : "turnos pendentes" },
    }}>
      {view.drawer === "routes" ? <>
        <div className="ops-panel-heading"><h2><Icon name="map" /> Acompanhar rotas</h2></div>
        <div className="ops-panel-scroll ops-map-routes" tabIndex={0} aria-label="Rotas de hoje">
          <RoutesSummary state={state} />
          <RouteList state={state} now={now} {...routeActions} onMap={{ shown: view.routeId, onShow: layout.focus,
            has: id => routes.some(route => route.id === id && (route.position || route.stops.some(stop => stop.at))) }} />
        </div>
      </> : suggestion?.panel ?? (view.drawer && panels[view.drawer])}
    </MapTabs>
    {hovered && !layout.tapped && <OrderHoverCard order={hovered} note={suggestion?.guide?.role(hovered.id)} anchor={hover.anchor} instant={false} onEnter={nothing} onLeave={nothing} />}</>}
  </>;
}
