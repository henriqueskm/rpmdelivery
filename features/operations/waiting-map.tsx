"use client";
import "mapbox-gl/dist/mapbox-gl.css";
import type { Map as MapboxMap, Marker } from "mapbox-gl";
import { useEffect, useRef, useState } from "react";
import { pointsBounds, publicMapToken } from "@/lib/tracking/motion";
import type { DemoOrder } from "./model";
import { deadlineInfo } from "./deadlines";
import { MAP_LOCALE } from "./routes-map";

type Point = { latitude: number; longitude: number };
type Pins = { store?: Point; orders: DemoOrder[]; selected: string[] };
/** [moved]: the store dragged or zoomed the map; from then on the view stays where the store left it. */
type Live = { map: MapboxMap; markers: Marker[]; fitted: boolean; moved: boolean; make: (node: HTMLElement, p: Point) => Marker };

const FIT = { padding: 48, maxZoom: 15 };
/** The deadline colors move with the clock, not only with the board. */
const RECOLOR_MS = 30_000;

/** A pin is a button: a click (or Enter) puts the order in the route, or takes it out. */
function pin(order: DemoOrder, position: number, onToggle: (id: string) => void) {
  const node = document.createElement("button");
  node.type = "button";
  const info = deadlineInfo(order, Date.now());
  node.className = "ops-map-pin";
  node.dataset.tone = info.status === "overdue" || info.tone === "red" ? "late" : info.tone;
  if (position >= 0) node.dataset.selected = "true";
  node.textContent = position >= 0 ? `${position + 1} · #${order.reference}` : `#${order.reference}`;
  node.setAttribute("aria-label", `Pedido ${order.reference}, ${order.neighborhood}, ${info.label}. ` +
    (position >= 0 ? `${position + 1}ª entrega da rota. Tirar da rota` : "Pôr na rota"));
  node.addEventListener("click", event => { event.stopPropagation(); onToggle(order.id); });
  return node;
}

function storeNode() {
  const node = document.createElement("div");
  node.className = "ops-map-marker ops-map-marker-store";
  node.setAttribute("aria-hidden", "true");
  node.textContent = "Loja";
  return node;
}

function draw(current: Live | null, { store, orders, selected }: Pins, onToggle: (id: string) => void) {
  if (!current) return;
  current.markers.forEach(marker => marker.remove());
  current.markers = [
    ...(store ? [current.make(storeNode(), store)] : []),
    ...orders.flatMap(order => order.location
      ? [current.make(pin(order, selected.indexOf(order.id), onToggle), order.location)] : []),
  ];
  // Orders that arrive after an empty map: frame them once.
  if (!current.fitted && orders.some(o => o.location)) current.fitted = frame(current, { store, orders, selected });
}

/** Every pin and the store in view, unless the store moved the map itself. */
function frame(current: Live, { store, orders }: Pins) {
  const points = [...(store ? [store] : []), ...orders.flatMap(o => o.location ? [o.location] : [])];
  const bounds = pointsBounds(points);
  if (!bounds || points.length < 2 || current.moved) return false;
  current.map.fitBounds(bounds, { ...FIT, duration: 0 });
  return true;
}

/**
 * "Montagem de rota" with real data: the orders waiting, on the map, colored by deadline, with the
 * store. A click on a pin puts the order in the route (its number in the route shows on the pin).
 * The map is created once and stays while the panel is open: Mapbox bills each new map.
 */
export function WaitingMap({ store, orders, selected, onToggle }: Pins & { onToggle: (id: string) => void }) {
  const token = publicMapToken(process.env.NEXT_PUBLIC_MAPBOX_MAP_TOKEN);
  const container = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const latest = useRef<Pins>({ store, orders, selected });
  const toggle = useRef(onToggle);
  const [failed, setFailed] = useState(!token);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let resize: ResizeObserver | undefined;
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !container.current) return;
      const { store: s, orders: o } = latest.current;
      const points = [...(s ? [s] : []), ...o.flatMap(order => order.location ? [order.location] : [])];
      const bounds = pointsBounds(points);
      let map: MapboxMap;
      try {
        map = new mapboxgl.Map({
          container: container.current, accessToken: token, style: "mapbox://styles/mapbox/streets-v12",
          ...(bounds && points.length > 1 ? { bounds, fitBoundsOptions: FIT }
            : { center: s ? [s.longitude, s.latitude] : [-46.633, -23.55], zoom: s ? 13 : 11 }),
          cooperativeGestures: true, dragRotate: false, pitchWithRotate: false, touchPitch: false,
          performanceMetricsCollection: false, locale: MAP_LOCALE,
        });
      } catch { setFailed(true); return; }
      map.touchZoomRotate.disableRotation();
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
      let loaded = false;
      map.on("load", () => { loaded = true; });
      map.on("error", () => { if (!loaded) setFailed(true); });
      map.on("movestart", event => { if (live.current && "originalEvent" in event && event.originalEvent) live.current.moved = true; });
      live.current = {
        map, markers: [], fitted: o.some(order => order.location), moved: false,
        make: (node, p) => {
          const marker = new mapboxgl.Marker({ element: node }).setLngLat([p.longitude, p.latitude]).addTo(map);
          // Mapbox marks every marker as an image; a pin is a real button for the keyboard and screen readers.
          if (node instanceof HTMLButtonElement) node.removeAttribute("role");
          return marker;
        },
      };
      draw(live.current, latest.current, id => toggle.current(id));
      // The column can be hidden (phone tabs) or change size (the route's list below it): the map follows its box.
      resize = new ResizeObserver(() => {
        if (!live.current || !container.current?.clientHeight) return;
        live.current.map.resize();
        frame(live.current, latest.current);
      });
      resize.observe(container.current);
    }).catch(() => { if (!cancelled) setFailed(true); });
    const recolor = window.setInterval(() => draw(live.current, latest.current, id => toggle.current(id)), RECOLOR_MS);
    return () => {
      cancelled = true;
      window.clearInterval(recolor);
      resize?.disconnect();
      live.current?.map.remove();
      live.current = null;
    };
  }, [token]);

  useEffect(() => {
    latest.current = { store, orders, selected };
    toggle.current = onToggle;
    draw(live.current, latest.current, id => toggle.current(id));
  }, [store, orders, selected, onToggle]);

  const missing = orders.filter(order => !order.location).length;
  return <figure className="ops-waiting-map">
    {failed
      ? <p className="ops-routes-map-off">Mapa indisponível no momento. Selecione os pedidos na área Pedidos.</p>
      : <div ref={container} className="ops-waiting-map-canvas" role="region"
          aria-label={`Mapa com ${orders.length === 1 ? "1 pedido aguardando" : `${orders.length} pedidos aguardando`}`} />}
    <figcaption>
      <span className="ops-map-tone" data-tone="green">no prazo</span>
      <span className="ops-map-tone" data-tone="orange">prazo perto</span>
      <span className="ops-map-tone" data-tone="late">vencido ou quase</span>
      <span className="ops-waiting-map-hint">
        {missing > 0 ? `${missing === 1 ? "1 pedido sem endereço" : `${missing} pedidos sem endereço`} no mapa · ` : ""}
        Clique num pino para pôr na rota
      </span>
    </figcaption>
  </figure>;
}
