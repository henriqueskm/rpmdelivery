import { test } from "node:test";
import assert from "node:assert/strict";
import { readItemsJson, readReceiptItems } from "../../features/operations/order-items.ts";
import { readReceipt } from "../../lib/printing/receipt-text.ts";
import { emptyQueue, placeReceipt } from "../../lib/printing/printer-queue.ts";
import { parsePrintedOrders } from "../../lib/printing/printer-inbox.ts";
import { printedToIncoming } from "../../features/operations/live/printed-order.ts";
import { rpcFor } from "../../features/operations/live/commands.ts";
import type { NewOrder } from "../../features/operations/model.ts";

// Shapes of the receipt models the user brought (fictional data).
const CARDAPIO_WEB = [
  "PEDIDO #0148                  [ DELIVERY ]", "CLIENTE", "Nome: Lucas Oliveira", "Endereço: Av. Senador Lacerda Franco, 310",
  "------------------------------------------", "ITENS DO PEDIDO", "#1  2x X-Bacon Artesanal           R$ 64,00",
  "       + Ponto: Ao ponto", "       + Adicional: Cheddar cremoso R$ 8,00", "       Obs.: Sem picles em um dos lanches.", "",
  "#2  1x Porção Batata Rústica       R$ 22,00", "       + Molho: Maionese verde", "",
  "#3  1x Guaraná Antarctica 2L       R$ 14,00", "------------------------------------------", "RESUMO DE VALORES",
  "Subtotal:                          R$ 108,00", "TOTAL A COBRAR:                    R$ 105,00",
].join("\n");
const ANOTA_AI = [
  "DADOS DO CLIENTE", "Nome: Fernanda Costa", "Endereço: Rua Quintino Bocaiúva, 220", "------------------------------------------",
  "ITENS DO PEDIDO", "1x Pizza Grande (2 Sabores)        R$ 58,00", "   - 1/2 Calabresa Acebolada", "   - 1/2 Portuguesa",
  "   + Borda Recheada: Catupiry      R$  8,00", "   Obs.: Caprichar no orégano.", "",
  "1x Coca-Cola 2L                    R$ 15,00", "------------------------------------------", "VALORES E PAGAMENTO",
  "Subtotal:                          R$ 81,00",
].join("\n");

test("cupom do Cardápio Web: itens com quantidade, adicionais e observação, sem os preços", () => {
  assert.deepEqual(readReceiptItems(CARDAPIO_WEB), [
    { quantity: 2, name: "X-Bacon Artesanal", details: ["Ponto: Ao ponto", "Adicional: Cheddar cremoso", "Obs.: Sem picles em um dos lanches."] },
    { quantity: 1, name: "Porção Batata Rústica", details: ["Molho: Maionese verde"] },
    { quantity: 1, name: "Guaraná Antarctica 2L", details: [] },
  ]);
});

test("cupom do Anota AI: sabores e borda da pizza ficam embaixo dela", () => {
  assert.deepEqual(readReceiptItems(ANOTA_AI), [
    { quantity: 1, name: "Pizza Grande (2 Sabores)",
      details: ["1/2 Calabresa Acebolada", "1/2 Portuguesa", "Borda Recheada: Catupiry", "Obs.: Caprichar no orégano."] },
    { quantity: 1, name: "Coca-Cola 2L", details: [] },
  ]);
});

// 99Food's receipt as Windows prints it: every line 7 spaces in (the page margin).
const NOVENTA_E_NOVE = [
  "========================================", "                99Food", "         COMPROVANTE DE PEDIDO",
  "Pedido: #4829", "----------------------------------------", "QTD  ITEM                       VALOR",
  "----------------------------------------", "2x   X-Bacon Artesanal          R$ 56,00", "     + Hambúrguer 160g",
  "     - Sem tomate (no 2º lanche)", "1x   Porção Batata Frita P      R$ 16,00", "     + Cheddar e bacon",
  "1x   Guaraná Antarctica 1,5L    R$ 11,00", "----------------------------------------", "Subtotal:                       R$ 83,00",
  "TOTAL:                          R$ 79,00", "Forma de Pagamento:", "Pago Online via App (Pix)", "Dados do Cliente:",
  "Nome: Lucas Oliveira", "Tel: (11) 99642-8190", "Endereço: Rua Francisco Glicério, 412", "Bairro: Centro - Itatiba/SP",
  "----------------------------------------", "Obs. Cliente: Mandar bastante sachê de", "ketchup e maionese, por favor!",
].map(line => `       ${line}`).join("\n");

