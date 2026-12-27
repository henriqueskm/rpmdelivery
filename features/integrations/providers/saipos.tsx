import { OpenDeliveryConnect, OpenDeliveryDetails, type OpenDeliverySystem } from "../open-delivery/open-delivery-card";
import type { ProviderCardProps, ProviderDefinition } from "./types";

const system: OpenDeliverySystem = {
  provider: "SAIPOS",
  name: "Saipos",
  steps: [
    "Na Saipos, abra Menu → Entregadores → + (Incluir) e dê um nome, como “RpmDelivery”.",
    "Marque “Usar serviço de entrega” e escolha “RpmDelivery”. Deixe esse cadastro aberto até salvar: se fechar, a Saipos mostra outro Merchant ID.",
  ],
  save: "Salvar",
};

/** Saipos, by Open Delivery Logístico: the store adds RpmDelivery as its delivery company. */
export const saipos: ProviderDefinition = {
  provider: "SAIPOS",
  name: "Saipos",
  mark: "Sa",
  summary: "Quando a loja pede entregador na Saipos, o pedido entra sozinho, e o andamento da entrega volta para a Saipos.",
  available: true,
  Connect: (props: ProviderCardProps) => <OpenDeliveryConnect {...props} system={system} />,
  Details: (props: ProviderCardProps) => <OpenDeliveryDetails {...props} system={system} />,
};
