import { $, calmo, celular } from "./util.js";
import { C, LOJA, grau, noTrajeto, ruas, soltar } from "./ruas.js";
import { P, PARADA, R, S, esperando } from "./estado.js";
import { fecharFicha } from "./pinos.js";

/* ---------- mapa ---------- */
const col = f => ({ type: "geojson", data: { type: "FeatureCollection", features: f } });
const area = a => ({
  type: "Feature",
  properties: {},
  geometry: { type: "Polygon", coordinates: [soltar(a).map(grau)] },
});
const z = (...v) => ["interpolate", ["exponential", 1.5], ["zoom"], ...v];
const larg = (f, m = 0) =>
  z(
    12,
    ["match", ["get", "k"], 0, 3 * f + m, 1, 2.4 * f + m, 2, 1.8 * f + m, 3, 1.3 * f + m, 0.7 * f + m],
    15,
    ["match", ["get", "k"], 0, 10 * f + m, 1, 9 * f + m, 2, 8 * f + m, 3, 7 * f + m, 4, 5 * f + m, 5, 2.5 * f + m, 1],
    18,
    ["match", ["get", "k"], 0, 30 * f + m, 1, 28 * f + m, 2, 26 * f + m, 3, 24 * f + m, 4, 20 * f + m, 5, 9 * f + m, 3],
  );
const redondo = { "line-cap": "round", "line-join": "round" };
const nomeRua = (id, ks, minzoom, tam) => ({
  id,
  type: "symbol",
  source: "ruas",
  minzoom,
  filter: ["in", ["get", "k"], ["literal", ks]],
  layout: {
    "symbol-placement": "line",
    "text-field": ["get", "n"],
    "text-font": ["Geist"],
    "text-size": tam,
    "symbol-spacing": 320,
  },
  paint: { "text-color": "#59645c", "text-halo-color": "#fff", "text-halo-width": 1.5 },
});
const linhaRota = (id, filtro, extra) => ({
  id,
  type: "line",
  source: "rotas",
  filter: filtro,
  layout: redondo,
  paint: { "line-color": ["get", "cor"], "line-width": z(12, 4, 16, 8), "line-opacity": ["get", "op"], ...extra },
});
export const mapa = new maplibregl.Map({
  container: "mapa",
  center: grau(LOJA),
  zoom: 13.4,
  minZoom: 11.5,
  maxZoom: 18,
  attributionControl: false,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  maxBounds: [
    [-46.96, -23.12],
    [-46.72, -22.89],
  ],
  style: {
    version: 8,
    sources: {
      ruas: col(ruas),
      verde: col(C.green.map(area)),
      predio: col(C.ind.map(area)),
      agua: col(C.water.map(area)),
      rios: col(
        C.rivers.map(a => ({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: soltar(a).map(grau) },
        })),
      ),
      bairros: col(
        C.bairros.map(b => ({
          type: "Feature",
          properties: { n: b[0] },
          geometry: { type: "Point", coordinates: grau([b[1], b[2]]) },
        })),
      ),
      rotas: col([]),
    },
    layers: [
      { id: "fundo", type: "background", paint: { "background-color": "#efede6" } },
      { id: "predio", type: "fill", source: "predio", paint: { "fill-color": "#e6e2d8" } },
      { id: "verde", type: "fill", source: "verde", paint: { "fill-color": "#e4ebd8" } },
      { id: "agua", type: "fill", source: "agua", paint: { "fill-color": "#a5d3ec" } },
      { id: "rios", type: "line", source: "rios", paint: { "line-color": "#a5d3ec", "line-width": z(12, 1.5, 16, 7) } },
      {
        id: "borda",
        type: "line",
        source: "ruas",
        layout: redondo,
        paint: { "line-color": ["match", ["get", "k"], [0, 1], "#e3b36a", "#d6d2c6"], "line-width": larg(1, 1.6) },
      },
      {
        id: "ruas",
        type: "line",
        source: "ruas",
        layout: { ...redondo, "line-sort-key": ["-", 9, ["get", "k"]] },
        paint: {
          "line-color": ["match", ["get", "k"], 0, "#fbc76f", 1, "#fddb95", 2, "#fff0c4", "#ffffff"],
          "line-width": larg(1),
        },
      },
      linhaRota("rota-feita", ["==", ["get", "t"], "feita"], { "line-width": z(12, 2.5, 16, 5) }),
      linhaRota("rota-branca", ["!=", ["get", "t"], "feita"], {
        "line-color": "#fff",
        "line-width": z(12, 7.5, 16, 13),
      }),
      linhaRota("rota", ["==", ["get", "t"], "falta"], {}),
      linhaRota("rota-traco", ["==", ["get", "t"], "traco"], { "line-dasharray": [1.2, 1.6] }),
      nomeRua("nomes", [0, 1, 2, 3], 13.6, 12),
      nomeRua("nomes-ruas", [4], 15, 12),
      {
        id: "bairros",
        type: "symbol",
        source: "bairros",
        maxzoom: 15.5,
        layout: { "text-field": ["get", "n"], "text-font": ["Geist"], "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": "#6b746c", "text-halo-color": "#f7f5ef", "text-halo-width": 1.8 },
      },
    ],
  },
});
mapa.touchZoomRotate.disableRotation();
mapa.on("load", () => {
  $("carregando").hidden = true;
  pronto = true;
  linhas();
});
let pronto = false;

