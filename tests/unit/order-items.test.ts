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

/** A list under "ITENS DO PEDIDO", closed by the total, as "2x X-Bacon [detail | detail]". */
const listed = (...lines: string[]) => (readReceiptItems(["ITENS DO PEDIDO", ...lines, "TOTAL: R$ 50,00", "1x Nunca"].join("\n")) ?? [])
  .map(item => `${item.quantity}x ${item.name}${item.details.length ? ` [${item.details.join(" | ")}]` : ""}`);

test("modelo de cupom do iFood: item, ponto e observação", () => {
  assert.deepEqual(listed("1x X-Bacon Artesanal                   R$ 34,90", "   + Ponto da carne: Ao ponto",
    "   * OBS: Tirar o tomate, por favor.", "----------"),
  ["1x X-Bacon Artesanal [Ponto da carne: Ao ponto | OBS: Tirar o tomate, por favor.]"]);
});

test("outros títulos de lista também abrem os itens", () => {
  for (const title of ["ITENS (3)", "Itens (3 itens)", "ITENS: 3", "=== ITENS ===", "DETALHES DO PEDIDO", "Lista de itens", "Produtos do pedido",
    "Qtde  Descrição          Valor", "QTD. PRODUTO", "Quant. Item  Total"])
    assert.deepEqual(readReceiptItems(`${title}\n1x X-Bacon   R$ 30,00\nTOTAL: R$ 30,00`), [{ quantity: 1, name: "X-Bacon", details: [] }], title);
  // A title with no items below it (the order's data) does not hide the list that comes later.
  assert.deepEqual(readReceiptItems("DETALHES DO PEDIDO\nCliente: Ana\nITENS\n2x Suco\nTotal: R$ 10,00"), [{ quantity: 2, name: "Suco", details: [] }]);
  // The second copy on the same paper does not double the items.
  assert.deepEqual(readReceiptItems("ITENS\n1x Suco\nTOTAL 10\nITENS\n1x Suco\nTOTAL 10"), [{ quantity: 1, name: "Suco", details: [] }]);
});

test("observação que começa com Cliente, Total ou Entrega não esconde os itens seguintes", () => {
  assert.deepEqual(listed("1x X-Bacon", "   Cliente pediu sem sal", "   Total sem cebola", "   Entrega no portão", "1x Coca"),
    ["1x X-Bacon [Cliente pediu sem sal | Total sem cebola | Entrega no portão]", "1x Coca"]);
  assert.deepEqual(listed("1x X-Bacon", "Cliente pediu sem sal", "1x Coca"), ["1x X-Bacon [Cliente pediu sem sal]", "1x Coca"], "sem recuo");
  // The real ends still close the list, centered or not, with or without the colon.
  for (const end of ["Cliente: Ana", "CLIENTE", "CLIENTE ANA SOUZA", "Entrega: Delivery", "Entrega            R$ 7,00", "      TOTAL      30,00",
    "TOTAL A COBRAR / PAGO:   R$ 30,00", "Desconto (Cupom X):  -R$ 10,00", "     FORMA DE PAGAMENTO", "Total 30", "   Obrigado pela preferência!"])
    assert.deepEqual(readReceiptItems(`ITENS\n1x X-Bacon\n${end}\nRua das Flores`), [{ quantity: 1, name: "X-Bacon", details: [] }], end);
});

test("quantidade colada, minúscula sem o x e acima de 99", () => {
  assert.deepEqual(listed("2xPizza  30,00", "3X-Burguer", "1x coca"), ["2x Pizza", "3x X-Burguer", "1x coca"]);
  assert.deepEqual(listed("2 pizza calabresa  30,00", "1 Coca  10,00", "150 coxinha  80,00"),
    ["2x pizza calabresa", "1x Coca", "1x coxinha (150 unidades)"]);
  assert.deepEqual(listed("100x Coxinha  80,00"), ["1x Coxinha (100 unidades)"], "o banco guarda até 99: o número vai no nome");
  // The end of a wrapped line is not an item.
  assert.deepEqual(listed("1x Marmita", "   Obs: cortar em", "2 partes por favor", "1x Refrigerante lata", "350 ml   R$ 5,00"),
    ["1x Marmita [Obs: cortar em | 2 partes por favor]", "1x Refrigerante lata [350 ml]"]);
});

test("adicional com quantidade fica embaixo do item dele", () => {
  assert.deepEqual(listed("1x X-Bacon", " 2x Bacon extra", "1x Coca"), ["1x X-Bacon [2x Bacon extra]", "1x Coca"], "um espaço de recuo");
  assert.deepEqual(listed("1x X-Bacon", "+2x Bacon extra", "-Sem cebola", "1x Coca"), ["1x X-Bacon [2x Bacon extra | Sem cebola]", "1x Coca"]);
  assert.deepEqual(listed("1x X-Bacon", "2x Adicional Bacon", "1x Coca"), ["1x X-Bacon [2x Adicional Bacon]", "1x Coca"]);
  assert.deepEqual(listed("#1 1x X-Bacon", "2x Bacon extra", "#2 1x Coca"), ["1x X-Bacon [2x Bacon extra]", "1x Coca"], "itens numerados");
  assert.deepEqual(listed("1x X-Bacon", "Adicionais:", "2x Bacon extra", "", "1x Coca"), ["1x X-Bacon [Adicionais: | 2x Bacon extra]", "1x Coca"]);
  // Quantities lined up on the right are all items.
  assert.deepEqual(listed(" 1x X-Bacon", "10x Coca", " 2x Suco"), ["1x X-Bacon", "10x Coca", "2x Suco"]);
});

test("mais de 12 adicionais: dividem a linha em vez de sumir", () => {
  const [item] = readReceiptItems(["ITENS", "1x Açaí", ...Array.from({ length: 15 }, (_, at) => `   + Adicional ${at + 1}`)].join("\n"))!;
  assert.equal(item.details.length, 8);
  assert.equal(item.details[0], "Adicional 1 · Adicional 2");
  assert.equal(item.details[7], "Adicional 15");
});

test("preço em linha própria e colunas de unitário e total saem", () => {
  assert.deepEqual(listed("2x X-Bacon  15,00  30,00", "1x Coca", "              R$ 8,00", "   + Gelo (R$ 1,00)"), ["2x X-Bacon", "1x Coca [Gelo]"]);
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
