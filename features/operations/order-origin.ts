// Where an order came from, as the panel shows it next to the order number.
// Orders typed in the panel show nothing; imported ones show the app (or the way they came).

import type { OrderItem } from "./order-items.ts";

export type OrderOrigin = {
  source: "PRINTER" | "OPEN_DELIVERY" | "IFOOD";
  /** The app or system as the store knows it ("99Food", "Balcão"). */
  app: string | null;
  /** The order's code in that system. */
  externalId: string;
  /** The items it brought (a printed receipt's list), saved with the order for the courier to check. */
  items?: OrderItem[];
};

export const ORDER_SOURCES: OrderOrigin["source"][] = ["PRINTER", "OPEN_DELIVERY", "IFOOD"];

const WAY: Record<OrderOrigin["source"], string> = { PRINTER: "Impressora", OPEN_DELIVERY: "App de delivery", IFOOD: "iFood" };

/** "99Food", or "Impressora" when the system has no name. */
export function originLabel(origin: OrderOrigin): string {
  return origin.app?.trim() || WAY[origin.source];
}

/** "Veio da impressora (Balcão) · código 5127". An iFood order's code is iFood's internal id: its number is in the notes. */
export function originTitle(origin: OrderOrigin): string {
  if (origin.source === "IFOOD") return "Veio do iFood";
  const way = origin.source === "PRINTER" ? "Veio da impressora" : "Veio do app de delivery";
  const app = origin.app?.trim();
  return `${way}${app ? ` (${app})` : ""} · código ${origin.externalId}`;
}
