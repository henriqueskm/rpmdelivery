import { test, expect, type Page } from "@playwright/test";
import { openService } from "./support/integrations";
import { adminBackend } from "./support/admin-backend";
import { openMapStore } from "./support/map-board";
import { testRestaurant } from "./support/supabase";

test.use({ timezoneId: "America/Sao_Paulo" });

const map = (page: Page) => page.getByRole("region", { name: /^Mapa da operação/ });
const openMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }).click();
  return page.getByRole("dialog", { name: "Menu da loja" });
};
const back = (page: Page) => page.getByRole("link", { name: "Voltar à operação" });

test("as páginas do menu abrem por cima do painel: o mapa não carrega de novo e a aba aberta continua", async ({ page }) => {
  const { maps } = await openMapStore(page, { layout: "map" });
  await page.getByRole("button", { name: /^Pedidos/ }).click();
  await expect(map(page).locator(".ops-pin")).toHaveCount(5);
  const loaded = maps.count;
  // The very same map element, not one drawn again.
  await map(page).evaluate(node => { (node as HTMLElement).dataset.same = "yes"; });

  for (const [name, path] of [["Relatórios", "relatorios"], ["Integrações", "integracoes"], ["Dados da loja", "loja"], ["Motoboys e convites", "motoboys"]]) {
    const menu = await openMenu(page);
    await menu.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`/${path}$`));
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await back(page).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator(".store-shell")).toBeHidden();
  }
  await expect(map(page)).toHaveAttribute("data-same", "yes");
  await expect(page.getByRole("region", { name: "Pedidos", exact: true })).toBeVisible();
  expect(maps.count).toBe(loaded);
});

