import type { ProviderDefinition } from "./types";

/** Saipos, by Open Delivery Logístico: the store adds RpmDelivery as its delivery company. */
export const saipos: ProviderDefinition = {
  provider: "SAIPOS",
  name: "Saipos",
  summary: "Quando a loja pede entregador na Saipos, o pedido entra sozinho, e o andamento da entrega volta para a Saipos.",
  available: false,
};
