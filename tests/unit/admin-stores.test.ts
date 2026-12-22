import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, daysBetween, dropPercent, formatPhone, lastUse, logText, orderSources, parseFee, parseOverview, searchStores,
  statusLabel, storeIssues, storePlace, totals, whatsappLink, type AdminStore,
} from "../../features/admin/stores.ts";
import { describeBrowser } from "../../features/feedback/browser.ts";

const now = "2026-12-22T15:00:00Z";
const today = "2026-12-22";
const store = (extra: Partial<AdminStore> = {}): AdminStore => ({
  id: "s-1", name: "Cantina São João", address: "Rua A, 1", phone: "+5511987650001", status: "ACTIVE", createdAt: "2026-11-01T12:00:00Z",
  ownerName: "Ana", ownerEmail: "ana@example.test", emailConfirmed: true, trialEndsOn: null, feeCents: null, dueOn: null, note: "",
  reviewedAt: "2026-11-01T13:00:00Z", last30: 100, previous30: 100, days: Array(14).fill(3), lastUseAt: "2026-12-22T14:58:00Z",
  couriers: 2, openRoutes: 0, sources: [], integrations: [], samePhone: null, log: [], ...extra,
});
const issues = (...stores: AdminStore[]) => storeIssues({ now, today, stores, feedback: [] }).map(item => item.text);

test("dias do calendário atravessam mês e ano", () => {
  assert.equal(addDays("2026-12-22", 15), "2027-01-06");
  assert.equal(daysBetween("2026-12-22", "2027-01-06"), 15);
  assert.equal(daysBetween("2026-12-22", "2026-12-20"), -2);
});

test("situação da loja conta os dias do teste, até o último dia inclusive", () => {
  assert.equal(statusLabel(store(), today), "Ativa");
  assert.equal(statusLabel(store({ trialEndsOn: "2026-12-23" }), today), "Teste, 1 dia");
  assert.equal(statusLabel(store({ trialEndsOn: today }), today), "Teste até hoje");
  assert.equal(statusLabel(store({ trialEndsOn: "2026-12-21" }), today), "Teste acabou");
  assert.equal(statusLabel(store({ status: "SUSPENDED", trialEndsOn: today }), today), "Suspensa");
});

test("último uso", () => {
  assert.equal(lastUse(store(), now), "agora");
  assert.equal(lastUse(store({ lastUseAt: "2026-12-22T14:20:00Z" }), now), "há 40 min");
  assert.equal(lastUse(store({ lastUseAt: "2026-12-22T09:00:00Z" }), now), "há 6 h");
  assert.equal(lastUse(store({ lastUseAt: "2026-12-21T12:00:00Z" }), now), "há 1 dia");
  assert.equal(lastUse(store({ lastUseAt: null }), now), "nunca usou");
});

test("atenção: dinheiro e erro primeiro, uma loja parada não repete a queda", () => {
  assert.deepEqual(issues(store()), []);
  assert.deepEqual(issues(store({ status: "SUSPENDED", dueOn: "2026-12-01", feeCents: 100 })), []);
  assert.deepEqual(issues(store({ trialEndsOn: today }), store({ dueOn: "2026-12-21", feeCents: 9900 })),
    ["Mensalidade venceu em 21/12", "Teste grátis termina hoje"]);
  assert.deepEqual(issues(store({ dueOn: today, feeCents: 9900 })), [], "vence hoje ainda não venceu");
  assert.deepEqual(issues(store({ last30: 40, lastUseAt: "2026-12-18T12:00:00Z" })), ["Sem nenhum pedido há 4 dias"]);
  assert.deepEqual(issues(store({ last30: 40 })), ["Entregas caíram 60% em 30 dias"]);
  assert.deepEqual(issues(store({ lastUseAt: null, last30: 0, previous30: 0, reviewedAt: "2026-12-19T12:00:00Z" })),
    ["Liberada há 3 dias, ainda sem nenhum pedido"]);
  assert.match(issues(store({ integrations: [{ provider: "SAIPOS", errorAt: "2026-12-22T12:00:00Z" }] }))[0], /^Saipos com erro desde 22\/12, 09:00/);
});

