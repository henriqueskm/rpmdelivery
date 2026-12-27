import { test, expect, type Page } from "@playwright/test";
import { emptyBoard, mockSupabase, testRestaurant } from "./support/supabase";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
const storeMenu = (page: Page) => page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` });
/** A gate the test opens when it has seen what shows meanwhile. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { open, opened };
}

test("o painel mostra o esqueleto enquanto o primeiro quadro não chega", async ({ page }) => {
  const board = gate();
  await mockSupabase(page, { existing: true, rpc: {
    get_operations_board: async () => { await board.opened; return { json: emptyBoard() }; },
  } });
  await signIn(page);
  await expect(page.getByRole("status").filter({ hasText: "Carregando a operação da loja…" })).toBeAttached();
  await expect(page.locator(".panel-skeleton .ops-panel").first()).toBeVisible();
  await expect(storeMenu(page)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("esqueleto-painel.png") });
  board.open();
  await expect(page.locator(".panel-skeleton")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Central de operações" })).toBeAttached();
});

test("quem usa o mapa inteiro nunca vê o esqueleto das colunas", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error" && /hydrat|#418|#425/i.test(message.text())) errors.push(message.text()); });
  page.on("pageerror", error => errors.push(error.message));
  const board = gate();
  const scripts = gate();
  await page.addInitScript(() => window.localStorage.setItem("rpm:panel-layout", "map"));
  await mockSupabase(page, { existing: true, rpc: {
    get_operations_board: async () => { await board.opened; return { json: emptyBoard() }; },
  } });
  await signIn(page);
  const map = page.locator(".panel-skeleton-map");
  const columns = page.locator(".panel-skeleton .ops-workspace");
  // The page as the server sent it: none of the app's scripts has arrived yet.
  await page.route("**/_next/static/**/*.js*", async route => { await scripts.opened; await route.fallback(); });
  await page.reload({ waitUntil: "commit" });
  await expect(map).toBeVisible();
  await expect(columns).toBeHidden();
  await expect(storeMenu(page)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("esqueleto-mapa-antes.png") });
  // The scripts arrive and the board is still on its way.
  scripts.open();
  await expect(storeMenu(page)).toBeVisible();
  await expect(map).toBeVisible();
  await expect(columns).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("esqueleto-mapa.png") });
  board.open();
  await expect(map).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Abas da operação" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("mapa.png") });
  expect(errors).toEqual([]);
});

test("ao abrir, a conta e o acesso à loja são pedidos juntos", async ({ page }) => {
  const account = gate();
  let accessAsked = 0;
  await mockSupabase(page, { existing: true, rpc: {
    get_my_access: () => { accessAsked += 1; return { json: { admin: false, store: { id: testRestaurant.id, name: testRestaurant.name,
      address: testRestaurant.address, phone: null, status: "ACTIVE", createdAt: null } } }; },
  } });
  await signIn(page);
  await expect(storeMenu(page)).toBeVisible();
  // A reload starts from nothing: the account's answer is held, and the store's access is asked anyway.
  await page.route("**/auth/v1/user", async route => { await account.opened; await route.fallback(); });
  accessAsked = 0;
  await page.reload();
  await expect.poll(() => accessAsked).toBe(1);
  await expect(storeMenu(page)).toHaveCount(0);
  account.open();
  await expect(storeMenu(page)).toBeVisible();
  expect(accessAsked).toBe(1);
});

test("a página seguinte abre sem esperar a conta de novo", async ({ page }) => {
  await mockSupabase(page, { existing: true });
  await signIn(page);
  await storeMenu(page).click();
  const account = gate();
  await page.route("**/auth/v1/user", async route => { await account.opened; await route.fallback(); });
  await page.getByRole("dialog", { name: "Menu da loja" }).getByRole("link", { name: "Integrações" }).click();
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(page.getByRole("region", { name: "Saipos" })).toBeVisible();
  account.open();
});

test("site: o navegador baixa a imagem do tamanho da tela, não a maior", async ({ page }) => {
  await page.goto("/");
  const shown = await page.getByAltText(/^Painel da loja: pedidos aguardando/).evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return { file: new URL(image.currentSrc).pathname, box: image.clientWidth };
  });
  expect(shown.file).toBe("/site/painel-960.webp");
  expect(shown.box).toBeGreaterThan(200);
  const shot = page.locator(".site-try-shot img");
  await shot.scrollIntoViewIfNeeded();
  const file = await shot.evaluate(async (image: HTMLImageElement) => { await image.decode(); return new URL(image.currentSrc).pathname; });
  expect(file).toBe("/site/simulacao-1280.webp");
});
