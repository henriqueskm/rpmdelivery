"use client";
import "mapbox-gl/dist/mapbox-gl.css";
import type { GeoJSONSource, LineLayerSpecification, Map as MapboxMap, Marker, MarkerOptions, PaddingOptions } from "mapbox-gl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { pointsBounds, publicMapToken } from "@/lib/tracking/motion";
import type { DemoOrder } from "../model";
import { Icon } from "../ui";
import { courierPin, orderPin, orderTone, stopPin, storeElement, type OrderPinEvents } from "./map-markers";
import { BUILDER_COLOR, framePoints, type MapRoute } from "./map-routes";
import { quietGreens } from "./quiet-style";
import { routeAhead, tripSegments, type Segment, type StreetLegs } from "./street-legs";
import type { MapView } from "./view-state";

type Point = { latitude: number; longitude: number };
/**
 * A suggested route open in evidence: its orders are the [Scene.selected] ones, and the others step back.
 * Changing [frame] frames the route again; [role]: why an order is where it is, and what a click on it does.
 */
export type MapGuide = { frame: number; late: readonly string[]; role: (id: string) => { why: string; action: string } };
type Scene = {
  store?: Point; orders: DemoOrder[]; selected: string[]; routes: MapRoute[]; view: MapView; now: number;
  /** The ways along the streets already known; the other lines are straight and dashed. */
  legs: StreetLegs;
  /** Order under the mouse in the open list: its pin stands out. */
  peek: readonly string[];
  guide?: MapGuide;
};
type Placed = { marker: Marker; node: HTMLElement; key: string };
type Live = { map: MapboxMap; placed: Map<string, Placed>; create: (options: MarkerOptions) => Marker; styled: boolean; framed: boolean;
  /** The store dragged or zoomed: a change of size no longer takes the view away from there. */
  moved: boolean;
};
export type MapEvents = OrderPinEvents & { onRoute: (id: string) => void; onBackground: () => void; onShowAll: () => void };

/**
 * Who stays on top where markers meet. The store goes under everything: at a distance its sign covered
 * the deliveries around it. With one route in evidence the others step back below it, and its stops
 * stay in sight even beside its courier.
 */
const LAYER = { store: 1, faded: 2, usual: 3, late: 4, courier: 5, first: 6 };
type LinePaint = NonNullable<LineLayerSpecification["paint"]>;
const LINES = "ops-lines";
const MAP_LOCALE = {
  "Map.Title": "Mapa",
  "AttributionControl.ToggleAttribution": "Mostrar créditos do mapa",
  "LogoControl.Title": "Site da Mapbox",
  "ScrollZoomBlocker.CtrlMessage": "Use Ctrl + rolagem para aproximar o mapa",
  "ScrollZoomBlocker.CmdMessage": "Use ⌘ + rolagem para aproximar o mapa",
  "TouchPanBlocker.Message": "Use dois dedos para mover o mapa",
};

type Line = Segment & { color: string; dim: boolean };

function lines({ store, orders, selected, routes, view, legs, guide }: Scene): Line[] {
  const chosen = selected.flatMap(id => orders.find(order => order.id === id)?.location ?? []);
  return [
    ...(view.filters.routes ? routes.flatMap(route => routeAhead(route, store, legs).segments.map(segment => ({ ...segment,
      color: route.color, dim: !!guide || (!!view.routeId && view.routeId !== route.id) }))) : []),
    ...(view.filters.builder && chosen.length
      ? tripSegments([...(store ? [store] : []), ...chosen], legs).map(segment => ({ ...segment, color: BUILDER_COLOR, dim: !!view.routeId })) : []),
  ];
}
const lineData = (scene: Scene) => ({
  type: "FeatureCollection" as const,
  features: lines(scene).map(line => ({
    type: "Feature" as const, properties: { color: line.color, opacity: line.dim ? 0.2 : 1, street: line.street },
    geometry: { type: "LineString" as const, coordinates: line.points.map(at => [at.longitude, at.latitude]) },
  })),
});

