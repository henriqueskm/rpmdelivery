import { test, expect, type Page } from "@playwright/test";
import { openService } from "./support/integrations";
import { mockSupabase, testRestaurant } from "./support/supabase";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const PAGE_ID = "64f0c1a2b3c4d5e6f7a8b9c0";
const KEY = "chave-de-teste-da-loja-0123456789";
const anotaLink = (statusSync: boolean) => ({
  provider: "ANOTA_AI", status: "ACTIVE", externalAccountId: PAGE_ID, externalAccountName: null, settings: { statusSync },
  connectedAt: "2026-12-21T13:00:00Z", lastEventAt: null, lastErrorAt: null, lastError: null,
  received24h: 0, failed24h: 0, pendingActions: 0,
});

test("Anota AI: o dono cola o ID da loja e a Chave de integração e liga", async ({ page }) => {
  let linked: boolean | null = null;
  const asked: Record<string, unknown>[] = [];
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: () => ({ json: { canManage: true, attention: [], ifood: null,
      integrations: linked === null ? [] : [anotaLink(linked)] } }),
  } });
  await page.route("http://127.0.0.1:54321/functions/v1/anota-ai-connect", async route => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    const body = route.request().postDataJSON() as Record<string, unknown>;
    asked.push(body);
    if (body.pageToken === "chave-recusada-pelo-anota-ai") return route.fulfill({ status: 422, json: { error: "ANOTA_AI_LINK_REFUSED" }, headers: cors });
    linked = body.finalize === true;
    return route.fulfill({ status: 200, json: { ok: true, status: "ACTIVE" }, headers: cors });
  });
  await signIn(page);
  await page.goto("/integracoes");

  const card = page.getByRole("region", { name: "Anota AI" });
  await expect(card.getByText("Desligado", { exact: true })).toBeVisible();
  await openService(page, "Anota AI");
  await expect(card.getByText(/Configuração Geral → Integrações/)).toBeVisible();
  const id = card.getByLabel("ID da loja");
  const key = card.getByLabel("Chave de integração", { exact: true });
  const link = card.getByRole("button", { name: "Ligar o Anota AI" });
  await expect(key).toHaveAttribute("type", "password");
  await expect(link).toBeDisabled();
  await id.fill("com espaço");
  await key.fill(KEY);
  await expect(link).toBeDisabled();
  await id.fill(PAGE_ID);
  await key.fill("curta");
  await expect(link).toBeDisabled();

  await key.fill("chave-recusada-pelo-anota-ai");
  await link.click();
  await expect(card.getByRole("alert")).toHaveText("O Anota AI recusou a Chave de integração. Copie de novo do Anota AI e tente outra vez.");

  // Phone width: the form fits, nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await key.fill(` ${KEY} `);
  const finalize = card.getByRole("checkbox", { name: "Marcar como finalizado no Anota AI quando o motoboy entregar" });
  await expect(finalize).toBeChecked();
  await link.click();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  expect(asked[1]).toEqual({ restaurantId: testRestaurant.id, pageId: PAGE_ID, pageToken: KEY, finalize: true });
  await expect(card.getByText(PAGE_ID)).toBeVisible();
  await expect(card.getByText(/o pedido vira Finalizado no Anota AI/)).toBeVisible();
  await expect(card.getByText(KEY)).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Pausar" })).toBeVisible();
});

test("Anota AI: loja com PDV liga sem finalizar os pedidos no Anota AI", async ({ page }) => {
  let linked: boolean | null = null;
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: () => ({ json: { canManage: true, attention: [], ifood: null,
      integrations: linked === null ? [] : [anotaLink(linked)] } }),
  } });
  await page.route("http://127.0.0.1:54321/functions/v1/anota-ai-connect", async route => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    linked = (route.request().postDataJSON() as { finalize: boolean }).finalize;
    return route.fulfill({ status: 200, json: { ok: true, status: "ACTIVE" }, headers: cors });
  });
  await signIn(page);
  await page.goto("/integracoes");

  const card = page.getByRole("region", { name: "Anota AI" });
  await openService(page, "Anota AI");
  await card.getByLabel("ID da loja").fill(PAGE_ID);
  await card.getByLabel("Chave de integração", { exact: true }).fill(KEY);
  await card.getByRole("checkbox", { name: /Marcar como finalizado/ }).uncheck();
  await card.getByRole("button", { name: "Ligar o Anota AI" }).click();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  expect(linked).toBe(false);
  await expect(card.getByText(/O RpmDelivery não finaliza os pedidos no Anota AI/)).toBeVisible();
});
