import { $, MIN, esc, plural } from "./util.js";
import { km, minutos, trajeto } from "./ruas.js";
import { M, P, PARADA, R, S, esperando, fila, motoEscolhido, naRua, prazo, primeiro, rotaDe } from "./estado.js";
import { linhas } from "./mapa.js";
import { pinos } from "./pinos.js";
import { guia } from "./guia.js";

/* ---------- telas ---------- */
const IC = {
  pedidos: '<path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4"/>',
  montagem:
    '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h8a4 4 0 0 1 0 8H9a4 4 0 0 0 0 4h8"/>',
  rotas: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20"/>',
  motoboys: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3M8 21h8"/>',
};
const ABAS = [
  ["pedidos", "Pedidos", "espera"],
  ["montagem", "Montagem", "montagem"],
  ["rotas", "Rotas", "rotas"],
  ["motoboys", "Motoboys", null],
];
const FILTROS = [
  ["espera", "Aguardando despacho", "Aguardando"],
  ["montagem", "Montagem de rota", "Montagem"],
  ["rotas", "Acompanhar rotas", "Rotas"],
];
const seloHTML = p => {
  const t = prazo(p);
  return `<div class="prazo"><span class="trilho"><i style="width:${t.pct}%"></i></span><span class="selo">${t.txt}</span></div>`;
};
const opcoesMoto = () => {
  const f = fila(),
    e = motoEscolhido();
  return f.length
    ? f
        .map(
          (m, i) =>
            `<option value="${m.id}"${m === e ? " selected" : ""}>${esc(m.nome)}${i ? "" : " · 1º da fila"}</option>`,
        )
        .join("")
    : "<option>Nenhum disponível</option>";
};
const resumo = () =>
  S.previsto ? `${km(S.previsto.total)} · cerca de ${minutos(S.previsto.total, S.sel.length)} min até a última` : "";

