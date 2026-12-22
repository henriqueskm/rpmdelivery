"use client";
import { useEffect, useState } from "react";
import type { DemoOrder } from "./model";
import { OrderHoverCard } from "./order-card";
import { MapTones } from "./map/map-tones";
import { OperationsMap } from "./map/operations-map";
import type { StreetLegs } from "./map/street-legs";
import { useMapHover } from "./map/use-map-hover";
import { frameAgain, initialView } from "./map/view-state";

/** The deadline colors move with the clock, not only with the board. */
const RECOLOR_MS = 30_000;
const nothing = () => {};
const NO_ROUTES: [] = [];
/** The pins stand above their point; in the short map of a phone they get what room there is. */
const padding = (height: number) => height < 220 ? { top: 44, right: 64, bottom: 10, left: 34 } : { top: 56, right: 64, bottom: 28, left: 40 };

/**
 * "Montagem de rota" with real data: the orders waiting, on the map, colored by deadline, with the
 * store. A click on a pin puts the order in the route (its number in the route shows on the pin).
 */
export function WaitingMap({ store, orders, selected, peek, legs, onToggle }: {
  store?: { latitude: number; longitude: number }; orders: DemoOrder[]; selected: string[]; peek: readonly string[]; legs: StreetLegs; onToggle: (id: string) => void;
}) {
  const [view, setView] = useState(initialView);
  const [now, setNow] = useState(() => Date.now());
  const [hover, onHover] = useMapHover();
  useEffect(() => {
    const recolor = window.setInterval(() => setNow(Date.now()), RECOLOR_MS);
    return () => window.clearInterval(recolor);
  }, []);
  const missing = orders.filter(order => !order.location).length;
  const hovered = hover && orders.find(order => order.id === hover.id);
  return <figure className="ops-waiting-map">
    <OperationsMap embedded className="ops-waiting-map-canvas" padding={padding}
      label={`Mapa com ${orders.length === 1 ? "1 pedido aguardando" : `${orders.length} pedidos aguardando`}`}
      unavailable="Mapa indisponível no momento. Selecione os pedidos na área Pedidos."
      store={store} orders={orders} selected={selected} routes={NO_ROUTES} view={view} now={now} peek={peek} legs={legs}
      events={{ onToggle, onTap: onToggle, onHover, onRoute: nothing, onBackground: nothing, onShowAll: () => setView(frameAgain) }} />
    <figcaption>
      <MapTones />
      <span className="ops-waiting-map-hint">
        {missing > 0 ? `${missing === 1 ? "1 pedido sem endereço" : `${missing} pedidos sem endereço`} no mapa · ` : ""}
        Clique num pino para pôr na rota
      </span>
    </figcaption>
    {hovered && <OrderHoverCard order={hovered} anchor={hover.anchor} instant={false} onEnter={nothing} onLeave={nothing} />}
  </figure>;
}
