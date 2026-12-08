import type { ProviderDefinition } from "./types";

/** Suitable, by Open Delivery Logístico, like Saipos. */
export const suitable: ProviderDefinition = {
  provider: "SUITABLE",
  name: "Suitable",
  summary: "Quando a loja pede entregador na Suitable, o pedido entra sozinho, e o andamento da entrega volta para a Suitable.",
  available: false,
};
