import { test, expect, type Page } from "@playwright/test";
import { openService } from "./support/integrations";
import { mockSupabase, testRestaurant, type RpcHandler } from "./support/supabase";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const cwLink = (status: "ACTIVE" | "PAUSED") => ({
  provider: "CARDAPIO_WEB", status, externalAccountId: "cw-1", externalAccountName: "Pizzaria da Vila (CW)",
  settings: {}, connectedAt: "2026-12-08T13:00:00Z", lastEventAt: new Date().toISOString(), lastErrorAt: null,
  lastError: null, received24h: 4, failed24h: 0, pendingActions: 0,
});

test("integrações: pelo menu da loja, iFood e os sistemas que vêm aí", async ({ page }) => {
  await mockSupabase(page, { existing: true });
  await signIn(page);
  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  await page.getByRole("dialog", { name: "Menu da loja" }).getByRole("link", { name: "Integrações" }).click();
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(page.getByRole("heading", { name: "Integrações", level: 1 })).toBeVisible();

  const ifood = page.getByRole("region", { name: "iFood" });
  await expect(ifood.getByText("Desligado", { exact: true })).toBeVisible();
  // Closed, a card is its name and its state; opened, it explains itself.
  await expect(ifood.getByText(/Quem liga o iFood/)).toBeHidden();
  await openService(page, "iFood");
  await expect(ifood.getByText(/Quem liga o iFood é a equipe do RpmDelivery/)).toBeVisible();
  const cardapioWeb = page.getByRole("region", { name: "Cardápio Web" });
  await expect(cardapioWeb.getByText("Desligado", { exact: true })).toBeVisible();
  await openService(page, "Cardápio Web");
  await expect(cardapioWeb.getByRole("button", { name: "Conectar ao Cardápio Web" })).toBeVisible();
  const anotaAi = page.getByRole("region", { name: "Anota AI" });
  await expect(anotaAi.getByText("Desligado", { exact: true })).toBeVisible();
  await openService(page, "Anota AI");
  await expect(anotaAi.getByRole("button", { name: "Ligar o Anota AI" })).toBeVisible();
  const suitable = page.getByRole("region", { name: "Suitable" });
  await expect(suitable.getByText("Em breve", { exact: true })).toBeVisible();
  await expect(suitable.getByRole("button")).toHaveCount(0);

  // Phone width: nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("integrações: o dono pausa, liga de novo e desliga (perguntando antes)", async ({ page }) => {
  const calls: Record<string, unknown>[] = [];
  let link: ReturnType<typeof cwLink> | null = cwLink("ACTIVE");
  const handlers: Record<string, RpcHandler> = {
    get_store_integrations: () => ({ json: { canManage: true, integrations: link ? [link] : [], attention: [],
      ifood: { linked: true, lastReadAt: new Date().toISOString() } } }),
    set_store_integration_paused: body => {
      calls.push({ name: "pause", ...body });
      link = cwLink(body.p_paused ? "PAUSED" : "ACTIVE");
      return { json: link.status };
    },
    disconnect_store_integration: body => { calls.push({ name: "disconnect", ...body }); link = null; return { json: "DISCONNECTED" }; },
  };
  await mockSupabase(page, { existing: true, rpc: handlers });
  await signIn(page);
  await page.goto("/integracoes");

  await expect(page.getByRole("region", { name: "iFood" }).getByText("Ligado", { exact: true })).toBeVisible();
  const card = page.getByRole("region", { name: "Cardápio Web" });
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  await expect(card.getByText(/Último pedido ou aviso às/)).toBeVisible();
  await openService(page, "Cardápio Web");
  await expect(card.getByText("Conta: Pizzaria da Vila (CW)")).toBeVisible();

  await card.getByRole("button", { name: "Pausar" }).click();
  await expect(card.getByText("Pausado", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Ligar de novo" }).click();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  expect(calls.slice(0, 2)).toEqual([
    { name: "pause", p_restaurant_id: testRestaurant.id, p_provider: "CARDAPIO_WEB", p_paused: true },
    { name: "pause", p_restaurant_id: testRestaurant.id, p_provider: "CARDAPIO_WEB", p_paused: false },
  ]);

  await card.getByRole("button", { name: "Desligar" }).click();
  const confirm = card.getByRole("group", { name: "Desligar Cardápio Web" });
  await expect(confirm.getByText(/Os pedidos que já entraram continuam/)).toBeVisible();
  await confirm.getByRole("button", { name: "Cancelar" }).click();
  expect(calls).toHaveLength(2);
  await card.getByRole("button", { name: "Desligar" }).click();
  await card.getByRole("button", { name: "Sim, desligar" }).click();
  await expect(card.getByText("Desligado", { exact: true })).toBeVisible();
  expect(calls[2]).toEqual({ name: "disconnect", p_restaurant_id: testRestaurant.id, p_provider: "CARDAPIO_WEB" });
});

test("integrações: o operador só consulta; o que pede atenção aparece no painel", async ({ page }) => {
  const attention = [{ id: 3, provider: "SAIPOS", eventType: "ORDER_CANCELLED_ON_ROUTE", externalOrderId: "OD-77",
    orderId: null, at: new Date().toISOString() }];
  const pinged: unknown[] = [];
  await mockSupabase(page, { existing: true, role: "OPERATOR",
    outbox: body => { pinged.push(body); return { json: { sent: 0 } }; },
    rpc: { get_store_integrations: () => ({ json: { canManage: false, attention, ifood: null,
      integrations: [{ ...cwLink("ACTIVE"), provider: "SAIPOS", externalAccountName: null }] } }) } });
  await signIn(page);

  // The panel: the warning, and the outbox asked to send what waits.
  const banner = page.getByRole("alert").filter({ hasText: "O Saipos cancelou um pedido (pedido OD-77) que já está em rota. Avise o motoboy." });
  await expect(banner).toBeVisible();
  await expect.poll(() => pinged).toEqual([{ restaurantId: testRestaurant.id }]);
  await banner.getByRole("button", { name: "Entendi" }).click();
  await expect(banner).toHaveCount(0);

  await page.goto("/integracoes");
  await expect(page.getByText("Somente o dono ou um gerente da loja liga, pausa ou desliga integrações.")).toBeVisible();
  const card = page.getByRole("region", { name: "Saipos" });
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  await openService(page, "Saipos");
  await expect(card.getByRole("button", { name: /Pausar|Desligar|Gerar/ })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "OD-77" })).toBeVisible();
});
