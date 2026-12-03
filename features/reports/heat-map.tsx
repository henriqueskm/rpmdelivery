"use client";
import "mapbox-gl/dist/mapbox-gl.css";
import type { GeoJSONSource, Map as MapboxMap } from "mapbox-gl";
import { useEffect, useRef, useState } from "react";
import { pointsBounds, publicMapToken } from "@/lib/tracking/motion";
import type { Spot } from "./report";

const FIT = { padding: 40, maxZoom: 14 };
const MAP_LOCALE = {
  "Map.Title": "Mapa",
  "NavigationControl.ZoomIn": "Aproximar",
  "NavigationControl.ZoomOut": "Afastar",
  "AttributionControl.ToggleAttribution": "Mostrar créditos do mapa",
  "LogoControl.Title": "Site da Mapbox",
  "ScrollZoomBlocker.CtrlMessage": "Use Ctrl + rolagem para aproximar o mapa",
  "ScrollZoomBlocker.CmdMessage": "Use ⌘ + rolagem para aproximar o mapa",
  "TouchPanBlocker.Message": "Use dois dedos para mover o mapa",
};

const geojson = (spots: Spot[]) => ({
  type: "FeatureCollection" as const,
  features: spots.map(spot => ({
    type: "Feature" as const,
    properties: { deliveries: spot.deliveries },
    geometry: { type: "Point" as const, coordinates: [spot.longitude, spot.latitude] },
  })),
});

const ROAD = /^(road|bridge|tunnel)-(?!.*label)/;

/**
 * The light base map keeps the heat colors in front, but its streets and bairro names were too
 * faint to read (user feedback, 2026-12-03). Streets get a mid gray and every name dark text on a
 * white halo. Returns the first name layer, so the heat goes under the names, never over them.
 */
function sharpenBase(map: MapboxMap): string | undefined {
  let firstLabel: string | undefined;
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type === "symbol" && layer.layout?.["text-field"] !== undefined) {
      firstLabel ??= layer.id;
      map.setPaintProperty(layer.id, "text-color", "#2a2e33");
      map.setPaintProperty(layer.id, "text-halo-color", "rgba(255,255,255,0.9)");
      map.setPaintProperty(layer.id, "text-halo-width", 1.5);
    } else if (layer.type === "line" && ROAD.test(layer.id)) {
      map.setPaintProperty(layer.id, "line-color", layer.id.endsWith("-case") ? "#b9bdc2" : "#d2d5d9");
    }
  }
  return firstLabel;
}

/**
 * Where the store delivers most: a heat map of the delivered addresses (rounded to about 100 m by
 * the server). The map is made once per page visit (Mapbox bills each new map); a new period only
 * swaps the points and refits the view.
 */
export function HeatMap({ spots }: { spots: Spot[] }) {
  const token = publicMapToken(process.env.NEXT_PUBLIC_MAPBOX_MAP_TOKEN);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapboxMap | null>(null);
  const ready = useRef(false);
  const latest = useRef(spots);
  const [failed, setFailed] = useState(!token);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !container.current) return;
      const bounds = pointsBounds(latest.current);
      let created: MapboxMap;
      try {
        created = new mapboxgl.Map({
          container: container.current, accessToken: token, style: "mapbox://styles/mapbox/light-v11",
          ...(bounds ? { bounds, fitBoundsOptions: FIT } : { center: [-46.633, -23.55], zoom: 11 }),
          cooperativeGestures: true, dragRotate: false, pitchWithRotate: false, touchPitch: false,
          performanceMetricsCollection: false, locale: MAP_LOCALE,
        });
      } catch { setFailed(true); return; }
      created.touchZoomRotate.disableRotation();
      created.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
      created.on("error", () => { if (!ready.current) setFailed(true); });
      created.on("load", () => {
        const labels = sharpenBase(created);
        created.addSource("deliveries", { type: "geojson", data: geojson(latest.current) });
        created.addLayer({
          id: "deliveries-heat", type: "heatmap", source: "deliveries",
          paint: {
            // A spot with more deliveries weighs more; past 10 it is as hot as it gets. A single
            // delivery still shows as a clear green on the streets.
            "heatmap-weight": ["interpolate", ["linear"], ["get", "deliveries"], 1, 0.5, 10, 1],
            "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 15, 2],
            "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 10, 14, 15, 32],
            "heatmap-opacity": 0.9,
            "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"],
              0, "rgba(29,102,64,0)", 0.2, "#b9dfc6", 0.45, "#5fae7c", 0.7, "#f2b33d", 1, "#d9480f"],
          },
        }, labels);
        ready.current = true;
        // The period may have changed while the map was loading.
        const now = pointsBounds(latest.current);
        if (now) created.fitBounds(now, { ...FIT, duration: 0 });
      });
      map.current = created;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      ready.current = false;
    };
  }, [token]);

  // Another period: new points, and the view fits them.
  useEffect(() => {
    latest.current = spots;
    const current = map.current;
    if (!current || !ready.current) return;
    (current.getSource("deliveries") as GeoJSONSource | undefined)?.setData(geojson(spots));
    const bounds = pointsBounds(spots);
    if (bounds) current.fitBounds(bounds, { ...FIT, duration: 0 });
  }, [spots]);

  return failed
    ? <p className="reports-map-off">Mapa indisponível no momento.</p>
    : <div ref={container} className="reports-map-canvas" role="region"
        aria-label="Mapa de calor das entregas: quanto mais quente a cor, mais entregas naquela região" />;
}
