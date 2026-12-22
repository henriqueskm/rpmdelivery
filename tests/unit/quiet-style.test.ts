import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { QUIET_GREENS, quietGreens } from "../../features/operations/map/quiet-style.ts";

// Mapbox's own reader of styles, so a wrong expression fails here and not on the store's screen.
const { expression } = createRequire(import.meta.url)("mapbox-gl/dist/style-spec/index.cjs");
const NUMBER = { type: "number", "property-type": "data-driven", expression: { interpolated: true, parameters: ["zoom", "feature"] } };
const opacity = (layer: string, zoom: number, kind: string): number => {
  const parsed = expression.createPropertyExpression(QUIET_GREENS[layer], NUMBER);
  assert.equal(parsed.result, "success");
  return parsed.value.evaluate({ zoom }, { type: 3, properties: { class: kind } });
};

test("mapa da loja: o verde fica suave e as outras áreas continuam como no Mapbox", () => {
  for (const zoom of [11, 13, 16]) {
    for (const green of ["park", "wood", "grass", "agriculture"]) assert.equal(opacity("landuse", zoom, green), 0.3);
    for (const other of ["school", "hospital", "industrial"]) assert.equal(opacity("landuse", zoom, other), 1);
  }
  assert.ok(opacity("landcover", 10, "wood") < 0.15);
  assert.equal(opacity("landcover", 12, "wood"), 0);
});

test("estilo sem as camadas verdes fica como veio", () => {
  const changed: string[] = [];
  const map = (layers: string[]) => ({ getLayer: (id: string) => layers.includes(id) ? { id } : undefined,
    setPaintProperty: (id: string) => { changed.push(id); } }) as unknown as Parameters<typeof quietGreens>[0];
  quietGreens(map(["water"]));
  assert.deepEqual(changed, []);
  quietGreens(map(["land", "landuse", "water"]));
  assert.deepEqual(changed, ["landuse"]);
});
