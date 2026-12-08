import { anotaAi } from "./anota-ai";
import { cardapioWeb } from "./cardapio-web";
import { saipos } from "./saipos";
import { suitable } from "./suitable";
import type { ProviderDefinition } from "./types";

/** The systems on the Integrações page, in this order (iFood, the platform's own, comes first). */
export const PROVIDERS: readonly ProviderDefinition[] = [cardapioWeb, saipos, suitable, anotaAi];