/** Keeps the markers already right, moves the ones that moved, and rebuilds only what changed its looks. */
function draw(live: Live, scene: Scene, events: Omit<MapEvents, "onBackground" | "onShowAll">) {
  const { store, orders, selected, routes, view, now, peek, guide } = scene;
  const seen = new Set<string>();
  const place = (id: string, key: string, at: Point, make: () => HTMLElement, layer: number, faded = false, options: MarkerOptions = {}) => {
    seen.add(id);
    let current = live.placed.get(id);
    if (current?.key !== key) {
      const focused = !!current && current.node === document.activeElement;
      current?.marker.remove();
      const node = make();
      const marker = live.create({ element: node, ...options }).setLngLat([at.longitude, at.latitude]).addTo(live.map);
      // Mapbox marks every marker as an image; these are buttons.
      if (node instanceof HTMLButtonElement) node.removeAttribute("role");
      current = { marker, node, key };
      live.placed.set(id, current);
      // The keyboard stays on the order it has just put in the route.
      if (focused) node.focus({ preventScroll: true });
    } else current.marker.setLngLat([at.longitude, at.latitude]);
    current.node.style.zIndex = String(faded ? LAYER.faded : layer);
    current.node.classList.toggle("is-faded", faded);
    return current.node;
  };
  if (store) place("store", "store", store, storeElement, LAYER.store);
  for (const order of orders) {
    const position = view.filters.builder ? selected.indexOf(order.id) : -1;
    if (!order.location || (position < 0 && !view.filters.waiting)) continue;
    const chosen = position >= 0;
    // In a suggestion, late is what its times say, not only what the clock says now.
    const tone = guide && chosen ? guide.late.includes(order.id) ? "late" : "green" : orderTone(order, now);
    const action = guide?.role(order.id).action ?? (chosen ? "Tirar da rota" : "Pôr na rota");
    const node = place(`order:${order.id}`, `${position}:${tone}:${order.reference}:${action}`, order.location,
      () => orderPin(order, now, { position, tone, action }, events),
      chosen ? LAYER.first : tone === "late" ? LAYER.late : LAYER.usual, !!view.routeId || (!!guide && !chosen), { anchor: "bottom", offset: [0, -7] });
    node.classList.toggle("is-peeked", peek.includes(order.id));
  }
  if (view.filters.routes) for (const route of routes) {
    const faded = !!guide || (!!view.routeId && view.routeId !== route.id);
    for (const stop of route.stops) if (stop.at) place(`stop:${route.id}:${stop.id}`, `${stop.state}:${stop.number}:${route.color}`, stop.at,
      () => stopPin(route, stop, events.onRoute), stop.state === "done" ? LAYER.usual : view.routeId ? LAYER.first : stop.state === "failed" ? LAYER.courier : LAYER.usual, faded);
    // Anchored at the center of the dot under the wheels (bottom edge, 7 px up).
    if (route.position) place(`courier:${route.id}`, `${route.courier}:${route.failed}`, route.position,
      () => courierPin(route, events.onRoute), LAYER.courier, faded, { anchor: "bottom", offset: [0, 7] });
  }
  for (const [id, item] of live.placed) if (!seen.has(id)) { item.marker.remove(); live.placed.delete(id); }
  if (live.styled) (live.map.getSource(LINES) as GeoJSONSource | undefined)?.setData(lineData(scene));
}

function frame(live: Live, scene: Scene, padding: PaddingOptions, animate: boolean) {
  const points = framePoints({ ...scene, filters: scene.view.filters, routeId: scene.view.routeId, chosenOnly: !!scene.guide && scene.selected.length > 0 });
  const bounds = pointsBounds(points);
  if (!bounds || points.length < 2) return false;
  const still = !animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  live.map.fitBounds(bounds, { padding, maxZoom: 15.5, duration: still ? 0 : 500 });
  live.moved = false;
  return true;
}

/**
 * The store's map: orders by deadline, the route being built and the routes on the street. The same one
 * for the "Mapa inteiro" layout, "Montagem de rota" and "Acompanhar rotas". It is created once and lives
 * as long as its place is on screen: tabs, filters and choices only change what is drawn, because Mapbox
 * bills each new map.
 */
