import { calmo } from "./util.js";
import { grau, noTrajeto } from "./ruas.js";
import { M, P, S, comecar, primeiro } from "./estado.js";
import { linhas, verTudo } from "./mapa.js";
import { avisar, desenhar } from "./telas.js";

/* ---------- os motoboys andam (cerca de 3 vezes mais rápido que na rua, para dar para ver) ---------- */
let antes = performance.now(),
  somaLinha = 0;
function andar(t) {
  const dt = Math.min(1, (t - antes) / 1000);
  antes = t;
  let mudou = false;
  for (const r of S.rotas) {
    if (r.estado === "fim" || (r.estado === "preparo" && !r.liberada)) continue;
    if (r.espera > 0) {
      r.espera -= dt;
      if (r.espera > 0) continue;
      mudou = true;
      if (r.estado === "preparo") {
        r.estado = "rua";
        avisar(`${primeiro(M(r.moto))} saiu com a ${r.nome}`);
        continue;
      }
      const p = P(r.ps[r.feito]);
      p.estado = "entregue";
      r.feito++;
      avisar(`#${p.ref} entregue por ${primeiro(M(r.moto))}`);
      if (r.feito === r.ps.length) r.estado = "volta";
      continue;
    }
    if (r.estado === "rua" && P(r.ps[r.feito]).estado === "falha") continue;
    const alvo = r.estado === "volta" ? r.total : r.marcos[r.feito];
    r.d = Math.min(alvo, r.d + 20 * dt);
    if (r.d >= alvo) {
      if (r.estado === "volta") {
        const m = M(r.moto);
        r.estado = "fim";
        m.fila = true;
        m.desde = Date.now();
        if (S.foco === r.id) S.foco = null;
        avisar(`${primeiro(m)} voltou e entrou na fila`);
        mudou = true;
      } else r.espera = 6;
    }
    if (r.marca && S.filtros.rotas) r.marca.setLngLat(grau(noTrajeto(r.linha, r.d).p));
  }
  somaLinha += dt;
  if (mudou) desenhar();
  else if (somaLinha > 0.4) {
    somaLinha = 0;
    linhas();
  }
}
const passo = t => {
  andar(t);
  requestAnimationFrame(passo);
};
comecar();
desenhar();
verTudo(0);
if (calmo) setInterval(() => andar(performance.now()), 1000);
else requestAnimationFrame(passo);
setInterval(() => {
  if (!document.activeElement?.matches("select")) desenhar();
}, 10000);
addEventListener("resize", () => desenhar());
