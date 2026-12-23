import { $, esc, temMouse } from "./util.js";
import { LOJA, grau, noTrajeto } from "./ruas.js";
import { M, P, PARADA, S, esperando, prazo, primeiro } from "./estado.js";
import { mapa } from "./mapa.js";
import { alternar, focar } from "./acoes.js";

/* ---------- pinos do mapa ---------- */
export const marcas = new Map(); // id -> {m, el, chave}
function marca(id, chave, xy, criar, opc) {
  let k = marcas.get(id);
  if (k && k.chave !== chave) {
    k.m.remove();
    k = null;
  }
  if (!k) {
    const el = criar();
    k = { el, chave, m: new maplibregl.Marker({ element: el, ...opc }).setLngLat(grau(xy)).addTo(mapa) };
    marcas.set(id, k);
  }
  k.vivo = true;
  return k;
}
const botao = (classe, html, rotulo, clicar) => {
  const b = document.createElement("button");
  b.className = classe;
  b.innerHTML = html;
  b.setAttribute("aria-label", rotulo);
  b.addEventListener("click", e => {
    e.stopPropagation();
    clicar(b);
  });
  return b;
};
export function pinos() {
  marcas.forEach(k => (k.vivo = false));
  marca("loja", "loja", LOJA, () => {
    const d = document.createElement("div");
    d.className = "pino-loja";
    d.textContent = "Loja";
    return d;
  }).el.style.zIndex = 1;
  for (const p of esperando()) {
    const pos = S.sel.indexOf(p.id);
    const destaque = pos >= 0 && S.filtros.montagem;
    if (!destaque && !S.filtros.espera) continue;
    const t = prazo(p);
    const k = marca(
      p.id,
      `${destaque ? pos : "-"}${t.tom}`,
      p.xy,
      () => {
        const b = botao(
          "pino" + (destaque ? " posto" : "") + (Date.now() - p.nasceu < 5000 ? " novo" : ""),
          destaque ? `<b>${pos + 1}</b>#${p.ref}${t.tom === "tarde" ? "<i>!</i>" : ""}` : `#${p.ref}`,
          `Pedido ${p.ref}, ${p.bairro}, ${t.txt}. ${pos >= 0 ? "Tirar da rota" : "Pôr na rota"}`,
          el => (temMouse ? (fecharFicha(), alternar(p.id)) : ficha(p, el, true)),
        );
        b.dataset.tom = t.tom;
        if (temMouse) {
          b.addEventListener("mouseenter", () => ficha(p, b));
          b.addEventListener("mouseleave", fecharFicha);
        }
        return b;
      },
      { anchor: "bottom", offset: [0, -7] },
    );
    k.el.style.zIndex = destaque ? 6 : t.tom === "tarde" ? 3 : 2;
    k.el.classList.toggle("apagado", !!S.foco);
  }
  if (S.filtros.rotas)
    for (const r of S.rotas) {
      if (r.estado === "fim") continue;
      const cor = r.estado === "preparo" ? PARADA : r.cor,
        longe = S.foco && S.foco !== r.id;
      r.ps.forEach((id, i) => {
        const p = P(id),
          e = p.estado,
          fim = e === "entregue" || e === "devolvido";
        const k = marca(r.id + id, e + r.estado, p.xy, () => {
          const b = botao(
            "pino-parada" + (fim ? " feito" : e === "falha" ? " falha" : ""),
            fim ? "✓" : e === "falha" ? "!" : i + 1,
            `${r.nome}, parada ${i + 1}: pedido ${p.ref}, ${p.bairro}`,
            () => focar(r.id),
          );
          b.title = `#${p.ref} · ${p.cliente}`;
          b.style.setProperty("--c", cor);
          return b;
        });
        k.el.style.zIndex = e === "falha" ? 5 : 2;
        k.el.classList.toggle("apagado", !!longe);
      });
      if (r.estado === "preparo") continue;
      const parado = r.ps.some(i => P(i).estado === "falha");
      const k = marca(
        "m" + r.id,
        "m" + parado,
        noTrajeto(r.linha, r.d).p,
        () => {
          const m = M(r.moto),
            b = botao(
              "motoqueiro",
              `<span${parado ? ` class="falha"` : ""}>${parado ? "! " : ""}${esc(primeiro(m))} · ${r.nome}</span><img src="/site/simulacao/motoboy.webp" alt=""><i></i>`,
              `Ver só a rota ${r.nome}, de ${m.nome}`,
              () => focar(r.id),
            );
          b.style.setProperty("--c", r.cor);
          return b;
        },
        { anchor: "bottom", offset: [0, 7] },
      );
      k.el.style.zIndex = 5;
      k.el.classList.toggle("apagado", !!longe);
      r.marca = k.m;
    }
  marcas.forEach((k, id) => {
    if (!k.vivo) {
      k.m.remove();
      marcas.delete(id);
    }
  });
}
/* ---------- ficha do pedido ---------- */
function ficha(p, el, toque) {
  const t = prazo(p),
    na = S.sel.includes(p.id),
    f = $("ficha");
  f.className = toque ? "" : "so-olhar";
  f.innerHTML = `<strong>#${p.ref} · ${esc(p.cliente)}</strong><p>${esc(p.rua)}<br>${esc(p.bairro)}</p>${p.obs ? `<p class="obs">! ${esc(p.obs)}</p>` : ""}<p>${p.pago}</p><span class="selo" data-tom="${t.tom}">${t.txt}</span>${toque ? `<button class="${na ? "" : "primario"}" data-a="alternar" data-id="${p.id}">${na ? "Tirar da rota" : "Pôr na rota"}</button>` : `<em>Clique para ${na ? "tirar da" : "pôr na"} rota</em>`}`;
  f.hidden = false;
  const r = el.getBoundingClientRect(),
    w = f.offsetWidth,
    h = f.offsetHeight;
  f.style.left =
    Math.max(
      10,
      Math.min(
        innerWidth - w - 10,
        r.right + 14 + w < innerWidth && !toque ? r.right + 14 : toque ? r.left + r.width / 2 - w / 2 : r.left - w - 14,
      ),
    ) + "px";
  f.style.top =
    Math.max(toque ? 150 : 10, Math.min(innerHeight - h - (toque ? 80 : 10), toque ? r.top - h - 12 : r.top - h / 2)) +
    "px";
}
export function fecharFicha() {
  $("ficha").hidden = true;
}