const TELAS = {
  pedidos() {
    const q = S.busca
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const l = esperando()
      .filter(
        p =>
          !q ||
          `${p.ref} ${p.cliente} ${p.bairro} ${p.rua}`
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .includes(q),
      )
      .sort((a, b) => a.em - b.em);
    return {
      t: "Aguardando despacho",
      corpo:
        l
          .map(p => {
            const i = S.sel.indexOf(p.id);
            return `<button class="pedido" data-tom="${prazo(p).tom}" aria-pressed="${i >= 0}" data-a="alternar" data-id="${p.id}" data-quente="${p.id}"><span class="caixa">${i >= 0 ? i + 1 : ""}</span><span><p class="l1"><b>#${p.ref}</b> · ${esc(p.cliente)}</p><p>${esc(p.bairro)} · ${esc(p.rua)}</p>${p.obs ? `<p class="obs">! ${esc(p.obs)}</p>` : ""}</span>${seloHTML(p)}</button>`;
          })
          .join("") ||
        `<div class="vazio"><strong>${q ? "Nada encontrado" : "Nenhum pedido esperando"}</strong>${q ? "Tente outro nome, número ou bairro." : "Os próximos aparecem aqui e no mapa."}</div>`,
    };
  },
  montagem() {
    const e = motoEscolhido();
    return {
      t: "Montagem de rota",
      corpo: S.sel.length
        ? `<ol class="seq">${S.sel
            .map((id, i) => {
              const p = P(id);
              return `<li data-quente="${id}"><span class="num">${i + 1}</span><div><strong>#${p.ref} · ${esc(p.cliente)}</strong><small>${esc(p.bairro)}</small></div><div><button data-a="mover" data-i="${i}" data-n="-1" aria-label="Subir pedido ${p.ref}"${i ? "" : " disabled"}>↑</button><button data-a="mover" data-i="${i}" data-n="1" aria-label="Descer pedido ${p.ref}"${i < S.sel.length - 1 ? "" : " disabled"}>↓</button><button data-a="alternar" data-id="${id}" aria-label="Tirar pedido ${p.ref}">×</button></div></li>`;
            })
            .join("")}</ol>`
        : `<div class="vazio"><strong>Monte a próxima saída</strong>Clique nos pedidos do mapa. Eles ficam em destaque e entram aqui na ordem do clique.</div>`,
      pe: `${S.previsto ? `<div class="conta"><b>${plural(S.sel.length, "entrega", "entregas")}</b><span>${resumo()}</span></div>` : ""}<button data-a="sugerir"${esperando().length ? "" : " disabled"}>Sugerir rota</button><label for="moto-aba">Motoboy</label><select id="moto-aba" data-moto${e ? "" : " disabled"}>${opcoesMoto()}</select><button class="primario" data-a="atribuir"${S.sel.length && e ? "" : " disabled"}>Atribuir rota</button>${S.sel.length ? `<button class="texto" data-a="limpar">Limpar seleção</button>` : ""}`,
    };
  },
  rotas() {
    const cartao = r => {
      const m = M(r.moto),
        aberto = S.foco === r.id || r.estado === "preparo",
        feitas = r.ps.filter(i => P(i).estado === "entregue").length,
        falha = r.ps.find(i => P(i).estado === "falha");
      const falta =
        r.estado === "volta"
          ? `volta em ${minutos(r.total - r.d, 0)} min`
          : `última em ${minutos(Math.max(0, r.marcos[r.ps.length - 1] - r.d), r.ps.length - r.feito)} min`;
      return `<article class="rota ${S.foco === r.id ? "foco" : ""} ${r.estado === "preparo" && !r.liberada ? "espera" : ""}" style="--c:${r.estado === "preparo" ? PARADA : r.cor}">
        <button class="rota-topo" data-a="focar" data-id="${r.id}" aria-expanded="${aberto}"><span class="cor">${r.nome}</span><strong>${esc(m.nome)}</strong><span>${S.foco === r.id ? "Ver todas" : "Ver só esta"}</span>
        <small>${r.estado === "preparo" ? plural(r.ps.length, "entrega", "entregas") + " · " + km(r.marcos[r.ps.length - 1]) : `${feitas} de ${r.ps.length} ${r.ps.length === 1 ? "entregue" : "entregues"} · ${falha ? "parado na ocorrência" : falta}`}</small></button>
        ${r.estado === "preparo" ? "" : `<div class="progresso"><i style="width:${(r.feito / r.ps.length) * 100}%"></i></div>`}
        ${
          aberto || falha
            ? `<ol class="paradas">${r.ps
                .map((id, i) => {
                  const p = P(id),
                    e = p.estado,
                    prox = r.estado === "rua" && i === r.feito && e === "rota";
                  return `<li class="${e === "entregue" || e === "devolvido" ? "feito" : e === "falha" ? "falha" : ""}"><span class="num">${e === "entregue" ? "✓" : e === "devolvido" ? "–" : e === "falha" ? "!" : i + 1}</span><span>#${p.ref} · ${esc(p.cliente)}<small>${esc(p.bairro)}</small></span><b>${e === "entregue" ? "Entregue" : e === "devolvido" ? "Volta à loja" : e === "falha" ? "Cliente não atende" : prox ? "Próxima" : ""}</b></li>`;
                })
                .join("")}</ol>`
            : ""
        }
        ${falha ? `<div class="acoes"><button class="verde" data-a="tentar" data-id="${falha}">Tentar novamente</button><button data-a="devolver" data-id="${falha}">Retornar à loja</button></div>` : ""}
        ${r.estado !== "preparo" ? "" : r.liberada ? `<p class="dica">Pronta para retirada. ${esc(primeiro(m))} inicia no app.</p>` : `<div class="acoes"><button class="verde" data-a="liberar" data-id="${r.id}">Liberar retirada</button></div>`}
      </article>`;
    };
    const pre = S.rotas.filter(r => r.estado === "preparo"),
      rua = naRua(),
      fim = S.rotas.filter(r => r.estado === "fim").length;
    return {
      t: "Acompanhar rotas",
      corpo:
        (pre.length ? `<p class="secao">Aguardando retirada</p>${pre.map(cartao).join("")}` : "") +
          (rua.length ? `<p class="secao">Na rua · ${rua.length}</p>${rua.map(cartao).join("")}` : "") +
          (fim ? `<p class="secao">Concluídas hoje · ${fim}</p>` : "") ||
        `<div class="vazio"><strong>Nenhuma rota agora</strong>Atribua pedidos a um motoboy para criar uma.</div>`,
    };
  },
  motoboys() {
    const f = fila(),
      resto = S.motos.filter(m => !f.includes(m));
    return {
      t: "Fila de motoboys",
      corpo: [...f, ...resto]
        .map(m => {
          const i = f.indexOf(m),
            r = rotaDe(m);
          const [c, t] =
            i >= 0
              ? ["disponivel", `Disponível · ${Math.floor((Date.now() - m.desde) / MIN)} min`]
              : m.pendente
                ? ["pendente", "Turno pendente"]
                : r.estado === "preparo"
                  ? ["reservado", "Reservado"]
                  : r.estado === "rua"
                    ? ["rota-", "Em rota"]
                    : ["volta", "Retornando"];
          return `<${r ? `button data-a="focar" data-id="${r.id}" title="Ver a rota no mapa"` : "div"} class="moto ${i ? "" : "primeiro"}"><span>${i >= 0 ? i + 1 + "º" : ""}</span><span>${esc(m.nome)}</span><span class="st ${c}">${t}</span></${r ? "button" : "div"}>${m.pendente ? `<div class="aprovar"><button class="verde" data-a="aprovar" data-id="${m.id}">Aprovar turno</button></div>` : ""}`;
        })
        .join(""),
    };
  },
};