export function OperationsMap({ events, className, label, unavailable, padding, embedded = false, hidden = false, ...scene }: Scene & {
  events: MapEvents; className: string; label: string;
  /** What the store reads when the map cannot load. */
  unavailable: string;
  /** How much of the map is covered by what floats over it. */
  padding: (height: number) => PaddingOptions;
  /** Inside a panel that scrolls: the wheel and one finger scroll the panel, and the view follows its size. */
  embedded?: boolean;
  /** Out of sight but kept, so showing it again is not another map. */
  hidden?: boolean;
}) {
  const token = publicMapToken(process.env.NEXT_PUBLIC_MAPBOX_MAP_TOKEN);
  const container = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const [failed, setFailed] = useState(!token);
  // The markers outlive many renders: what they call is always the latest handler.
  const call = useEffectEvent((run: (current: MapEvents) => void) => run(events));
  const reframe = useEffectEvent((animate: boolean) => !hidden && !!live.current && frame(live.current, scene, padding(live.current.map.getContainer().clientHeight), animate));
  const redraw = useEffectEvent(() => {
    if (hidden || !live.current) return;
    draw(live.current, scene, {
      onToggle: id => call(current => current.onToggle(id)), onTap: id => call(current => current.onTap(id)),
      onHover: (id, anchor) => call(current => current.onHover(id, anchor)), onRoute: id => call(current => current.onRoute(id)),
    });
    // Orders that arrive after an empty map: frame them once.
    if (!live.current.framed) live.current.framed = reframe(false);
  });
  const start = useEffectEvent(() => {
    const { store } = scene;
    return { center: (store ? [store.longitude, store.latitude] : [-46.633, -23.55]) as [number, number], zoom: store ? 13 : 11,
      cooperativeGestures: embedded };
  });
  const resized = useEffectEvent(() => {
    // A phone tab that is closed has no size.
    if (!live.current || !container.current?.clientHeight) return;
    live.current.map.resize();
    if (embedded && !live.current.moved) reframe(false);
  });

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let resize: ResizeObserver | undefined;
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !container.current) return;
      let map: MapboxMap;
      try {
        map = new mapboxgl.Map({
          container: container.current, accessToken: token, style: "mapbox://styles/mapbox/streets-v12", ...start(),
          dragRotate: false, pitchWithRotate: false, touchPitch: false, performanceMetricsCollection: false, locale: MAP_LOCALE,
        });
      } catch { setFailed(true); return; }
      map.touchZoomRotate.disableRotation();
      const current: Live = { map, placed: new Map(), create: options => new mapboxgl.Marker(options), styled: false, framed: false, moved: false };
      live.current = current;
      map.on("style.load", () => quietGreens(map));
      map.on("load", () => {
        const line = { type: "line" as const, source: LINES, layout: { "line-cap": "round" as const, "line-join": "round" as const } };
        map.addSource(LINES, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({ ...line, id: "ops-lines-edge", paint: { "line-color": "#fff", "line-width": 7.5, "line-opacity": ["*", 0.8, ["get", "opacity"]] } });
        const paint = { "line-color": ["get", "color"], "line-opacity": ["get", "opacity"] } satisfies LinePaint;
        map.addLayer({ ...line, id: "ops-lines", filter: ["get", "street"], paint: { ...paint, "line-width": 4.5 } });
        map.addLayer({ ...line, id: "ops-lines-straight", filter: ["!", ["get", "street"]], paint: { ...paint, "line-width": 3.5, "line-dasharray": [1.4, 1.8] } });
        current.styled = true;
        redraw();
      });
      map.on("error", () => { if (!current.styled) setFailed(true); });
      map.on("click", () => call(handlers => handlers.onBackground()));
      map.on("movestart", event => {
        if ("originalEvent" in event && event.originalEvent) current.moved = true;
        call(handlers => handlers.onHover(null));
      });
      redraw();
      resize = new ResizeObserver(() => resized());
      resize.observe(container.current);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      resize?.disconnect();
      live.current?.map.remove();
      live.current = null;
    };
  }, [token]);

  const { store, orders, selected, routes, view, now, peek, legs, guide } = scene;
  useEffect(() => { redraw(); }, [store, orders, selected, routes, view, now, peek, legs, guide, hidden]);
  // A tab opened or closed, one route alone or "Mostrar tudo": frame what is on the map now.
  const guided = guide?.frame;
  useEffect(() => { if (view.frame) reframe(true); }, [view.frame, guided]);

  function zoom(step: 1 | -1) {
    if (!live.current) return;
    live.current.moved = true;
    if (step > 0) live.current.map.zoomIn(); else live.current.map.zoomOut();
  }
  if (failed) return <p className="ops-map-off" role="status" hidden={hidden}>{unavailable}</p>;
  return <div className={`ops-map ${className}`} hidden={hidden}>
    <div ref={container} className="ops-map-canvas" role="region" aria-label={label} />
    <div className="ops-map-zoom">
      <button type="button" aria-label="Mostrar tudo no mapa" title="Mostrar tudo no mapa" onClick={events.onShowAll}><Icon name="fit" /></button>
      <button type="button" aria-label="Aproximar" onClick={() => zoom(1)}>+</button>
      <button type="button" aria-label="Afastar" onClick={() => zoom(-1)}>−</button>
    </div>
  </div>;
}
