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

// Voltar à aba faz o Supabase conferir a sessão e avisar SIGNED_IN para a mesma conta.
// Isso não é login novo: a tela fica como estava, sem voltar ao "carregando". Antes da correção,
// a tela conferia a conta de novo (/auth/v1/user) e remontava logo em seguida.
async function leaveAndComeBack(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(1000);
}

test("voltar à aba não recarrega o painel nem apaga o que estava na tela", async ({ page }) => {
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: () => ({ json: { canManage: true, attention: [], ifood: null, integrations: [] } }),
  } });
  let userChecks = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/auth/v1/user") userChecks += 1;
  });
  await signIn(page);

  // Painel da operação: o menu da loja aberto continua aberto.
  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  const menu = page.getByRole("dialog", { name: "Menu da loja" });
  await expect(menu).toBeVisible();
  const checked = userChecks;
  await leaveAndComeBack(page);
  expect(userChecks).toBe(checked);
  await expect(menu).toBeVisible();
  await expect(page.getByText(/Preparando seu espaço|Carregando a operação/)).toHaveCount(0);

  // Integrações: o que foi digitado continua no campo.
  await menu.getByRole("link", { name: "Integrações" }).click();
  await expect(page).toHaveURL(/\/integracoes$/);
  const field = (await openService(page, "Saipos")).getByLabel("Merchant ID");
  await field.fill("e1b2c3d4-0000-4000-8000-00000000abcd");
  const before = userChecks;
  await leaveAndComeBack(page);
  expect(userChecks).toBe(before);
  await expect(field).toHaveValue("e1b2c3d4-0000-4000-8000-00000000abcd");
});
