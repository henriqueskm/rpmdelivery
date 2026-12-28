import { test } from "node:test";
import assert from "node:assert/strict";
import { closeQuestion, dayTime, ordersLine, parseClosedDays, parseDayClose, parseDayReport, shiftLine } from "../../features/day-close/day-close.ts";
import { dayNotice, dayOf, minutesTo, nextCloseText } from "../../features/day-close/schedule.ts";
import { closedLine, dayPaymentText, dayTitle, dayTotals, nameList, occurrenceText, shortNames } from "../../features/day-close/summary-text.ts";

const report = {
  periodStart: "2026-11-24T13:00:00Z", periodEnd: "2026-11-25T04:10:00Z",
  couriers: [{ name: "Ana", deliveries: 3, shiftFeeCents: 3000, deliveryFeesCents: 1500, totalCents: 4500,
    cashCents: 5290, cardCents: 0, pixCents: 3000 }],
  orders: { received: 7, delivered: 5, cancelled: 1, waiting: 1, onTheWay: 0 },
  payments: { paid: 2, cashCents: 5290, cardCents: 0, pixCents: 3000, notInformed: 1 },
};

test("relatório do fechamento: o que foge do contrato é recusado", () => {
  assert.deepEqual(parseDayReport(report), report);
  assert.deepEqual(parseDayReport({ ...report, endedShifts: ["Bruno"], stillOut: [] }).endedShifts, ["Bruno"]);
  assert.throws(() => parseDayReport({ ...report, couriers: [{ ...report.couriers[0], cashCents: -1 }] }));
  assert.throws(() => parseDayReport({ ...report, orders: undefined }));
  assert.throws(() => parseDayReport({ ...report, periodEnd: "ontem" }));
  assert.throws(() => parseDayReport({ ...report, stillOut: "Ana" }));
  const close = parseDayClose({ openShifts: [{ shiftId: "s1", name: "Ana", status: "RETURNING", onRoute: true }], preview: report,
    closes: [{ id: "c1", periodStart: report.periodStart, closedAt: report.periodEnd, closedBy: "Bia" }] });
  assert.equal(close.closes[0].closedBy, "Bia");
  assert.throws(() => parseDayClose({ openShifts: [{ shiftId: "s1", name: "Ana", status: "ENDED", onRoute: false }], preview: report, closes: [] }));
});

test("o que a loja lê antes e depois de fechar", () => {
  assert.equal(shiftLine({ shiftId: "s", name: "Ana", status: "AVAILABLE", onRoute: false }), "Na fila");
  assert.equal(shiftLine({ shiftId: "s", name: "Ana", status: "PENDING", onRoute: false }), "Aguardando aprovação");
  assert.equal(shiftLine({ shiftId: "s", name: "Ana", status: "AVAILABLE", onRoute: true }), "Em rota: o turno continua até voltar");
  const line = (status: "AVAILABLE" | "RETURNING", onRoute: boolean) => ({ shiftId: "s", name: "x", status, onRoute });
  assert.equal(closeQuestion([line("AVAILABLE", false)]), "Encerra 1 turno e salva o relatório.");
  assert.equal(closeQuestion([line("AVAILABLE", false), line("AVAILABLE", false), line("RETURNING", true)]),
    "Encerra 2 turnos e salva o relatório. 1 motoboy em rota continua até voltar.");
  assert.equal(closeQuestion([]), "Nenhum turno para encerrar agora e salva o relatório.");
  assert.equal(ordersLine(report.orders), "7 pedidos recebidos · 5 entregues · 1 cancelado · 1 aguardando despacho");
  assert.equal(ordersLine({ received: 1, delivered: 1, cancelled: 0, waiting: 0, onTheWay: 2 }),
    "1 pedido recebido · 1 entregue · 2 em andamento");
  // Store time: 04:10 UTC is 01:10 in São Paulo, still the night of the 24th's shift.
  assert.equal(dayTime("2026-11-25T04:10:00Z"), "25/11 01:10");
});

const delivery = { deliveryId: "d1", courierId: "c1", reference: "101", at: "2026-11-25T01:00:00Z", customer: "Lia", neighborhood: null,
  method: "CASH" as const, amountCents: 5290, correctedBy: null };

test("relatório com as entregas: pagamentos fora do contrato são recusados", () => {
  const full = { ...report, deliveries: [delivery], waitingOrders: [{ reference: "9", neighborhood: null }],
    occurrences: [{ kind: "FAILED", reference: "101", courier: "Ana", reason: "OTHER", decision: null, deliveryStatus: "NEXT" }], waitedFor: ["Ana"] };
  assert.equal(parseDayReport(full).deliveries?.length, 1);
  assert.doesNotThrow(() => parseDayReport({ ...full, deliveries: [{ ...delivery, method: null, amountCents: null }] }));
  for (const wrong of [{ method: "PAID" }, { method: "CASH", amountCents: null }, { method: "CHEQUE" }, { customer: undefined }, { was: { method: "PIX", amountCents: null } }])
    assert.throws(() => parseDayReport({ ...full, deliveries: [{ ...delivery, ...wrong }] }));
  const day = { id: "c1", periodStart: report.periodStart, closedAt: report.periodEnd, closedBy: "Bia", automatic: false, deliveries: 3, collectedCents: 10, corrected: false };
  assert.equal(parseClosedDays([day]).length, 1);
  assert.throws(() => parseClosedDays([{ ...day, collectedCents: "10" }]));
});

