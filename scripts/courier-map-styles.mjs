// Writes the two map styles of the courier's still map (route-map), to be uploaded in Mapbox Studio:
//   node scripts/courier-map-styles.mjs   →   supabase/map-styles/rpm-motoboy-{escuro,claro}.json
// The streets and their names come first; green areas and water only give the shape of the city.
// See docs/courier-route-map.md.
import { mkdirSync, writeFileSync } from "node:fs";

const THEMES = {
  escuro: {
    name: "RPM Motoboy escuro",
    land: "#1a1f1d", green: "#1c2822", water: "#182a34", building: "#212725",
    // From the narrowest street to the highway: the wider, the brighter.
    casing: "#0e1210", pathCasing: "#0e1210", path: "#3d4742", street: "#606d66", collector: "#7c8a83", avenue: "#95a39c", highway: "#c79a58",
    highwayCasing: "#0e1210",
    streetName: "#f3f6f4", placeName: "#c3d0c9", cityName: "#ffffff", halo: "#0c100e",
  },
  claro: {
    name: "RPM Motoboy claro",
    land: "#ebeae5", green: "#dfe6d8", water: "#cbdce4", building: "#e0ded7",
    casing: "#a5a49b", pathCasing: "#c6c4bb", path: "#f7f6f2", street: "#ffffff", collector: "#ffffff", avenue: "#fff0c2", highway: "#f5ab5c",
    highwayCasing: "#b9772c",
    streetName: "#141a17", placeName: "#34423b", cityName: "#0b0f0d", halo: "#ffffff",
  },
};

const FONT = { medium: ["DIN Pro Medium", "Arial Unicode MS Regular"], bold: ["DIN Pro Bold", "Arial Unicode MS Bold"] };
const HIGHWAY = ["motorway", "trunk"];
const AVENUE = ["primary", "motorway_link", "trunk_link"];
const COLLECTOR = ["secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"];
const STREET = ["street", "street_limited"];
const PATH = ["service", "track"];
const ROADS = [...HIGHWAY, ...AVENUE, ...COLLECTOR, ...STREET];
const GREEN = ["park", "wood", "scrub", "grass", "pitch", "cemetery", "agriculture"];

const byClass = (...pairs) => ["match", ["get", "class"], ...pairs];
const any = (classes) => ["match", ["get", "class"], classes, true, false];
const byZoom = (...stops) => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops];
const widths = (highway, avenue, collector, street, path, extra = 0) =>
  byClass(HIGHWAY, highway + extra, AVENUE, avenue + extra, COLLECTOR, collector + extra, STREET, street + extra, path + extra);
/** Width of each street by zoom, plus what the casing shows on its sides. */
const roadWidth = (extra = [0, 0, 0]) => byZoom(
  11, widths(2.2, 1.6, 1.2, 0.5, 0, extra[0]),
  13, widths(4, 3.2, 2.4, 1.1, 0.4, extra[0]),
  15, widths(9, 8, 7, 5, 2, extra[1]),
  18, widths(30, 27, 25, 21, 9, extra[2]));

function style(theme) {
  const roads = (id, classes, minzoom, extra) => ({
    id, type: "line", source: "composite", "source-layer": "road", minzoom,
    filter: ["all", ["==", ["geometry-type"], "LineString"], any(classes)],
    layout: { "line-cap": "round", "line-join": "round",
      "line-sort-key": byClass(HIGHWAY, 4, AVENUE, 3, COLLECTOR, 2, 1) },
    ...extra,
  });
  const names = (id, classes, minzoom, size) => ({
    id, type: "symbol", source: "composite", "source-layer": "road", minzoom,
    filter: ["all", ["==", ["geometry-type"], "LineString"], ["has", "name"], any(classes)],
    layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-field": ["get", "name"], "text-font": FONT.medium,
      "text-size": size, "text-letter-spacing": 0.01, "text-padding": 2, "text-max-angle": 32 },
    paint: { "text-color": theme.streetName, "text-halo-color": theme.halo, "text-halo-width": 1.7 },
  });
  const places = (id, classes, { minzoom = 0, maxzoom = 24, layout, color }) => ({
    id, type: "symbol", source: "composite", "source-layer": "place_label", minzoom, maxzoom, filter: any(classes),
    layout: { "text-field": ["get", "name"], "text-max-width": 8, "text-padding": 4, "symbol-sort-key": ["get", "symbolrank"], ...layout },
    paint: { "text-color": color, "text-halo-color": theme.halo, "text-halo-width": 1.6 },
  });
  const casing = (color) => ({ "line-width": roadWidth([1.1, 2, 2.4]), "line-color": color });
  return {
    version: 8,
    name: theme.name,
    center: [-46.8389, -23.0056], zoom: 13,
    sources: { composite: { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" } },
    glyphs: "mapbox://fonts/mapbox/{fontstack}/{range}.pbf",
    layers: [
      { id: "land", type: "background", paint: { "background-color": theme.land } },
      { id: "green", type: "fill", source: "composite", "source-layer": "landuse", minzoom: 10, filter: any(GREEN),
        paint: { "fill-color": theme.green, "fill-antialias": false } },
      { id: "waterway", type: "line", source: "composite", "source-layer": "waterway", minzoom: 10,
        paint: { "line-color": theme.water, "line-width": byZoom(11, 0.6, 14, 1.6, 18, 6) } },
      { id: "water", type: "fill", source: "composite", "source-layer": "water", paint: { "fill-color": theme.water } },
      { id: "building", type: "fill", source: "composite", "source-layer": "building", minzoom: 15,
        filter: ["!=", ["get", "underground"], "true"], paint: { "fill-color": theme.building } },
      // Driveways and parking lots would only be noise over the whole route.
      roads("path-casing", PATH, 14, { paint: casing(theme.pathCasing) }),
      roads("path", PATH, 14, { paint: { "line-width": roadWidth(), "line-color": theme.path } }),
      roads("road-casing", ROADS, 10, { paint: casing(byClass(HIGHWAY, theme.highwayCasing, theme.casing)) }),
      roads("road", ROADS, 10, { paint: { "line-width": roadWidth(),
        "line-color": byClass(HIGHWAY, theme.highway, AVENUE, theme.avenue, COLLECTOR, theme.collector, theme.street) } }),
      names("street-name", [...STREET, ...PATH], 14, byZoom(14, 11.5, 16, 14.5, 18, 17)),
      names("avenue-name", [...AVENUE, ...COLLECTOR], 12.5, byZoom(12, 12, 16, 15.5, 18, 18)),
      names("highway-name", HIGHWAY, 11, byZoom(11, 12, 16, 16)),
      places("neighborhood", ["settlement_subdivision"], { minzoom: 11.5, maxzoom: 16, color: theme.placeName,
        layout: { "text-font": FONT.medium, "text-size": byZoom(12, 11.5, 15, 14.5), "text-transform": "uppercase", "text-letter-spacing": 0.06 } }),
      places("city", ["settlement"], { maxzoom: 14.5, color: theme.cityName,
        layout: { "text-font": FONT.bold, "text-size": byZoom(9, 14, 13, 19) } }),
    ],
  };
}

const folder = new URL("../supabase/map-styles/", import.meta.url);
mkdirSync(folder, { recursive: true });
for (const [id, theme] of Object.entries(THEMES))
  writeFileSync(new URL(`rpm-motoboy-${id}.json`, folder), `${JSON.stringify(style(theme), null, 1)}\n`);
