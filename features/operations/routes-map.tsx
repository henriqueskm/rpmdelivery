"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DemoState } from "./model";
import { mapRoutes } from "./map/map-routes";
import { OperationsMap } from "./map/operations-map";
import type { StreetLegs } from "./map/street-legs";
import { focusRoute, initialView } from "./map/view-state";

const nothing = () => {};
const NONE: [] = [];
const padding = () => ({ top: 72, right: 72, bottom: 40, left: 48 });

/** The routes on the street that have something to show: a recent GPS point or a stop with its place. */
export function streetRoutes(state: DemoState) {
  return mapRoutes(state).filter(route => route.status !== "PREPARING" && (route.position || route.stops.some(stop => stop.at)));
}

/**
 * "Acompanhar rotas": the store, each courier on the street and the stops of every route, in order. A
 * click on a route leaves it alone in evidence and fades the others. Created when the screen opens and
 * removed when it closes: Mapbox bills each new map.
 */
export function RoutesMap({ state, now, legs, shown, onShow }: {
  state: DemoState; now: number; legs: StreetLegs; shown: string | null; onShow: (id: string | null) => void;
}) {
  const routes = useMemo(() => streetRoutes(state), [state]);
  const [frame, setFrame] = useState(0);
  // The number of frames only grows, so the map frames again each time the choice changes.
  const [last, setLast] = useState(shown);
  if (last !== shown) { setLast(shown); setFrame(frame + 1); }
  const view = useMemo(() => ({ ...focusRoute(initialView, shown), drawer: null, frame }), [shown, frame]);
  const figure = useRef<HTMLElement>(null);
  // Chosen from a card further down the screen: bring the map back into sight.
  useEffect(() => { if (shown) figure.current?.scrollIntoView({ block: "nearest" }); }, [shown]);
  const riding = routes.filter(route => route.position).length;
  return <figure ref={figure} className="ops-routes-map">
    <OperationsMap embedded className="ops-routes-map-canvas" padding={padding}
      label={riding ? `Mapa com a loja e ${riding === 1 ? "1 motoboy" : `${riding} motoboys`} na rua` : "Mapa com a loja e as próximas entregas"}
      unavailable="Mapa indisponível no momento."
      store={state.restaurantLocation} orders={NONE} selected={NONE} routes={routes} view={view} now={now} peek={NONE} legs={legs}
      events={{ onToggle: nothing, onTap: nothing, onHover: nothing, onRoute: id => onShow(shown === id ? null : id),
        onBackground: () => onShow(null), onShowAll: () => { onShow(null); setFrame(current => current + 1); } }} />
    <figcaption>
      {riding ? "Motoboys pelo GPS dos últimos 15 minutos." : "Sem posição recente dos motoboys."}
      {" "}Clique numa rota para ver só ela. A linha é o caminho sugerido pelas ruas; tracejada, só a ordem das entregas.
    </figcaption>
  </figure>;
}
