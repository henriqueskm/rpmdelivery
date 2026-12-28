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

const connected = {
  provider: "CARDAPIO_WEB", status: "ACTIVE", externalAccountId: "9001", externalAccountName: "Pizzaria da Vila (CW)",
  settings: {}, connectedAt: "2026-12-08T13:00:00Z", lastEventAt: null, lastErrorAt: null,
  lastError: null, received24h: 0, failed24h: 0, pendingActions: 0,
};
const integrations = (links: unknown[]): RpcHandler => () => ({ json: { canManage: true, integrations: links, attention: [], ifood: null } });

test("cardápio web: o dono conecta pelo Cardápio Web e volta com o resultado", async ({ page }) => {
  const asked: unknown[] = [];
  const authorize = "https://portal.cardapioweb.com/cw-apps?client_id=app&state=s&code_challenge=c&code_challenge_method=S256";
  await mockSupabase(page, { existing: true, rpc: { get_store_integrations: integrations([]) },
    functions: { "cardapio-web-oauth": body => {
      if (body.confirm) return { status: 409, json: { error: "RPM_CONNECT_OTHER_USER" } };
      asked.push(body);
      return { json: { url: authorize } };
    } } });
  // Cardápio Web's authorization page is outside: answered here, never reached.
  let opened = "";
  await page.route("https://portal.cardapioweb.com/**", route => {
    opened = route.request().url();
    return route.fulfill({ contentType: "text/html", body: "<title>Cardápio Web</title><h1>Autorizar</h1>" });
  });
  await signIn(page);
  await page.goto("/integracoes");
  const card = page.getByRole("region", { name: "Cardápio Web" });
  await openService(page, "Cardápio Web");
  await expect(card.getByText(/conta do proprietário da loja/)).toBeVisible();
  await card.getByRole("button", { name: "Conectar ao Cardápio Web" }).click();
  await expect(page).toHaveURL(/portal\.cardapioweb\.com\/cw-apps/);
  expect(asked).toEqual([{ restaurantId: testRestaurant.id }]);
  expect(opened).toBe(authorize);

  // An authorization started by someone else is not used for this user.
  await page.goto(`/integracoes?cardapio-web=confirmar&conexao=${"o".repeat(43)}`);
  await expect(page.getByRole("region", { name: "Cardápio Web" }).getByRole("alert"))
    .toContainText("Essa autorização foi começada por outra pessoa");

  // Back from Cardápio Web: the account is linked to another store.
  await page.goto("/integracoes?cardapio-web=erro&motivo=OUTRA_LOJA");
  await expect(page.getByRole("region", { name: "Cardápio Web" }).getByRole("alert"))
    .toHaveText("Essa loja do Cardápio Web já está ligada a outra loja do RpmDelivery. Desligue lá primeiro.");
  await expect(page).toHaveURL(/\/integracoes$/);
});

test("cardápio web: conectado, o dono escolhe o entregador de cada motoboy", async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  const confirmed: unknown[] = [];
  let driversAsked = 0;
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: () => integrations(confirmed.length ? [connected] : [])({}),
    get_cardapio_web_couriers: () => ({ json: [
      { courierId: "c-1", name: "Ana Souza", driverId: 7, driverName: "Ana", matched: "NAME" },
      { courierId: "c-2", name: "Bruno Lima", driverId: null, driverName: null, matched: null },
    ] }),
    set_cardapio_web_driver: body => { saved.push(body); return { json: true }; },
  }, functions: { "cardapio-web-oauth": body => { confirmed.push(body); return { json: { ok: true } }; },
    "cardapio-web-drivers": () => {
    driversAsked += 1;
    return { json: { drivers: [{ id: 7, name: "Ana" }, { id: 8, name: "Bruno L." }] } };
  } } });
  await signIn(page);
  // Back from Cardápio Web: the panel confirms with the signed-in user, which links the store.
  await page.goto(`/integracoes?cardapio-web=confirmar&conexao=${"c".repeat(43)}`);
  const card = page.getByRole("region", { name: "Cardápio Web" });
  await expect(card.getByRole("status").filter({ hasText: "Cardápio Web conectado." })).toBeVisible();
  expect(confirmed).toEqual([{ confirm: "c".repeat(43) }]);
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(card.getByText("Conta: Pizzaria da Vila (CW)")).toBeVisible();
  await expect(card.getByText(/não lance à mão os cupons do Cardápio Web/)).toBeVisible();
  // The drivers are read from Cardápio Web only when asked.
  expect(driversAsked).toBe(0);
  await card.getByRole("button", { name: "Entregadores no Cardápio Web" }).click();

  const ana = card.getByRole("combobox", { name: "Ana Souza" });
  await expect(ana).toHaveValue("7");
  await expect(card.getByText("Ligado pelo nome")).toBeVisible();
  const bruno = card.getByRole("combobox", { name: "Bruno Lima" });
  await expect(bruno).toHaveValue("");
  await bruno.selectOption({ label: "Bruno L." });
  await expect.poll(() => saved).toEqual([{ p_restaurant_id: testRestaurant.id, p_courier_id: "c-2", p_driver_id: 8, p_driver_name: "Bruno L." }]);
  await ana.selectOption({ label: "Não enviar o entregador" });
  await expect.poll(() => saved[1]).toEqual({ p_restaurant_id: testRestaurant.id, p_courier_id: "c-1", p_driver_id: null, p_driver_name: null });
  await expect(card.getByText("Ligado pelo nome")).toHaveCount(0);

  // Phone width: nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("cardápio web: sem acesso ao Cardápio Web, a lista de entregadores diz o que fazer", async ({ page }) => {
  await mockSupabase(page, { existing: true, rpc: {
    get_store_integrations: integrations([connected]),
    get_cardapio_web_couriers: () => ({ json: [] }),
  }, functions: { "cardapio-web-drivers": () => ({ status: 409, json: { error: "CW_AUTH_LOST" } }) } });
  await signIn(page);
  await page.goto("/integracoes");
  const card = await openService(page, "Cardápio Web");
  await card.getByRole("button", { name: "Entregadores no Cardápio Web" }).click();
  await expect(card.getByRole("alert")).toContainText("O Cardápio Web não aceitou mais o acesso. Desligue e conecte de novo.");
  await expect(card.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
});