test("cupom da 99Food impresso com margem: os itens e a observação do cliente continuam saindo", () => {
  const expected = [
    { quantity: 2, name: "X-Bacon Artesanal", details: ["Hambúrguer 160g", "Sem tomate (no 2º lanche)"] },
    { quantity: 1, name: "Porção Batata Frita P", details: ["Cheddar e bacon"] },
    { quantity: 1, name: "Guaraná Antarctica 1,5L", details: [] },
  ];
  assert.deepEqual(readReceiptItems(NOVENTA_E_NOVE), expected);
  const reading = readReceipt(new TextEncoder().encode(NOVENTA_E_NOVE));
  assert.deepEqual(reading.items, expected);
  assert.equal(reading.order.notes, "Mandar bastante sachê de ketchup e maionese, por favor!");
  assert.equal(reading.order.customer, "Lucas Oliveira");
  // The Cardápio Web receipt, with the same margin, reads the same as without it.
  assert.deepEqual(readReceiptItems(CARDAPIO_WEB.split("\n").map(line => `       ${line}`).join("\n")), readReceiptItems(CARDAPIO_WEB));
});

test("cupom que termina na lista e item sem o x: \"2 X-Burguer\"", () => {
  assert.deepEqual(readReceiptItems("Nome: Mariana\n----------\nITENS DO PEDIDO\n1x Combo Burger Artesanal\n2 X-Burguer"), [
    { quantity: 1, name: "Combo Burger Artesanal", details: [] },
    { quantity: 2, name: "X-Burguer", details: [] },
  ]);
});

test("sem a seção de itens, ou com ela vazia, não há lista (o motoboy não vê nada)", () => {
  assert.equal(readReceiptItems("Nome: Ana\nEndereço: Rua A, 1\n2x Pizza"), null);
  assert.equal(readReceiptItems("ITENS\n----\nTOTAL: R$ 10,00"), null);
});

test("itens recebidos do programa da impressora: só o que dá para ler", () => {
  assert.deepEqual(readItemsJson([{ quantity: 2, name: " X-Salada ", details: ["Sem cebola", 3, ""] }, { quantity: 1 }, "x",
    { name: "Suco", quantity: 500 }]), [
    { quantity: 2, name: "X-Salada", details: ["Sem cebola"] },
    { quantity: 1, name: "Suco", details: [] },
  ]);
  assert.equal(readItemsJson(undefined), null);
  assert.equal(readItemsJson([{ quantity: 1 }]), null);
});

test("do cupom ao banco: os itens vão do programa da impressora ao painel e ao import_order", () => {
  const reading = readReceipt(new TextEncoder().encode(CARDAPIO_WEB.replace("CLIENTE", "CLIENTE\nTelefone: (11) 99876-5432")));
  assert.equal(reading.items?.length, 3);
  const queue = emptyQueue();
  placeReceipt(queue, { id: "job-1", receivedAt: new Date("2026-12-05T19:50:00Z"), fingerprint: "f1", app: "Balcão",
    order: reading.order, found: reading.found, payment: reading.payment, items: reading.items });
  // A reprint without the list (a copy cut short) keeps the items of the first one.
  placeReceipt(queue, { id: "job-2", receivedAt: new Date("2026-12-05T19:51:00Z"), fingerprint: "f1", app: "Balcão",
    order: reading.order, found: reading.found, payment: reading.payment, items: null });
  const [printed] = parsePrintedOrders(JSON.parse(JSON.stringify({ orders: queue.inbox })));
  assert.equal(printed.items?.[0].name, "X-Bacon Artesanal");
  const incoming = printedToIncoming(printed);
  assert.equal(incoming.origin.items?.length, 3);
  const order: NewOrder = { reference: "0148", customer: "Lucas Oliveira", phone: "(11) 99876-5432",
    address: "Av. Senador Lacerda Franco, 310", neighborhood: "Centro", complement: "", notes: "",
    orderedAt: Date.parse(printed.receivedAt), promisedMinutes: 60, origin: incoming.origin };
  const call = rpcFor({ type: "add", now: 0, order }, "store-1", {} as never, "req-1")!;
  assert.equal(call.fn, "import_order");
  assert.deepEqual(call.args.p_items, printed.items);
  // A receipt without a list sends no items at all.
  const bare = rpcFor({ type: "add", now: 0, order: { ...order, origin: { ...incoming.origin, items: undefined } } },
    "store-1", {} as never, "req-1")!;
  assert.equal("p_items" in bare.args, false);
});