test("queda só conta para loja com movimento", () => {
  assert.equal(dropPercent(store({ previous30: 20, last30: 0 })), 0);
  assert.equal(dropPercent(store({ previous30: 100, last30: 80 })), 0);
  assert.equal(dropPercent(store({ previous30: 100, last30: 75 })), 25);
});

test("totais só das lojas ativas; custo de R$ 0,44 por entrega", () => {
  assert.deepEqual(totals([store({ feeCents: 19900 }), store({ last30: 50 }), store({ status: "SUSPENDED", feeCents: 5000 })]),
    { active: 2, today: 6, last30: 150, feesCents: 19900, costCents: 6600 });
});

test("busca ignora acento e nunca traz loja esperando", () => {
  const stores = [store(), store({ id: "s-2", name: "Pizza", trialEndsOn: today }), store({ id: "s-3", name: "Nova", status: "PENDING" })];
  assert.deepEqual(searchStores(stores, "all", "sao joao").map(item => item.id), ["s-1"]);
  assert.deepEqual(searchStores(stores, "all", "").map(item => item.id), ["s-1", "s-2"]);
  assert.deepEqual(searchStores(stores, "trial", "").map(item => item.id), ["s-2"]);
  assert.deepEqual(searchStores(stores, "active", "").map(item => item.id), ["s-1"]);
});

test("valor da mensalidade digitado do jeito brasileiro", () => {
  assert.equal(parseFee("199"), 19900);
  assert.equal(parseFee("R$ 1.250,50"), 125050);
  assert.equal(parseFee("199.90"), 19990);
  for (const wrong of ["", "0", "abc", "-5", "1,999", "199,"]) assert.equal(parseFee(wrong), null, wrong);
});

test("lista mostra bairro e cidade, não a rua", () => {
  assert.equal(storePlace("Rua A, 120, Vila Madalena, São Paulo - SP, 05400-000, Brasil"), "Vila Madalena, São Paulo - SP");
  assert.equal(storePlace("Rua das Flores, 120, São Paulo"), "São Paulo");
  assert.equal(storePlace("Praça da Matriz"), "Praça da Matriz");
});

test("contato, origem dos pedidos e histórico", () => {
  assert.equal(whatsappLink("+5511987650001"), "https://wa.me/5511987650001");
  assert.equal(whatsappLink(null), null);
  assert.equal(whatsappLink("123"), null);
  assert.equal(formatPhone("+5511987650001"), "(11) 98765-0001");
  assert.deepEqual(orderSources(store({ integrations: [{ provider: "IFOOD", errorAt: null }], sources: ["IFOOD", "PRINTER"] })), ["iFood", "Impressora"]);
  assert.equal(logText({ action: "SUSPENDED", detail: "Pediu pausa", at: now }), "Suspensa por você: Pediu pausa");
});

test("resposta fora do formato não chega à tela", () => {
  assert.equal(parseOverview(null), null);
  assert.equal(parseOverview({ now, today, stores: [{ id: 1 }], feedback: [] }), null);
  assert.ok(parseOverview({ now, today, stores: [store()], feedback: [] }));
});

test("navegador de quem relatou, sem o texto técnico", () => {
  const webkit = "AppleWebKit/537.36 (KHTML, like Gecko)";
  assert.equal(describeBrowser(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${webkit} Chrome/131.0.0.0 Safari/537.36`), "Chrome 131 no Windows");
  assert.equal(describeBrowser(`Mozilla/5.0 (Windows NT 10.0) ${webkit} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`), "Edge 131 no Windows");
  assert.equal(describeBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1"), "Safari 18 no iPhone/iPad");
  assert.equal(describeBrowser(""), "Navegador desconhecido");
});
