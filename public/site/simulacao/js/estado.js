import { MIN } from "./util.js";
import { C, trajeto } from "./ruas.js";

/* ---------- dados de exemplo ---------- */
// Rotas ficam nos azuis; laranja da marca é só da montagem; verde, laranja e vermelho são só do prazo.
export const CORES = ["#234f8c", "#1b87c9", "#0b7285", "#5b7fa8", "#123a5e"];
export const PARADA = "#56635c"; // rota montada que ainda não saiu
export let S;
export function comecar() {
  const agora = Date.now();
  let ref = 1048;
  const P = C.pontos;
  const pedido = (pt, cliente, obs, haMin, n = ref--) => ({
    id: "p" + n,
    ref: n,
    cliente,
    obs,
    rua: `${pt[2]}, ${40 + ((n * 37) % 460)}`,
    bairro: pt[3],
    xy: pt.slice(0, 2),
    em: agora - haMin * MIN,
    estado: "espera",
    pago: n % 3 ? "Pago no app" : "Receber na entrega: R$ " + (38 + (n % 40)) + ",90",
  });
  const nomes = [
    ["Mariana Costa", "Portaria recebe. Interfone 12.", 6],
    ["Pedro Almeida", "Sem cebola. Conferir embalagem.", 53],
    ["Beatriz Santos", "", 68],
    ["Lucas Ferreira", "", 18],
    ["Ana Ribeiro", "", 22],
    ["Rafael Lima", "Entregar na recepção.", 26],
    ["Sofia Martins", "", 52],
    ["Gustavo Teles", "Casa dos fundos.", 12],
    ["Helena Prado", "", 31],
    ["Igor Nascimento", "", 9],
    ["Larissa Moura", "Troco para R$ 100.", 35],
    ["Otávio Reis", "", 14],
    ["Paula Freitas", "", 4],
    ["Renato Dias", "Cachorro no portão.", 28],
  ];
  const espera = nomes.map((n, i) => pedido(P.espera[i], ...n));
  const mais = (lista, gente) => lista.map((pt, i) => pedido(pt, gente[i], "", 24 + i * 5));
  const r41 = mais(P.r41, ["Juliana Alves", "Felipe Barros", "Carla Nunes"]),
    r40 = mais(P.r40, ["Bruno Dias", "Tiago Melo"]);
  const r43 = mais(P.r43, ["Vera Campos", "Caio Duarte", "Nina Lopes"]),
    r42 = mais(P.r42, ["Camila Rocha", "André Mendes"]);
  S = {
    filtros: { espera: true, montagem: true, rotas: true },
    aba: null,
    antes: null,
    foco: null,
    sel: [],
    moto: null,
    busca: "",
    previsto: null, // trajeto da rota em montagem
    guia: 1, // passo da visita guiada; 0 depois de fechada
    agoraNao: false,
    pedidos: [...espera, ...r41, ...r40, ...r43, ...r42],
    prox: 1049,
    proxRota: 44,
    novos: 0,
    motos: [
      ["joao", "João Martins", 18],
      ["livia", "Lívia Oliveira", 9],
      ["bianca", "Bianca Souza", 3],
      ["marcos", "Marcos Pereira"],
      ["rafa", "Rafa Santos"],
      ["diego", "Diego Rocha"],
      ["caua", "Cauã Ribeiro"],
      ["ana", "Ana Lima"],
    ].map(([id, nome, livre]) => ({
      id,
      nome,
      desde: agora - (livre || 0) * MIN,
      fila: livre !== undefined,
      pendente: id === "ana",
    })),
    rotas: [],
  };
  const rota = (n, moto, ps, extra) => {
    ps.forEach(p => (p.estado = "rota"));
    const r = {
      id: "r" + n,
      nome: "R-" + n,
      moto,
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
      ...extra,
    };
    S.rotas.push(r);
    return r;
  };
  rota(42, "marcos", r42, { liberada: true, espera: 12 }); // sai sozinho logo no começo
  const a = rota(41, "rafa", r41, { estado: "rua", feito: 1 });
  a.d = a.marcos[1];
  r41[0].estado = "entregue";
  r41[1].estado = "falha";
  const b = rota(43, "caua", r43, { estado: "rua" });
  b.d = b.marcos[0] * 0.55;
  const c = rota(40, "diego", r40, { estado: "volta", feito: 2 });
  c.d = c.marcos[1] + (c.total - c.marcos[1]) * 0.25;
  r40.forEach(p => (p.estado = "entregue"));
}
export const P = id => S.pedidos.find(p => p.id === id),
  M = id => S.motos.find(m => m.id === id),
  R = id => S.rotas.find(r => r.id === id);
export const primeiro = m => m.nome.split(" ")[0];
export const rotaDe = m => S.rotas.find(r => r.moto === m.id && r.estado !== "fim");
export const esperando = () => S.pedidos.filter(p => p.estado === "espera");
export const fila = () => S.motos.filter(m => m.fila && !m.pendente && !rotaDe(m)).sort((a, b) => a.desde - b.desde);
export const naRua = () => S.rotas.filter(r => r.estado === "rua" || r.estado === "volta");
export const motoEscolhido = () => {
  const f = fila();
  return f.find(m => m.id === S.moto) || f[0];
};
export function prazo(p) {
  const resta = Math.ceil((p.em + 60 * MIN - Date.now()) / MIN);
  // Os mesmos limites do painel (features/operations/deadlines.ts).
  const [tom, texto] =
    resta <= 0
      ? ["tarde", "Vencido"]
      : resta <= 5
        ? ["tarde", "Crítico"]
        : resta <= 10
          ? ["laranja", "Próximo"]
          : ["verde", "Restam"];
  return {
    tom,
    txt: tom === "verde" ? `${texto} ${resta}m` : `${texto} · ${Math.abs(resta)}m`,
    pct: Math.max(0, Math.min(100, (resta / 60) * 100)),
  };
}
