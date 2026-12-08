import type { ProviderDefinition } from "./types";

/** Anota AI directly, for stores whose Anota AI has no system (PDV) linked. */
export const anotaAi: ProviderDefinition = {
  provider: "ANOTA_AI",
  name: "Anota AI",
  summary: "Os pedidos de entrega do Anota AI entram sozinhos. Para lojas que não usam a Saipos ligada ao Anota AI.",
  available: false,
};
