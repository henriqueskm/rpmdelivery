import { test } from "node:test";
import assert from "node:assert/strict";
import { IFOOD_WAIT_MS, orderNumber, sortPrinted } from "../../features/operations/live/printed-ifood.ts";
import type { PrintedOrder } from "../../lib/printing/printer-inbox.ts";

const now = Date.parse("2026-11-30T21:00:00Z");
const receipt = (id: string, order: PrintedOrder["order"], secondsAgo = 10): PrintedOrder => ({
  id, receivedAt: new Date(now - secondsAgo * 1000).toISOString(), externalId: `${order.reference ?? id} · 30/11/2026`,
  app: "Gestor iFood", order, found: ["customer", "address"],
});
const ifoodReceipt = (id: string, reference: string, secondsAgo?: number) =>
  receipt(id, { customer: "Ana", address: "Rua A, 1", contact: "0800 718 2283 ID: 12345678", reference }, secondsAgo);
const ids = (list: PrintedOrder[]) => list.map(item => item.id);

test("número do pedido: # e zeros à esquerda não mudam o número", () => {
  assert.equal(orderNumber("#08287"), "8287");
  assert.equal(orderNumber("Pedido 8287"), "8287");
  assert.equal(orderNumber("ABC"), "abc");
  assert.equal(orderNumber("  "), null);
  assert.equal(orderNumber(undefined), null);
});

test("cupom do iFood que já chegou direto do iFood sai da impressora sem salvar de novo", () => {
  const sorted = sortPrinted([ifoodReceipt("p1", "#8287")], true, ["8287"], now);
  assert.deepEqual([ids(sorted.offer), ids(sorted.held), ids(sorted.duplicates)], [[], [], ["p1"]]);
});

test("impressora mais rápida que o iFood: o cupom espera até 90 s pelo pedido direto", () => {
  const early = sortPrinted([ifoodReceipt("p1", "8287", 20)], true, [], now);
  assert.deepEqual([ids(early.offer), ids(early.held)], [[], ["p1"]]);
  const late = sortPrinted([ifoodReceipt("p1", "8287", IFOOD_WAIT_MS / 1000 + 1)], true, [], now);
  assert.deepEqual([ids(late.offer), ids(late.held)], [["p1"], []], "o iFood não trouxe: a loja não perde o pedido");
});

test("sem iFood direto (loja sem vínculo ou falhando) a impressora segue como antes", () => {
  const sorted = sortPrinted([ifoodReceipt("p1", "8287")], false, ["8287"], now);
  assert.deepEqual([ids(sorted.offer), ids(sorted.held), ids(sorted.duplicates)], [["p1"], [], []]);
});

test("cupom com celular do cliente (site, balcão) ou sem número nunca é segurado", () => {
  const own = receipt("p2", { customer: "Bia", phone: "11987654321", address: "Rua B, 2", reference: "8287" });
  const noNumber = receipt("p3", { customer: "Caio", address: "Rua C, 3", contact: "0800 718 2283" });
  const sorted = sortPrinted([own, noNumber], true, ["8287"], now);
  assert.deepEqual(ids(sorted.offer), ["p2", "p3"]);
});

test("cupom de outro app com número diferente espera e depois aparece", () => {
  const sorted = sortPrinted([ifoodReceipt("p4", "7", 5), ifoodReceipt("p5", "9", 200)], true, ["8287"], now);
  assert.deepEqual([ids(sorted.offer), ids(sorted.held)], [["p5"], ["p4"]]);
});
