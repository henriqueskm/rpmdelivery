import { OpenDeliveryConnect, OpenDeliveryDetails, type OpenDeliverySystem } from "../open-delivery/open-delivery-card";
import type { ProviderCardProps, ProviderDefinition } from "./types";

const system: OpenDeliverySystem = {
  provider: "SUITABLE",
  name: "Suitable",
  steps: ["Na Suitable, abra o cadastro de empresas de entrega (Open Delivery) e escolha o RpmDelivery."],
  save: "Salvar",
};

/**
 * Suitable, by Open Delivery Logístico, like Saipos. Available once Suitable gives the address its
 * events go to (OPEN_DELIVERY_SUITABLE_BASE_URL); until then the card says "Em breve".
 */
export const suitable: ProviderDefinition = {
  provider: "SUITABLE",
  name: "Suitable",
  mark: "Su",
  summary: "Quando a loja pede entregador na Suitable, o pedido entra sozinho, e o andamento da entrega volta para a Suitable.",
  available: false,
  Connect: (props: ProviderCardProps) => <OpenDeliveryConnect {...props} system={system} />,
  Details: (props: ProviderCardProps) => <OpenDeliveryDetails {...props} system={system} />,
};
