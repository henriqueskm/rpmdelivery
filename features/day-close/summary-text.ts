// The words of the day's summary. Pure.
import { METHOD_LABEL, formatMoney } from "../operations/payment.ts";
import { dayOf, storeDate, storeTime, storeWeekday } from "./schedule.ts";
import type { DayDelivery, DayOccurrence, DayPayment, DayReport } from "./day-close.ts";

export const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "Ana", "Ana e Bruno", "Ana, Bruno e Carla". */
export const nameList = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
/** The first three, then how many more: "Ana, Bruno, Carla e mais 7". */
export const shortNames = (names: string[]) => names.length <= 4 ? nameList(names) : `${names.slice(0, 3).join(", ")} e mais ${names.length - 3}`;

/** "domingo, 27/12". */
export const dayTitle = (closedAt: string) => `${storeWeekday(dayOf(closedAt))}, ${storeDate(dayOf(closedAt))}`;

/** "Fechado sozinho às 23:52, depois que Rafael voltou. Conta desde 26/12, 23:40." */
export function closedLine(report: DayReport): string {
  const how = report.automatic ? "Fechado sozinho" : report.closedBy ? `Fechado por ${report.closedBy}` : "Fechado";
  const back = (report.waitedFor ?? []).filter(name => !report.stillOut?.includes(name));
  const waited = back.length ? `, depois que ${nameList(back)} ${back.length === 1 ? "voltou" : "voltaram"}` : "";
  return `${how} às ${storeTime(report.periodEnd)}${waited}. ${sinceLine(report)}`;
}
export const sinceLine = (report: DayReport) => `Conta desde ${storeDate(report.periodStart)}, ${storeTime(report.periodStart)}.`;

/** "Dinheiro R$ 52,90", "Já pago", "Não informado". */
export function dayPaymentText({ method, amountCents }: DayPayment): string {
  if (!method) return "Não informado";
  return method === "PAID" ? METHOD_LABEL.PAID : `${methodName(method)} ${formatMoney(amountCents ?? 0)}`;
}
export const methodName = (method: "CASH" | "CARD" | "PIX") => method === "PIX" ? "Pix" : METHOD_LABEL[method];

export type DayTotals = {
  deliveries: number; collectedCents: number; toPayCents: number;
  /** Paid at the door: how much, and in how many orders (null in an old report). */
  methods: { method: "CASH" | "CARD" | "PIX"; cents: number; orders: number | null }[];
  /** Deliveries that say nothing about the payment. */
  missing: DayDelivery[];
};
export function dayTotals(report: DayReport): DayTotals {
  const { payments, deliveries, couriers } = report;
  const methods = ([["CASH", payments.cashCents], ["CARD", payments.cardCents], ["PIX", payments.pixCents]] as const)
    .map(([method, cents]) => ({ method, cents, orders: deliveries?.filter(d => d.method === method).length ?? null }));
  return {
    deliveries: couriers.reduce((sum, c) => sum + c.deliveries, 0),
    collectedCents: methods.reduce((sum, m) => sum + m.cents, 0),
    toPayCents: couriers.reduce((sum, c) => sum + c.totalCents, 0),
    methods, missing: deliveries?.filter(d => !d.method) ?? [],
  };
}

const REASONS: Record<string, string> = {
  CUSTOMER_NOT_FOUND: "Cliente não encontrado", CUSTOMER_NOT_RESPONDING: "Cliente não respondeu", ADDRESS_PROBLEM: "Problema no endereço",
};
/** What happened, and how it ended. [open]: it did not end well, or did not end. */
export function occurrenceText(item: DayOccurrence): { what: string; end: string; open: boolean } {
  if (item.kind === "MISSING_ITEMS") {
    const end = { SEND: "Item enviado depois", REFUND: "Reembolsado", DONE: "Resolvido" }[item.decision ?? ""];
    return { what: "Faltou item", end: end ?? "Sem resposta da loja", open: !end };
  }
  const what = REASONS[item.reason ?? ""] ?? "Outro motivo";
  switch (item.deliveryStatus) {
    case "DELIVERED": return { what, end: "Entregue depois", open: false };
    case "CANCELLED": return { what, end: "Cancelado", open: true };
    case "RETURN_TO_STORE": return { what, end: "Voltou para a loja", open: true };
    case "WAITING": return { what, end: "Aguardando nova rota", open: true };
    default: return { what, end: "Ainda na rua", open: true };
  }
}
