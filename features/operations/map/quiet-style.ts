import type { ExpressionSpecification, Map as MapboxMap } from "mapbox-gl";

/** The land Mapbox Streets paints green, by its class. */
const GREENS = ["wood", "scrub", "grass", "agriculture", "park", "pitch", "cemetery"];
const QUIET = 0.3;

/**
 * Opacity of the Streets v12 layers with green areas, close up: the store reads streets, names and its own
 * pins. The other areas (schools, hospitals, industry) stay as they are.
 */
export const QUIET_GREENS: Record<string, ExpressionSpecification> = {
  // Its own values, with the greens at a third from zoom 10 on.
  landuse: ["interpolate", ["linear"], ["zoom"],
    8, ["match", ["get", "class"], "residential", 0.8, 0.2],
    10, ["match", ["get", "class"], GREENS, QUIET, "residential", 0, 1]],
  // Woods and fields seen from far: gone at zoom 12, when the areas above take over.
  landcover: ["interpolate", ["linear"], ["zoom"], 9, ["match", ["get", "class"], "crop", 0, 0.14], 12, 0],
  "national-park": ["interpolate", ["linear"], ["zoom"], 5, 0, 6, 0.2, 12, 0.1],
};

/** Softens the green of the map. A style without these layers is left as it came. */
export function quietGreens(map: Pick<MapboxMap, "getLayer" | "setPaintProperty">) {
  for (const [layer, opacity] of Object.entries(QUIET_GREENS))
    if (map.getLayer(layer)) map.setPaintProperty(layer, "fill-opacity", opacity);
}
