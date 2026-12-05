import { test } from "node:test";
import assert from "node:assert/strict";
import { closedReports, isMissingItemsReport, openReports, paidOnline, parseRefund, resolutionText,
  type MissingItemsReport } from "../../features/operations/live/missing-items.ts";
import { parseBoard } from "../../features/operations/live/board.ts";

const report = (patch: Partial<MissingItemsReport> = {}): MissingItemsReport => ({
  id: "m-1", deliveryId: "d-1", routeId: "r-1", reference: "1048", customer: "Helena Prado", courierName: "Ana",
  items: [{ quantity: 1, name: "Guaraná 2L", details: [] }], reportedAt: "2026-12-05T19:00:00Z",
  paymentMethod: "CASH", amountDueCents: 4590, source: "PRINTER", resolution: null, refundCents: null,
  resolvedAt: null, replacementDeliveryId: null, replacementReference: null, ...patch,
});

test("valor do reembolso: com vírgula, ponto ou R$; nada de zero, texto ou valor absurdo", () => {
  assert.equal(parseRefund("12,50"), 1250);
  assert.equal(parseRefund("R$ 8"), 800);
  assert.equal(parseRefund("7.5"), 750);
  assert.equal(parseRefund(" 14,90 "), 1490);
  for (const wrong of ["", "doze", "0", "0,00", "12,505", "-3", "1.000,00", "999999"]) assert.equal(parseRefund(wrong), null, wrong);
});

test("abertas primeiro a mais antiga; resolvidas primeiro a mais recente", () => {
  const list = [report({ id: "b", reportedAt: "2026-12-05T19:05:00Z" }), report({ id: "a" }),
    report({ id: "c", resolution: "DONE", resolvedAt: "2026-12-05T19:10:00Z" }),
    report({ id: "d", resolution: "REFUND", refundCents: 1250, resolvedAt: "2026-12-05T19:20:00Z" })];
  assert.deepEqual(openReports(list).map(r => r.id), ["a", "b"]);
  assert.deepEqual(closedReports(list).map(r => r.id), ["d", "c"]);
  assert.deepEqual(openReports(undefined), []);
});

test("o que a loja fez, em palavras; pedido pago online não tem cobrança na porta", () => {
  assert.equal(resolutionText(report({ resolution: "SEND", replacementReference: "1048 faltou" })), "Enviado no pedido #1048 faltou");
  assert.equal(resolutionText(report({ resolution: "REFUND", refundCents: 1250 })), "Reembolso de R$ 12,50 ao cliente");
  assert.equal(resolutionText(report({ resolution: "DONE" })), "Resolvido pela loja");
  assert.equal(paidOnline(report()), false);
  assert.equal(paidOnline(report({ paymentMethod: "PAID", amountDueCents: null })), true);
  assert.equal(paidOnline(report({ paymentMethod: null, source: "IFOOD" })), true);
});

test("o painel recusa uma ocorrência que não sabe ler", () => {
  assert.equal(isMissingItemsReport(report()), true);
  assert.equal(isMissingItemsReport({ ...report(), items: [] }), false);
  assert.equal(isMissingItemsReport({ ...report(), resolution: "GIVE_UP" }), false);
  const board = { serverNow: "2026-12-05T19:30:00Z", restaurant: { defaultPromiseMinutes: 60, issueTimeoutMinutes: 10 },
    couriers: [], routes: [], orders: [], issues: [] };
  assert.notEqual(parseBoard({ ...board, missingItems: [report()] }), null);
  assert.notEqual(parseBoard(board), null);
  assert.equal(parseBoard({ ...board, missingItems: [{ id: "x" }] }), null);
});
