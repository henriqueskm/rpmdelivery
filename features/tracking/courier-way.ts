import type { GeoJSONSource, Map as MapboxMap } from "mapbox-gl";
import type { TrackingPoint } from "@/lib/tracking/view";

const SOURCE = "courier-way";

/** The streets still ahead of the courier, in the panel's look: blue with a white edge. The map must have loaded. */
export function drawWay(map: MapboxMap, line: TrackingPoint[] | null) {
  const data = { type: "FeatureCollection" as const, features: line ? [{ type: "Feature" as const, properties: {},
    geometry: { type: "LineString" as const, coordinates: line.map(point => [point.longitude, point.latitude]) } }] : [] };
  const source = map.getSource<GeoJSONSource>(SOURCE);
  if (source) { source.setData(data); return; }
  if (!line) return;
  map.addSource(SOURCE, { type: "geojson", data });
  const layer = { type: "line" as const, source: SOURCE, layout: { "line-cap": "round" as const, "line-join": "round" as const } };
  map.addLayer({ ...layer, id: "courier-way-edge", paint: { "line-color": "#fff", "line-width": 7.5, "line-opacity": 0.8 } });
  map.addLayer({ ...layer, id: "courier-way-line", paint: { "line-color": "#234f8c", "line-width": 4.5 } });
}
