// A printed receipt that is an iFood order the panel already gets straight from iFood. Pure.
//
// With the store linked to iFood (ifood-sync), the gestor still prints every iFood order. Saved from
// the printer too, the same order would be on the board twice (PRINTER "8287 · 30/11/2026" and IFOOD
// with iFood's id). So, while the iFood link answers:
//   - a receipt with an app's masked contact (no mobile) and the number of an iFood order already on
//     the board is that order: it leaves the printer's list without being saved;
//   - such a receipt whose iFood order has not arrived yet waits up to 90 s (the panel reads iFood
//     every 30 s), hidden and never saved alone;
//   - after that, or with the link off or failing, it is offered as any receipt: no order is lost.
// Receipts with the customer's mobile (the store's own site, the counter) are never touched.

import type { PrintedOrder } from "../../../lib/printing/printer-inbox.ts";

export const IFOOD_WAIT_MS = 90_000;

/** "#08287", "8287" and "Pedido 8287" are the same number. */
export function orderNumber(reference: string | undefined | null): string | null {
  const text = reference?.trim();
  if (!text) return null;
  const digits = text.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return digits || text.toLowerCase();
}

/** Masked contact and no mobile: how iFood (and other marketplaces) print their orders. */
const fromMarketplace = (item: PrintedOrder) => !item.order.phone && !!item.order.contact;

/**
 * [ifoodActive]: the iFood link is answering (or about to). [ifoodNumbers]: the numbers of the
 * iFood orders on the board. Returns what to offer, what to hold and what to drop.
 */
export function sortPrinted(printed: PrintedOrder[], ifoodActive: boolean, ifoodNumbers: Iterable<string>, now: number) {
  const numbers = new Set([...ifoodNumbers].map(orderNumber).filter((n): n is string => !!n));
  const offer: PrintedOrder[] = [], held: PrintedOrder[] = [], duplicates: PrintedOrder[] = [];
  for (const item of printed) {
    const number = orderNumber(item.order.reference);
    if (!ifoodActive || !fromMarketplace(item) || !number) offer.push(item);
    else if (numbers.has(number)) duplicates.push(item);
    else if (now - Date.parse(item.receivedAt) < IFOOD_WAIT_MS) held.push(item);
    else offer.push(item);
  }
  return { offer, held, duplicates };
}