test("quando o painel avisa do fechamento automático", () => {
  const due = Date.parse("2026-12-28T02:40:00Z"), minute = 60_000, iso = (ms: number) => new Date(ms).toISOString();
  const schedule = { dueAt: iso(due), plannedAt: iso(due), limitAt: iso(due + 180 * minute), closes: true, blockedBy: null };
  assert.equal(dayNotice(null, due), null);
  assert.equal(dayNotice(schedule, due - 11 * minute), null);
  assert.equal(dayNotice(schedule, due - 10 * minute), "soon");
  assert.equal(minutesTo(schedule.dueAt, due - 1), 1);
  assert.equal(dayNotice({ ...schedule, closes: false }, due - minute), null);
  // Due and free: it closes within a minute, nothing to say.
  assert.equal(dayNotice(schedule, due), null);
  assert.equal(dayNotice({ ...schedule, blockedBy: "ORDERS" }, due), "orders");
  assert.equal(dayNotice({ ...schedule, blockedBy: "ROUTES" }, due), "routes");
  const pushed = { ...schedule, dueAt: iso(due + 30 * minute) };
  assert.equal(dayNotice(pushed, due - 5 * minute), "postponed");
  assert.equal(dayNotice(pushed, due + 5 * minute), null);
  assert.equal(dayNotice(pushed, due + 21 * minute), "soon");
});

test("a noite pertence ao dia em que começou", () => {
  // Sunday 23:40 and Monday 00:30 in São Paulo: both end Sunday.
  assert.equal(dayTitle("2026-12-28T02:40:00Z"), "domingo, 27/12");
  assert.equal(dayTitle("2026-12-28T03:30:00Z"), "domingo, 27/12");
  assert.equal(new Date(dayOf("2026-12-28T17:00:00Z")).toISOString(), "2026-12-28T11:00:00.000Z");
  const sunday = Date.parse("2026-12-28T00:10:00Z");
  assert.equal(nextCloseText("2026-12-28T02:40:00Z", sunday), "hoje, domingo, às 23:40");
  assert.equal(nextCloseText("2026-12-28T03:30:00Z", sunday), "na madrugada de segunda, às 00:30");
  assert.equal(nextCloseText("2026-12-28T18:00:00Z", sunday), "amanhã, segunda, às 15:00");
});

test("o resumo em palavras e os totais", () => {
  assert.equal(nameList(["Ana", "Bia", "Caio"]), "Ana, Bia e Caio");
  assert.equal(shortNames(["A", "B", "C", "D"]), "A, B, C e D");
  assert.equal(shortNames(["A", "B", "C", "D", "E"]), "A, B, C e mais 2");
  assert.equal(closedLine({ ...report, automatic: true, waitedFor: ["Ana", "Bia"], stillOut: ["Bia"] }),
    "Fechado sozinho às 01:10, depois que Ana voltou. Conta desde 24/11, 10:00.");
  assert.equal(closedLine({ ...report, closedBy: "Bia" }), "Fechado por Bia às 01:10. Conta desde 24/11, 10:00.");
  assert.equal(dayPaymentText({ method: "PIX", amountCents: 123450 }), "Pix R$ 1.234,50");
  assert.equal(dayPaymentText({ method: null, amountCents: null }), "Não informado");
  // What was collected in cash is never taken from what the courier is paid.
  const totals = dayTotals({ ...report, deliveries: [delivery, { ...delivery, deliveryId: "d2", method: null, amountCents: null }] });
  assert.deepEqual([totals.deliveries, totals.collectedCents, totals.toPayCents], [3, 8290, 4500]);
  assert.deepEqual(totals.methods.map(m => m.orders), [1, 0, 0]);
  assert.deepEqual(totals.missing.map(d => d.deliveryId), ["d2"]);
  assert.equal(dayTotals(report).methods[0].orders, null);
  const failed = { kind: "FAILED" as const, reference: "1", courier: "Ana", reason: "ADDRESS_PROBLEM", decision: "RETRY", deliveryStatus: "DELIVERED" };
  assert.deepEqual(occurrenceText(failed), { what: "Problema no endereço", end: "Entregue depois", open: false });
  assert.equal(occurrenceText({ ...failed, kind: "MISSING_ITEMS", decision: null }).end, "Sem resposta da loja");
});