export function gaveta() {
  const g = $("gaveta"),
    aba = S.aba;
  g.classList.toggle("aberta", !!aba);
  g.inert = !aba;
  document.body.classList.toggle("com-gaveta", !!aba);
  document.documentElement.style.setProperty("--esq", aba ? "500px" : "104px");
  if (!aba) return;
  const v = TELAS[aba]();
  if (g.dataset.aba !== aba) {
    g.dataset.aba = aba;
    g.innerHTML = `<header><h2>${v.t}</h2><button data-a="fechar" aria-label="Fechar aba">×</button></header>${aba === "pedidos" ? `<div class="busca"><input id="busca" type="search" placeholder="Pedido, cliente ou bairro" aria-label="Buscar pedido"></div>` : ""}<div class="corpo"></div><div class="pe"></div>`;
    if (aba === "pedidos") $("busca").value = S.busca;
  }
  const corpo = g.querySelector(".corpo"),
    pe = g.querySelector(".pe"),
    y = corpo.scrollTop;
  const a = document.activeElement,
    foco =
      g.contains(a) && a.dataset.a
        ? `[data-a="${a.dataset.a}"]` +
          (a.dataset.id ? `[data-id="${a.dataset.id}"]` : "") +
          (a.dataset.n ? `[data-n="${a.dataset.n}"][data-i="${a.dataset.i}"]` : "")
        : null;
  if (corpo.dados !== v.corpo) corpo.innerHTML = corpo.dados = v.corpo;
  if (pe.dados !== (v.pe || "")) pe.innerHTML = pe.dados = v.pe || "";
  pe.hidden = !v.pe;
  corpo.scrollTop = y;
  if (foco && !g.contains(document.activeElement)) g.querySelector(foco)?.focus({ preventScroll: true });
}
function por(id, html) {
  const e = $(id);
  e.hidden = !html;
  if (e.dados !== html) e.innerHTML = e.dados = html;
}
export function desenhar() {
  S.previsto = S.sel.length ? trajeto(S.sel.map(i => P(i).xy)) : null;
  const n = { espera: esperando().length, montagem: S.sel.length, rotas: naRua().length };
  por(
    "filtros",
    FILTROS.map(
      ([f, longo, curto]) =>
        `<button data-f="${f}" data-a="filtro" aria-pressed="${S.filtros[f]}" aria-label="${longo}, ${n[f]}. Mostrar no mapa"><span class="longo">${longo}</span><span class="curto">${curto}</span><b>${n[f]}</b></button>`,
    ).join(""),
  );
  const pre = S.rotas.filter(r => r.estado === "preparo" && !r.liberada),
    conta = { montagem: S.sel.length, rotas: pre.length, motoboys: S.motos.filter(m => m.pendente).length };
  por(
    "abas",
    ABAS.map(
      ([a, t]) =>
        `<button data-a="aba" data-aba="${a}" aria-expanded="${S.aba === a}" aria-controls="gaveta"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IC[a]}</svg>${t}${conta[a] ? `<em class="${a}">${conta[a]}</em>` : ""}</button>`,
    ).join(""),
  );
  const falhas = S.pedidos.filter(p => p.estado === "falha").length;
  $("ocorrencia").hidden = !falhas;
  $("ocorrencia-txt").textContent = plural(falhas, "ocorrência", "ocorrências");
  $("legenda").style.visibility = S.filtros.espera ? "" : "hidden";
  const e = motoEscolhido(),
    r = pre[0],
    f = S.foco && R(S.foco);
  por(
    "barra",
    S.sel.length && (!S.aba || S.aba === "pedidos")
      ? `<p><b>${plural(S.sel.length, "pedido", "pedidos")} na rota</b><span>${resumo()}</span></p><select data-moto aria-label="Motoboy"${e ? "" : " disabled"}>${opcoesMoto()}</select><button class="primario" data-a="atribuir"${e ? "" : " disabled"}>Atribuir rota</button><button class="texto" data-a="limpar">Limpar</button>`
      : "",
  );
  por(
    "liberar",
    r && S.aba !== "rotas"
      ? `<p><b>${S.sel.length && (!S.aba || S.aba === "pedidos") ? r.nome + " esperando" : "Rota esperando liberação"}</b><span>${S.sel.length && (!S.aba || S.aba === "pedidos") ? esc(M(r.moto).nome) : `${r.nome} · ${esc(M(r.moto).nome)} · ${plural(r.ps.length, "entrega", "entregas")}${pre.length > 1 ? ` · mais ${pre.length - 1}` : ""}`}</span></p><button class="verde" data-a="liberar" data-id="${r.id}">Liberar retirada</button>`
      : "",
  );
  por(
    "sozinho",
    f
      ? `<p>Vendo só a <b>${f.nome}</b> · ${esc(M(f.moto).nome)}</p><button data-a="focar" data-id="${f.id}">Ver todas</button>`
      : "",
  );
  const livre = !S.agoraNao && !S.aba && !S.sel.length && !r && !f && esperando().length ? fila()[0] : null;
  por(
    "livre",
    livre
      ? `<p><b>${esc(livre.nome)} está livre</b><span>${plural(esperando().length, "pedido esperando", "pedidos esperando")}</span></p><button class="verde" data-a="sugerir">Sugerir rota</button><button class="texto" data-a="agoraNao">Agora não</button>`
      : "",
  );
  if (f) $("sozinho").style.setProperty("--c", f.cor);
  por("guia", guia());
  gaveta();
  pinos();
  linhas();
}
let tAviso;
export function avisar(t) {
  const a = $("aviso");
  a.textContent = t;
  a.classList.add("ver");
  clearTimeout(tAviso);
  tAviso = setTimeout(() => a.classList.remove("ver"), 3200);
}