test("com uma página aberta o menu continua ao lado, e o Voltar do navegador fecha a página", async ({ page, isMobile }) => {
  test.skip(isMobile, "no celular a página ocupa a tela toda");
  const { maps } = await openMapStore(page, { layout: "map" });
  await expect(map(page).locator(".ops-pin")).toHaveCount(5);
  const loaded = maps.count;
  const menu = await openMenu(page);
  await menu.getByRole("link", { name: "Relatórios" }).click();
  await expect(page.getByRole("heading", { name: "Relatórios", level: 1 })).toBeVisible();
  const pages = page.getByRole("navigation", { name: "Páginas da loja" });
  await expect(pages.getByRole("link", { name: "Relatórios" })).toHaveAttribute("aria-current", "page");
  await pages.getByRole("link", { name: "Integrações" }).click();
  await expect(page.getByRole("heading", { name: "Integrações", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator(".store-shell")).toBeHidden();

  // Payments belong to the panel: the page gives way to them.
  await (await openMenu(page)).getByRole("link", { name: "Relatórios" }).click();
  await expect(page).toHaveURL(/\/relatorios$/);
  await pages.getByRole("button", { name: "Pagamentos dos motoboys" }).click();
  await expect(page.getByRole("dialog", { name: "Pagamento dos motoboys" })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(maps.count).toBe(loaded);
});

test("Esc volta ao painel; com algo digitado na página, toda saída pergunta antes", async ({ page, isMobile }) => {
  await openMapStore(page);
  await (await openMenu(page)).getByRole("link", { name: "Relatórios" }).click();
  await expect(page.getByRole("heading", { name: "Relatórios", level: 1 })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/dashboard$/);

  await (await openMenu(page)).getByRole("link", { name: "Integrações" }).click();
  const field = (await openService(page, "Saipos")).getByLabel("Merchant ID");
  await field.fill("e1b2c3d4");
  const ask = page.getByRole("dialog", { name: "Sair sem salvar?" });
  const stay = async () => {
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Continuar aqui" }).click();
    await expect(ask).toBeHidden();
    await expect(page).toHaveURL(/\/integracoes$/);
    await expect(field).toHaveValue("e1b2c3d4");
  };
  await page.keyboard.press("Escape");
  await stay();
  await back(page).click();
  await stay();
  // Escapes in a row, which the browser does not let a page refuse forever.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("Escape");
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("e1b2c3d4");
  await expect(page).toHaveURL(/\/integracoes$/);
  if (await ask.isVisible()) await stay();
  if (!isMobile) {
    const pages = page.getByRole("navigation", { name: "Páginas da loja" });
    await pages.getByRole("link", { name: "Relatórios" }).click();
    await stay();
    await pages.getByRole("button", { name: "Pagamentos dos motoboys" }).click();
    await stay();
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.mouse.click(40, 450);
    await stay();
  }
  await back(page).click();
  await ask.getByRole("button", { name: "Sair sem salvar" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator(".store-shell")).toBeHidden();
});

test("página aberta direto pelo endereço não carrega o painel nem o mapa", async ({ page }) => {
  const { maps } = await openMapStore(page, { layout: "map" });
  await expect.poll(() => maps.count).toBeGreaterThan(0);
  const loaded = maps.count;
  await page.goto("/relatorios");
  await expect(page.getByRole("heading", { name: "Relatórios", level: 1 })).toBeVisible();
  await expect(page.locator(".operations")).toHaveCount(0);
  expect(maps.count).toBe(loaded);
  await back(page).click();
  await expect(map(page)).toBeVisible();
});

test("menu: cada linha tem ícone e nome; a explicação só abre no ?", async ({ page }) => {
  await openMapStore(page);
  const menu = await openMenu(page);
  for (const item of await menu.locator("nav a, nav button, .shell-menu-foot button").all()) {
    await expect(item.locator("svg")).toHaveCount(1);
    expect((await item.innerText()).trim()).not.toBe("");
  }
  const help = menu.getByText("Lê os pedidos que a loja imprime.");
  const question = menu.getByRole("button", { name: "O que é: Pedidos da impressora" });
  await expect(help).toBeHidden();
  await question.click();
  await expect(help).toBeVisible();
  await expect(question).toHaveAttribute("aria-expanded", "true");
  await question.click();
  await expect(help).toBeHidden();
});

test("de volta ao painel, o que mudou na outra página já aparece: nome da loja e integração ligada", async ({ page }) => {
  await openMapStore(page);
  let name = "Cozinha da Vila";
  let checks = 0;
  const cors = { "access-control-allow-origin": "*" };
  await page.route("**/rest/v1/rpc/get_my_access", route => route.request().method() === "OPTIONS" ? route.fallback() : route.fulfill({ headers: cors,
    json: { admin: false, store: { id: testRestaurant.id, name, address: testRestaurant.address, phone: null, status: "ACTIVE", createdAt: null } } }));
  await page.route("**/rest/v1/rpc/get_store_integrations", route => {
    if (route.request().method() !== "OPTIONS") checks += 1;
    return route.fallback();
  });
  await (await openMenu(page)).getByRole("link", { name: "Relatórios" }).click();
  await expect(page.getByRole("heading", { name: "Relatórios", level: 1 })).toBeVisible();
  name = "Cozinha Nova";
  const before = checks;
  await back(page).click();
  await expect(page.getByRole("button", { name: "Cozinha Nova, abrir menu" })).toBeVisible();
  await expect.poll(() => checks).toBeGreaterThan(before);
});

test("a administração ocupa a janela toda e a volta encontra o mesmo mapa", async ({ page }) => {
  const { maps } = await openMapStore(page, { layout: "map" });
  const { rpc } = adminBackend();
  const cors = { "access-control-allow-origin": "*" };
  await page.route("**/rest/v1/rpc/*", async route => {
    const name = route.request().url().split("/").at(-1)!;
    if (route.request().method() === "OPTIONS") return route.fallback();
    if (name === "get_my_access") return route.fulfill({ headers: cors, json: { admin: true, store: { id: testRestaurant.id, name: testRestaurant.name,
      address: testRestaurant.address, phone: null, status: "ACTIVE", createdAt: null } } });
    if (!rpc[name]) return route.fallback();
    const answer = await rpc[name](route.request().postDataJSON() ?? {});
    return answer === "abort" ? route.abort() : route.fulfill({ headers: cors, status: answer.status ?? 200, json: answer.json });
  });
  await page.reload();
  await expect(map(page).locator(".ops-pin")).toHaveCount(5);
  const loaded = maps.count;
  await (await openMenu(page)).getByRole("link", { name: "Administração das lojas" }).click();
  await expect(page.getByRole("heading", { name: "Administração das lojas", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Páginas da loja" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link", { name: `Painel da ${testRestaurant.name}` }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(map(page).locator(".ops-pin")).toHaveCount(5);
  expect(maps.count).toBe(loaded);
});
