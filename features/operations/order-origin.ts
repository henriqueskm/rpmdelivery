// Where an order came from, as the panel shows it next to the order number.
// Orders typed in the panel show nothing; imported ones show the app (or the way they came).

import type { OrderItem } from "./order-items.ts";

export type OrderOrigin = {
  source: "PRINTER" | "OPEN_DELIVERY" | "IFOOD" | "CARDAPIO_WEB" | "ANOTA_AI";
  /** The app or system as the store knows it ("99Food", "Balcão"). */
  app: string | null;
  /** The order's code in that system. */
  externalId: string;
  /** The items it brought (a printed receipt's list), saved with the order for the courier to check. */
  items?: OrderItem[];
};

export const ORDER_SOURCES: OrderOrigin["source"][] = ["PRINTER", "OPEN_DELIVERY", "IFOOD", "CARDAPIO_WEB", "ANOTA_AI"];

const WAY: Record<OrderOrigin["source"], string> = {
  PRINTER: "Impressora", OPEN_DELIVERY: "App de delivery", IFOOD: "iFood", CARDAPIO_WEB: "Cardápio Web", ANOTA_AI: "Anota AI",
};

/** "99Food", or "Impressora" when the system has no name. Through Cardápio Web: "Cardápio Web", or "iFood (CW)". */
export function originLabel(origin: OrderOrigin): string {
  const app = origin.app?.trim();
  if (origin.source === "CARDAPIO_WEB") return app && app !== WAY.CARDAPIO_WEB ? `${app} (CW)` : WAY.CARDAPIO_WEB;
  if (origin.source === "ANOTA_AI") return app && app !== WAY.ANOTA_AI ? `${app} (Anota AI)` : WAY.ANOTA_AI;
  return app || WAY[origin.source];
}

/** "Veio da impressora (Balcão) · código 5127". An iFood order's code is iFood's internal id: its number is in the notes. */
export function originTitle(origin: OrderOrigin): string {
  if (origin.source === "IFOOD") return "Veio do iFood";
  const app = origin.app?.trim();
  // Cardápio Web and Anota AI: the system, then the channel when it differs ("Veio do Cardápio Web (iFood)").
  if (origin.source === "CARDAPIO_WEB" || origin.source === "ANOTA_AI") {
    const system = WAY[origin.source];
    return `Veio do ${system}${app && app !== system ? ` (${app})` : ""} · código ${origin.externalId}`;
  }
  const way = origin.source === "PRINTER" ? "Veio da impressora" : "Veio do app de delivery";
  return `${way}${app ? ` (${app})` : ""} · código ${origin.externalId}`;
}
