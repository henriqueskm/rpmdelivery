// Public tracking link and a ready WhatsApp message (wa.me). How customers
// are notified is still open (docs/delivery-core-commands.md); whatever is
// chosen, the courier never gets the customer's phone.

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Same rule as private.normalize_br_phone: +55, DDD, 8 or 9 digits.
const STORED_PHONE = /^\+55[1-9]{2}\d{8,9}$/;

/** SHARE: the store sends it from its own WhatsApp, at any moment of the order. */
export type TrackingMessageKind = "STARTED" | "NEXT" | "SHARE";

export function isTrackingToken(token: string) {
  return TOKEN.test(token);
}

export function trackingUrl(origin: string, token: string) {
  if (!isTrackingToken(token)) throw new Error("Link de acompanhamento inválido.");
  return new URL(`/acompanhar/${token.toLowerCase()}`, origin).toString();
}

export function trackingMessage(kind: TrackingMessageKind, restaurantName: string, url: string) {
  const store = restaurantName.trim().replace(/\s+/g, " ");
  if (!store) throw new Error("Informe o nome do estabelecimento.");
  if (kind === "SHARE") return shareMessage(store, url);
  return kind === "STARTED"
    ? `Olá! Seu pedido de ${store} saiu para entrega. Acompanhe por aqui: ${url}`
    : `Olá! Você é a próxima entrega de ${store}. O entregador está indo até você agora. Acompanhe: ${url}`;
}

// The link on a line of its own (WhatsApp shows its preview), then what the page does, then the ask for
// notifications, with the same button name the page shows ("Avisar sobre minha entrega").
function shareMessage(store: string, url: string) {
  return [
    `Olá! Acompanhe seu pedido de *${store}* por este link:`,
    url,
    "",
    "Por lá você pode:",
    "• ver o entregador no mapa, vindo até você",
    "• saber em que etapa está o seu pedido",
    "• falar com o entregador pelo chat quando ele sair",
    "",
    "Toque em *Avisar sobre minha entrega* e permita as notificações: avisamos quando o pedido sair, quando for a sua vez e quando o entregador estiver chegando, mesmo com a página fechada.",
  ].join("\n");
}

export function whatsAppLink(phone: string, text: string) {
  if (!STORED_PHONE.test(phone)) throw new Error("Telefone do cliente inválido para WhatsApp.");
  return `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(text)}`;
}
