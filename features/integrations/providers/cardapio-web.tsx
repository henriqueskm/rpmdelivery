import { CardapioWebConnect } from "../cardapio-web/connect";
import { CardapioWebDetails } from "../cardapio-web/details";
import type { ProviderDefinition } from "./types";

/** Cardápio Web (CW App Store): the store installs the RpmDelivery app and authorizes it. */
export const cardapioWeb: ProviderDefinition = {
  provider: "CARDAPIO_WEB",
  name: "Cardápio Web",
  mark: "CW",
  summary: "Os pedidos de entrega do Cardápio Web (inclusive os do iFood que a loja entrega com motoboy próprio) entram sozinhos quando a loja aceita, e o motoboy, a saída e a entrega voltam para o Cardápio Web.",
  available: true,
  Connect: CardapioWebConnect,
  Details: CardapioWebDetails,
};
