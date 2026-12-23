import { $ } from "./util.js";
import { C, grau, metros, trajeto } from "./ruas.js";
import { CORES, M, P, R, S, comecar, esperando, motoEscolhido, primeiro } from "./estado.js";
import { enquadrar, mapa, verTudo } from "./mapa.js";
import { fecharFicha, marcas } from "./pinos.js";
import { avisar, desenhar, gaveta } from "./telas.js";
import { avancar } from "./guia.js";

/* ---------- ações ---------- */
export function alternar(id) {
  const tem = S.sel.includes(id);
  S.sel = tem ? S.sel.filter(i => i !== id) : [...S.sel, id];
  if (!tem) {
    S.filtros.montagem = true;
    if (S.antes) S.antes.montagem = true;
  }
  if (S.sel.length) avancar(1);
  S.foco = null;
  fecharFicha();
  desenhar();
}
// Aba aberta: o mapa mostra só o que é dela. Ao fechar, voltam os filtros que estavam ligados.
// Na montagem os pedidos esperando continuam à vista, porque é neles que se clica para montar.
const DA_ABA = { pedidos: ["espera"], montagem: ["espera", "montagem"], rotas: ["rotas"], motoboys: ["rotas"] };
function trocarAba(aba) {
  if (aba === S.aba) return;
  if (aba) {
    S.antes ||= { ...S.filtros };
    for (const f in S.filtros) S.filtros[f] = DA_ABA[aba].includes(f);
    if (aba === "pedidos" && S.sel.length) S.filtros.montagem = true;
  } else {
    S.filtros = S.antes || S.filtros;
    S.antes = null;
  }
  S.aba = aba;
}
/** Liga um filtro por causa de uma ação. Com uma aba aberta, só vale quando ela fechar. */
const ligar = f => ((S.antes || S.filtros)[f] = true);
function abrir(aba) {
  trocarAba(S.aba === aba ? null : aba);
  S.foco = null;
  fecharFicha();
  desenhar();
  verTudo(500);
}
export function focar(id) {
  S.foco = S.foco === id ? null : id;
  avancar(4);
  if (S.foco) {
    trocarAba("rotas");
    S.filtros.rotas = true;
  }
  fecharFicha();
  desenhar();
  verTudo();
  if (S.foco) requestAnimationFrame(() => document.querySelector(".rota.foco")?.scrollIntoView({ block: "nearest" }));
}
const permutar = a =>
  a.length < 2 ? [a] : a.flatMap((x, i) => permutar([...a.slice(0, i), ...a.slice(i + 1)]).map(r => [x, ...r]));
