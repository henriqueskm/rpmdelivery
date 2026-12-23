export const C = window.CIDADE;
/* ---------- a cidade: ruas viram desenho e também caminhos ---------- */
const lng = x => x / 1e5 - 46.9,
  lat = y => y / 1e5 - 23.1;
export const soltar = (a, i = 0) => {
  const r = [];
  let x = 0,
    y = 0;
  for (; i < a.length; i += 2) r.push([(x += a[i]), (y += a[i + 1])]);
  return r;
};
export const grau = p => [lng(p[0]), lat(p[1])];
export const metros = (a, b) => Math.hypot((a[0] - b[0]) * 1.0246, (a[1] - b[1]) * 1.1132);
const nos = new Map(),
  pontos = [],
  viz = [];
const no = p => {
  const k = p[0] * 1e5 + p[1];
  let i = nos.get(k);
  if (i === undefined) {
    nos.set(k, (i = pontos.length));
    pontos.push(p);
    viz.push([]);
  }
  return i;
};
const PESO = [1, 0.8, 0.9, 1, 1.25, 2]; // avenidas são preferidas às ruas pequenas
export const ruas = C.roads.map(r => {
  const ps = soltar(r, 2);
  if (r[0] < 6)
    for (let i = 1; i < ps.length; i++) {
      const a = no(ps[i - 1]),
        b = no(ps[i]),
        d = metros(ps[i - 1], ps[i]) * PESO[r[0]];
      viz[a].push(b, d);
      viz[b].push(a, d);
    }
  return {
    type: "Feature",
    properties: { k: r[0], n: C.names[r[1]] },
    geometry: { type: "LineString", coordinates: ps.map(grau) },
  };
});
const arvores = new Map();
function arvore(o) {
  // Dijkstra a partir de um ponto, guardado para reuso
  if (arvores.has(o)) return arvores.get(o);
  const d = new Float64Array(pontos.length).fill(Infinity),
    ant = new Int32Array(pontos.length).fill(-1),
    h = [[0, o]];
  d[o] = 0;
  while (h.length) {
    const [v, n] = h[0],
      u = h.pop();
    if (h.length) {
      let i = 0;
      h[0] = u;
      for (;;) {
        let m = 2 * i + 1;
        if (m >= h.length) break;
        if (m + 1 < h.length && h[m + 1][0] < h[m][0]) m++;
        if (h[m][0] >= h[i][0]) break;
        [h[m], h[i]] = [h[i], h[m]];
        i = m;
      }
    }
    if (v > d[n]) continue;
    for (let j = 0; j < viz[n].length; j += 2) {
      const w = viz[n][j],
        x = v + viz[n][j + 1];
      if (x < d[w]) {
        d[w] = x;
        ant[w] = n;
        let i = h.push([x, w]) - 1;
        while (i) {
          const p = (i - 1) >> 1;
          if (h[p][0] <= h[i][0]) break;
          [h[p], h[i]] = [h[i], h[p]];
          i = p;
        }
      }
    }
  }
  arvores.set(o, ant);
  return ant;
}
function caminho(a, b) {
  const t = arvore(no(a)),
    r = [];
  for (let n = no(b); n !== -1; n = t[n]) r.push(pontos[n]);
  return r.reverse();
}
const comprimento = ps => ps.reduce((s, p, i) => (i ? s + metros(ps[i - 1], p) : 0), 0);
export function trajeto(paradas, volta = false) {
  const todos = [LOJA, ...paradas, ...(volta ? [LOJA] : [])],
    linha = [],
    marcos = [];
  let total = 0;
  for (let i = 1; i < todos.length; i++) {
    const c = caminho(todos[i - 1], todos[i]);
    total += comprimento(c);
    marcos.push(total);
    linha.push(...(i > 1 ? c.slice(1) : c));
  }
  return { linha, marcos, total };
}
export function noTrajeto(linha, d) {
  // posição a d metros da saída
  for (let i = 1; i < linha.length; i++) {
    const m = metros(linha[i - 1], linha[i]);
    if (d <= m && m) {
      const f = d / m,
        a = linha[i - 1],
        b = linha[i];
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], i };
    }
    d -= m;
  }
  return { p: linha[linha.length - 1], i: linha.length };
}
export const LOJA = C.loja.slice(0, 2);
export const minutos = (m, paradas) => Math.max(1, Math.round((m / 1000 / 24) * 60 + paradas * 3));
export const km = m => (m / 1000).toFixed(1).replace(".", ",") + " km";