export function linhas() {
  if (!pronto) return;
  const f = [],
    risco = (ps, t, cor, op) =>
      ps.length > 1 &&
      f.push({
        type: "Feature",
        properties: { t, cor, op },
        geometry: { type: "LineString", coordinates: ps.map(grau) },
      });
  if (S.filtros.rotas)
    for (const r of S.rotas) {
      if (r.estado === "fim") continue;
      const op = S.foco && S.foco !== r.id ? 0.15 : 1;
      if (r.estado === "preparo") {
        risco(
          r.linha.slice(0, noTrajeto(r.linha, r.marcos[r.ps.length - 1]).i + 1),
          "traco",
          PARADA,
          S.foco === r.id ? 1 : 0.55 * op,
        );
        continue;
      }
      const { p, i } = noTrajeto(r.linha, r.d),
        fim = r.estado === "volta" ? r.linha.length : noTrajeto(r.linha, r.marcos[r.ps.length - 1]).i;
      if (S.foco === r.id) risco([...r.linha.slice(0, i), p], "feita", "#7d8b81", 0.8);
      risco(
        [p, ...r.linha.slice(i, fim + (r.estado === "volta" ? 0 : 1))],
        r.estado === "volta" ? "traco" : "falta",
        r.cor,
        op,
      );
    }
  if (S.filtros.montagem && S.previsto) risco(S.previsto.linha, "falta", "#bd401b", S.foco ? 0.15 : 1);
  mapa.getSource("rotas").setData({ type: "FeatureCollection", features: f });
}
export function enquadrar(xys, dur = 600) {
  if (!xys.length) return;
  const b = new maplibregl.LngLatBounds();
  [LOJA, ...xys].forEach(p => b.extend(grau(p)));
  const cel = celular(),
    aberta = !!S.aba;
  const pad = cel
    ? { top: aberta ? 205 : 245, left: 58, right: 58, bottom: aberta ? innerHeight * 0.44 + 72 : 175 }
    : { top: S.guia ? 215 : 130, left: aberta ? 540 : 150, right: 110, bottom: 140 };
  if (pad.left + pad.right > innerWidth - 120) pad.left = innerWidth - pad.right - 120;
  if (pad.top + pad.bottom > innerHeight - 90) pad.top = Math.max(60, innerHeight - pad.bottom - 90);
  mapa.fitBounds(b, { padding: pad, maxZoom: 15.5, duration: calmo ? 0 : dur });
}
export function verTudo(dur) {
  const xs = [];
  if (S.foco) xs.push(...R(S.foco).ps.map(i => P(i).xy), noTrajeto(R(S.foco).linha, R(S.foco).d).p);
  else {
    if (S.filtros.espera) xs.push(...esperando().map(p => p.xy));
    else if (S.filtros.montagem) xs.push(...S.sel.map(i => P(i).xy));
    if (S.filtros.rotas) S.rotas.filter(r => r.estado !== "fim").forEach(r => xs.push(...r.ps.map(i => P(i).xy)));
  }
  enquadrar(xs.length ? xs : esperando().map(p => p.xy), dur);
}

mapa.on("movestart", fecharFicha);
mapa.on("click", () => {
  fecharFicha();
  $("menu").hidden = true;
});