function sugerir() {
  // o mais atrasado e os três mais perto dele, na ordem de menor distância
  const l = esperando().sort((a, b) => a.em - b.em),
    base = l[0];
  if (!base) return;
  const grupo = [
    base,
    ...l
      .slice(1)
      .sort((a, b) => metros(a.xy, base.xy) - metros(b.xy, base.xy))
      .slice(0, 3),
  ];
  S.sel = permutar(grupo)
    .map(o => [trajeto(o.map(p => p.xy)).total, o])
    .sort((a, b) => a[0] - b[0])[0][1]
    .map(p => p.id);
  S.filtros.montagem = true;
  avancar(1);
  desenhar();
  enquadrar(S.sel.map(i => P(i).xy));
  if (!S.guia) avisar(`Sugestão: o pedido mais atrasado e os mais perto dele`);
}
const ACOES = {
  filtro: b => {
    const f = b.dataset.f;
    S.filtros[f] = !S.filtros[f];
    if (f === "rotas" && !S.filtros.rotas) S.foco = null;
    desenhar();
  },
  aba: b => abrir(b.dataset.aba),
  fechar: () => {
    const a = S.aba;
    abrir(a);
    document.querySelector(`[data-aba="${a}"]`).focus();
  },
  alternar: b => alternar(b.dataset.id),
  limpar: () => {
    S.sel = [];
    desenhar();
  },
  sugerir,
  agoraNao: () => {
    S.agoraNao = true;
    desenhar();
  },
  fecharGuia: () => {
    S.guia = 0;
    desenhar();
  },
  focar: b => focar(b.dataset.id),
  mover: b => {
    const i = +b.dataset.i,
      j = i + +b.dataset.n;
    [S.sel[i], S.sel[j]] = [S.sel[j], S.sel[i]];
    desenhar();
  },
  atribuir: () => {
    const m = motoEscolhido(),
      ps = S.sel.map(P);
    if (!m || !ps.length) return;
    ps.forEach(p => (p.estado = "rota"));
    const n = S.proxRota++;
    S.rotas.unshift({
      id: "r" + n,
      nome: "R-" + n,
      moto: m.id,
      ps: ps.map(p => p.id),
      estado: "preparo",
      liberada: false,
      feito: 0,
      d: 0,
      espera: 0,
      cor: CORES[(n + 1) % 5],
      ...trajeto(
        ps.map(p => p.xy),
        true,
      ),
    });
    S.sel = [];
    S.moto = null;
    ligar("rotas");
    avancar(2);
    desenhar();
    if (!S.guia) avisar(`R-${n} atribuída a ${m.nome}. Falta liberar a retirada.`);
  },
  liberar: b => {
    const r = R(b.dataset.id);
    r.liberada = true;
    r.espera = 5;
    avancar(3);
    desenhar();
    if (!S.aba) verTudo();
    avisar(`Retirada liberada. ${primeiro(M(r.moto))} inicia pelo app.`);
  },
  tentar: b => {
    const p = P(b.dataset.id);
    p.estado = "rota";
    S.rotas.find(r => r.ps.includes(p.id)).espera = 6;
    desenhar();
    avisar(`#${p.ref}: o motoboy vai tentar de novo`);
  },
  devolver: b => {
    const p = P(b.dataset.id),
      r = S.rotas.find(r => r.ps.includes(p.id));
    p.estado = "devolvido";
    r.feito++;
    if (r.feito === r.ps.length) r.estado = "volta";
    desenhar();
    avisar(`#${p.ref} volta para a loja`);
  },
  aprovar: b => {
    const m = M(b.dataset.id);
    m.pendente = false;
    m.fila = true;
    m.desde = Date.now();
    desenhar();
    avisar(`${primeiro(m)} entrou no fim da fila`);
  },
};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-a]");
  if (b && !b.disabled) ACOES[b.dataset.a](b);
  if (!$("menu").hidden && !e.target.closest("#menu, #loja")) {
    $("menu").hidden = true;
    $("loja").setAttribute("aria-expanded", false);
  }
});
document.addEventListener("change", e => {
  if (e.target.matches("[data-moto]")) {
    S.moto = e.target.value;
    desenhar();
  }
});
document.addEventListener("input", e => {
  if (e.target.id === "busca") {
    S.busca = e.target.value;
    gaveta();
  }
});
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!$("ficha").hidden) fecharFicha();
  else if (!$("menu").hidden) $("menu").hidden = true;
  else if (S.foco) focar(S.foco);
  else if (S.aba) ACOES.fechar();
});
document.addEventListener("mouseover", e => {
  const q = e.target.closest?.("[data-quente]")?.dataset.quente;
  marcas.forEach((k, id) => {
    if (k.el.classList.contains("pino")) k.el.classList.toggle("quente", id === q);
  });
});
$("loja").onclick = () => {
  const m = $("menu");
  m.hidden = !m.hidden;
  $("loja").setAttribute("aria-expanded", !m.hidden);
};
$("recomecar").onclick = () => {
  $("menu").hidden = true;
  comecar();
  desenhar();
  verTudo();
  avisar("Exemplo recomeçado");
};
$("ocorrencia").onclick = () => {
  const r = S.rotas.find(r => r.ps.some(i => P(i).estado === "falha"));
  if (r && S.foco !== r.id) focar(r.id);
};
$("tudo").onclick = () => {
  S.foco = null;
  desenhar();
  verTudo();
};
$("mais").onclick = () => mapa.zoomIn();
$("menos").onclick = () => mapa.zoomOut();
$("novo").onclick = () => {
  const pt = C.pontos.novos[S.novos];
  if (!pt) return avisar("Acabaram os pedidos de exemplo. Recomece pelo menu no canto.");
  const n = S.prox++,
    nome = ["Tânia Borges", "Marcelo Pires", "Aline Castro", "Davi Rocha", "Simone Leal", "Hugo Neves"][S.novos++];
  S.pedidos.push({
    id: "p" + n,
    ref: n,
    cliente: nome,
    obs: "",
    rua: `${pt[2]}, ${40 + ((n * 37) % 460)}`,
    bairro: pt[3],
    xy: pt.slice(0, 2),
    em: Date.now(),
    nasceu: Date.now(),
    estado: "espera",
    pago: "Pago no app",
  });
  ligar("espera");
  desenhar();
  avisar(`Pedido #${n} de exemplo chegou em ${pt[3]}`);
  if (!mapa.getBounds().contains(grau(pt))) verTudo();
};
