// "Faltou item": the courier marked at the door what was missing, delivered the rest and went on.
// The store resolves it: sends what was missing (a new order, nothing to collect), records a refund
// made outside the app, or closes it as already solved. Pure: what the board sends and how it reads.

import { readItemsJson, type OrderItem } from "../order-items.ts";

export type MissingResolution = "SEND" | "REFUND" | "DONE";

export type MissingItemsReport = {
  id: string;
  deliveryId: string;
  routeId: string;
  reference: string | null;
  customer: string;
  courierName: string;
  items: OrderItem[];
  reportedAt: string;
  paymentMethod: string | null;
  amountDueCents: number | null;
  source: string;
  resolution: MissingResolution | null;
  refundCents: number | null;
  resolvedAt: string | null;
  replacementDeliveryId: string | null;
  replacementReference: string | null;
};

const RESOLUTIONS = ["SEND", "REFUND", "DONE"];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isOptionalText = (value: unknown) => value === null || isText(value);
const isTime = (value: unknown) => isText(value) && !Number.isNaN(Date.parse(value));
const isOptionalTime = (value: unknown) => value === null || isTime(value);
const isOptionalCents = (value: unknown) => value === null || (Number.isInteger(value) && (value as number) >= 0);

/** One report as the board sends it; its items must still read as items. */
export function isMissingItemsReport(value: unknown): value is MissingItemsReport {
  return isRecord(value) && isText(value.id) && isText(value.deliveryId) && isText(value.routeId)
    && isOptionalText(value.reference) && isText(value.customer) && isText(value.courierName)
    && readItemsJson(value.items) !== null && isTime(value.reportedAt) && isOptionalText(value.paymentMethod)
    && isOptionalCents(value.amountDueCents) && isText(value.source)
    && (value.resolution === null || RESOLUTIONS.includes(value.resolution as string))
    && isOptionalCents(value.refundCents) && isOptionalTime(value.resolvedAt)
    && isOptionalText(value.replacementDeliveryId) && isOptionalText(value.replacementReference);
}

/** Still waiting for the store, oldest first: the first one reported is the first one solved. */
export function openReports(reports: MissingItemsReport[] | undefined) {
  return (reports ?? []).filter(r => r.resolution === null).sort((a, b) => Date.parse(a.reportedAt) - Date.parse(b.reportedAt));
}

/** Solved in the last 24 hours, newest first. */
export function closedReports(reports: MissingItemsReport[] | undefined) {
  return (reports ?? []).filter(r => r.resolution !== null)
    .sort((a, b) => Date.parse(b.resolvedAt ?? b.reportedAt) - Date.parse(a.resolvedAt ?? a.reportedAt));
}

export const itemLine = (item: OrderItem) => `${item.quantity}x ${item.name}`;
export const itemsLine = (items: OrderItem[]) => items.map(itemLine).join(", ");

const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** The order was paid before it left (online, by the delivery app): a refund goes through it, not the courier. */
export function paidOnline(report: MissingItemsReport) {
  return report.paymentMethod === "PAID" || report.source === "IFOOD";
}

/** What the store did, as the history shows it. */
export function resolutionText(report: MissingItemsReport) {
  switch (report.resolution) {
    case "SEND": return report.replacementReference ? `Enviado no pedido #${report.replacementReference}` : "Enviado em outro pedido";
    case "REFUND": return `Reembolso de ${money(report.refundCents ?? 0)} ao cliente`;
    case "DONE": return "Resolvido pela loja";
    default: return "Aguardando a loja";
  }
}

/** "R$ 12,50", "12,5", "12" → cents; anything else (or zero) → null. */
export function parseRefund(text: string): number | null {
  const clean = text.replace(/R\$\s*/i, "").replace(/\s/g, "");
  if (!/^\d{1,5}([.,]\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean.replace(",", ".")) * 100);
  return cents >= 1 && cents <= 10_000_000 ? cents : null;
}

export { money as refundMoney };
