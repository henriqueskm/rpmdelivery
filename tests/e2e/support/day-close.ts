import type { RpcHandler } from "./supabase";

// A closed day and its schedule, as the database answers them. Synthetic data only.

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
type Payment = { method: string | null; amountCents: number | null };

const COURIERS = [["c-1", "Dani Lima"], ["c-2", "Marcos Pereira"], ["c-3", "Rafael Souza"]] as const;
const CUSTOMERS: [string, string, string, string, string | null, number | null][] = [
  ["101", "c-1", "Helena Prado", "Centro", "CASH", 5290], ["102", "c-1", "Igor Nunes", "Vila Belém", "CARD", 8790],
  ["103", "c-1", "Lia Rocha", "Vila Santa Luzia", "PAID", null], ["104", "c-2", "Caio Telles", "Jardim Galetto", "PIX", 6400],
  ["105", "c-2", "Bia Melo", "Vila Santa Terezinha", "CASH", 4550], ["106", "c-2", "Mariana Costa", "Centro", null, null],
  ["107", "c-3", "Lucas Ferreira", "Jardim Tereza", "CARD", 11980], ["108", "c-3", "Beatriz Santos", "Jardim São Mateus", "PAID", null],
];

/** The report of the day closed `ago` minutes ago; [waiting]: it closed with an order left. */
export function dayReport(ago = 1, waiting = false) {
  const deliveries = CUSTOMERS.map(([reference, courierId, customer, neighborhood, method, amountCents], index) => ({
    deliveryId: `d-${reference}`, reference, courierId, at: at(-ago - 200 + index * 20), customer, neighborhood,
    method, amountCents, correctedBy: null as string | null } as Record<string, unknown> & Payment & { deliveryId: string; courierId: string }));
  const report = {
    periodStart: at(-ago - 1440), periodEnd: at(-ago), automatic: true, closedBy: null, waitedFor: ["Rafael Souza"],
    couriers: COURIERS.map(([courierId, name]) => {
      const count = deliveries.filter(d => d.courierId === courierId).length;
      return { courierId, name, deliveries: count, shiftFeeCents: 4000, deliveryFeesCents: count * 700, totalCents: 4000 + count * 700,
        cashCents: 0, cardCents: 0, pixCents: 0 };
    }),
    orders: { received: 10, delivered: 8, cancelled: 1, waiting: waiting ? 1 : 0, onTheWay: 0 },
    payments: { paid: 0, cashCents: 0, cardCents: 0, pixCents: 0, notInformed: 0 },
    endedShifts: ["Dani Lima", "Marcos Pereira", "Rafael Souza"], stillOut: [] as string[], deliveries,
    waitingOrders: waiting ? [{ reference: "126", neighborhood: "Vila Belém" }] : [],
    occurrences: [
      { kind: "FAILED", reference: "104", courier: "Marcos Pereira", reason: "CUSTOMER_NOT_RESPONDING", decision: "RETRY", deliveryStatus: "DELIVERED" },
      { kind: "FAILED", reference: "109", courier: "Rafael Souza", reason: "ADDRESS_PROBLEM", decision: "CANCEL", deliveryStatus: "CANCELLED" },
      { kind: "MISSING_ITEMS", reference: "102", courier: "Dani Lima", reason: null, decision: "SEND", deliveryStatus: "DELIVERED" },
    ],
  };
  return recount(report);
}
type Report = { deliveries: (Payment & { courierId: string })[]; couriers: { courierId: string }[]; payments: object };
function recount<T extends Report>(report: T): T {
  const sum = (method: string, courierId?: string) => report.deliveries
    .filter(d => d.method === method && (!courierId || d.courierId === courierId)).reduce((total, d) => total + (d.amountCents ?? 0), 0);
  for (const courier of report.couriers) Object.assign(courier, { cashCents: sum("CASH", courier.courierId), cardCents: sum("CARD", courier.courierId), pixCents: sum("PIX", courier.courierId) });
  report.payments = { paid: report.deliveries.filter(d => d.method === "PAID").length, cashCents: sum("CASH"), cardCents: sum("CARD"),
    pixCents: sum("PIX"), notInformed: report.deliveries.filter(d => !d.method).length };
  return report;
}

/** The schedule and one automatic close. `state` is what the board answers; the test moves it. */
export function dayCloseBackend(report = dayReport()) {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  const schedule = (dueIn: number, extra: object = {}) => ({ dueAt: at(dueIn), plannedAt: at(dueIn), limitAt: at(dueIn + 180), closes: true, blockedBy: null as string | null, ...extra });
  const state = { dayClose: null as ReturnType<typeof schedule> | null, daySummary: null as string | null };
  const handlers: Record<string, RpcHandler> = {
    postpone_day_close(body) {
      if (state.dayClose && state.dayClose.dueAt === body.p_due_at) state.dayClose = { ...state.dayClose, dueAt: at(38), blockedBy: null };
      return { json: state.dayClose };
    },
    restore_day_close() { state.dayClose = { ...state.dayClose!, dueAt: state.dayClose!.plannedAt }; return { json: state.dayClose }; },
    close_store_day() { state.dayClose = schedule(1440, { closes: false }); return { json: { closeId: "close-1", created: true, report } }; },
    mark_day_close_seen() { state.daySummary = null; return { json: null }; },
    get_day_close_report: () => ({ json: report }),
    correct_day_payment(body) {
      const target = report.deliveries.find(d => d.deliveryId === body.p_delivery_id)!;
      Object.assign(target, { was: { method: target.method, amountCents: target.amountCents }, correctedBy: "Operador Teste",
        method: body.p_method, amountCents: body.p_amount_cents });
      return { json: recount(report) };
    },
    get_closed_days: () => ({ json: [report, dayReport(1440), dayReport(2880), dayReport(4320)].map((day, index) => ({
      id: `close-${index + 1}`, periodStart: day.periodStart, closedAt: day.periodEnd, automatic: index !== 2,
      closedBy: index === 2 ? "Operador Teste" : "Fechamento automático", deliveries: day.deliveries.length,
      collectedCents: day.payments.cashCents + day.payments.cardCents + day.payments.pixCents,
      corrected: day.deliveries.some(d => "was" in d) })) }),
  };
  const recorded = Object.fromEntries(Object.entries(handlers).map(([fn, run]) =>
    [fn, (body: Record<string, unknown>) => { calls.push({ fn, body }); return run(body); }]));
  return { state, schedule, calls, handlers: recorded, called: (fn: string) => calls.filter(call => call.fn === fn) };
}
