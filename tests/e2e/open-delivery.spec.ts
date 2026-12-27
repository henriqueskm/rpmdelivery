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

const MERCHANT = "e1b2c3d4-0000-4000-8000-00000000abcd";
const saiposLink = {
  provider: "SAIPOS", status: "ACTIVE", externalAccountId: MERCHANT, externalAccountName: null, settings: {},
  connectedAt: "2026-12-08T13:00:00Z", lastEventAt: null, lastErrorAt: null, lastError: null,
  received24h: 0, failed24h: 0, pendingActions: 0,
};
const credentials = (n: number) => ({ clientId: `rpm_cliente${n}abcdefgh`, clientSecret: `segredo-de-teste-${n}-`.padEnd(43, "x"),
  baseUrl: "http://127.0.0.1:54321/functions/v1/open-delivery/saipos" });

test("Saipos: o dono cola o Merchant ID, gera as credenciais, vê uma vez e liga", async ({ page }) => {
  let linked = false;
  const asked: unknown[] = [];
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: () => ({ json: { canManage: true, attention: [], ifood: null, integrations: linked ? [saiposLink] : [] } }),
  } });
  await page.route("http://127.0.0.1:54321/functions/v1/open-delivery-connect", async route => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    const body = route.request().postDataJSON() as { merchantId: string };
    asked.push(body);
    if (body.merchantId === "ja-de-outra-loja") return route.fulfill({ status: 409, json: { error: "RPM_INTEGRATION_TAKEN" }, headers: cors });
    linked = true;
    return route.fulfill({ status: 200, json: credentials(asked.length), headers: cors });
  });
  await signIn(page);
  await page.goto("/integracoes");

  const card = page.getByRole("region", { name: "Saipos" });
  await expect(card.getByText("Desligado", { exact: true })).toBeVisible();
  await openService(page, "Saipos");
  await expect(card.getByText(/Deixe esse cadastro aberto até salvar/)).toBeVisible();
  const field = card.getByLabel("Merchant ID");
  const generate = card.getByRole("button", { name: "Gerar credenciais" });
  await expect(generate).toBeDisabled();
  await field.fill("com espaço");
  await expect(generate).toBeDisabled();

  await field.fill("ja-de-outra-loja");
  await generate.click();
  await expect(card.getByRole("alert")).toHaveText("Esse Merchant ID já está ligado a outra loja do RpmDelivery.");

  await field.fill(` ${MERCHANT} `);
  await generate.click();
  const shown = card.getByRole("group", { name: "Credenciais para a Saipos" });
  await expect(shown.getByText(credentials(2).clientId)).toBeVisible();
  await expect(shown.getByText(credentials(2).clientSecret)).toBeVisible();
  await expect(shown.getByText(/o Client Secret não aparece de novo/)).toBeVisible();
  expect(asked[1]).toEqual({ restaurantId: testRestaurant.id, provider: "SAIPOS", merchantId: MERCHANT });

  // Leaving and coming back (the page reloads its data and remounts the card): still shown until confirmed.
  await page.getByRole("link", { name: "Voltar à operação" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  await expect(shown.getByText(credentials(2).clientSecret)).toBeVisible();

  // Phone width: the long secret wraps, nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await shown.getByRole("button", { name: "Pronto, já colei" }).click();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  await expect(card.getByText(MERCHANT)).toBeVisible();
  await expect(card.getByText(credentials(2).clientSecret)).toHaveCount(0);

  // New credentials: asked first, then shown once more.
  await card.getByRole("button", { name: "Gerar novas credenciais" }).click();
  const confirm = card.getByRole("group", { name: "Gerar novas credenciais" });
  await expect(confirm.getByText(/As atuais param de valer na hora/)).toBeVisible();
  await confirm.getByRole("button", { name: "Gerar novas" }).click();
  await expect(card.getByRole("group", { name: "Credenciais para a Saipos" }).getByText(credentials(3).clientId)).toBeVisible();
  expect(asked[2]).toEqual({ restaurantId: testRestaurant.id, provider: "SAIPOS", merchantId: MERCHANT });
});

test("Saipos: o operador vê o Merchant ID, sem gerar credenciais; Suitable ainda em breve", async ({ page }) => {
  await mockSupabase(page, { existing: true, role: "OPERATOR", rpc: {
    get_store_integrations: () => ({ json: { canManage: false, attention: [], ifood: null, integrations: [saiposLink] } }),
  } });
  await signIn(page);
  await page.goto("/integracoes");
  const card = page.getByRole("region", { name: "Saipos" });
  await openService(page, "Saipos");
  await expect(card.getByText(MERCHANT)).toBeVisible();
  await expect(card.getByRole("button", { name: /Pausar|Desligar|Gerar/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Suitable" }).getByText("Em breve", { exact: true })).toBeVisible();
});
