import { temMouse } from "./util.js";
import { S } from "./estado.js";

/* ---------- visita guiada: quatro passos, do pedido até a rua ---------- */
const CLIQUE = temMouse ? "Clique" : "Toque";
const WHATSAPP = `https://wa.me/5511916178326?text=${encodeURIComponent("Olá! Testei a simulação do painel no site e quero conhecer o RpmDelivery.")}`;
const PASSOS = [
  ["Monte uma rota", `${CLIQUE} em 2 ou 3 pedidos no mapa.`],
  ["Escolha o motoboy", `Junte mais pedidos, se quiser, e ${CLIQUE.toLowerCase()} em Atribuir rota.`],
  ["Libere a saída", `Com os pedidos prontos no balcão, ${CLIQUE.toLowerCase()} em Liberar retirada.`],
  ["Acompanhe na rua", `${CLIQUE} em um motoboy para ver só a rota dele.`],
];
const FECHAR = `<button data-a="fecharGuia" aria-label="Fechar as dicas">×</button>`;

export function guia() {
  if (!S.guia) return "";
  if (S.guia > PASSOS.length)
    return `<span class="passo">✓</span><p><b>É assim que a loja despacha.</b> Quer ver com os seus pedidos?</p><a href="${WHATSAPP}" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>${FECHAR}`;
  const [titulo, texto] = PASSOS[S.guia - 1];
  return `<span class="passo" aria-label="Passo ${S.guia} de ${PASSOS.length}">${S.guia}/${PASSOS.length}</span><p><b>${titulo}.</b> ${texto}</p>${FECHAR}`;
}
/** Quem fez o que o passo pedia vai para o próximo. */
export function avancar(passo) {
  if (S.guia === passo) S.guia++;
}
