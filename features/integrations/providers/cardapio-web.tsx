import type { ProviderDefinition } from "./types";

/** Cardápio Web (CW App Store): the store installs the RpmDelivery app and authorizes it. */
export const cardapioWeb: ProviderDefinition = {
  provider: "CARDAPIO_WEB",
  name: "Cardápio Web",
  summary: "Os pedidos de entrega do Cardápio Web (e do iFood e 99Food que a loja recebe por ele) entram sozinhos, e o motoboy e a entrega voltam para o Cardápio Web.",
  available: false,
};
