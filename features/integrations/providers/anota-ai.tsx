import { AnotaAiConnect, AnotaAiDetails } from "../anota-ai/connect";
import type { ProviderDefinition } from "./types";

/** Anota AI, straight (no PDV in between): the store links with its key from the Anota AI admin. */
export const anotaAi: ProviderDefinition = {
  provider: "ANOTA_AI",
  name: "Anota AI",
  mark: "An",
  summary: "Os pedidos de entrega do Anota AI entram sozinhos quando a loja aceita. Para lojas que não usam a Saipos ligada ao Anota AI.",
  available: true,
  Connect: AnotaAiConnect,
  Details: AnotaAiDetails,
};
