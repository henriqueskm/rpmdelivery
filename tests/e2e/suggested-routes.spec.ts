import { test, expect, type Page } from "@playwright/test";
import { mapBoard, near, openMapStore, waitingOrder } from "./support/map-board";

test.use({ timezoneId: "America/Sao_Paulo" });

/** Two couriers free, and orders for three routes: Centro and around, the east and the north. One has no pin. */
function board() {
  const value = mapBoard();
  value.orders = [...value.orders.filter(order => order.deliveryStatus !== "WAITING"),
    waitingOrder("301", "Carla Mendes", "Centro", 48, { address: "Rua Luiz Scavone, 55", ...near(-420, 260) }),
    waitingOrder("302", "Mariana Costa", "Centro", 40, { address: "Rua Luiz Scavone, 140", ...near(-620, 330) }),
    waitingOrder("303", "Rafael Lima", "Vila Santa Luzia", 30, { address: "Rua Seis, 3", ...near(-900, -240) }),
    waitingOrder("304", "Bia Melo", "Jardim Galetto", 28, { address: "Rua A, 4", ...near(5200, -320) }),
    waitingOrder("305", "Caio Telles", "Jardim Galetto", 20, { address: "Rua B, 5", ...near(5500, 420) }),
    waitingOrder("306", "Sofia Prado", "Parque da Colina", 18, { address: "Rua C, 6", promisedMinutes: 52, ...near(-300, 7400) }),
    waitingOrder("307", "Otávio Lins", "Beija-Flor", 15)];
  return value;
}
const panel = (page: Page) => page.getByRole("region", { name: "Sugestões de rota" });
const stops = (page: Page, route: number) => panel(page).getByRole("list", { name: `Entregas da rota ${route}` }).getByRole("listitem");
const map = (page: Page) => page.getByRole("region", { name: /^Mapa da operação/ });
const pin = (page: Page, reference: string) => map(page).getByRole("button", { name: new RegExp(`^Pedido ${reference},`) });
const chosen = (page: Page) => map(page).locator(".ops-pin[data-selected]");
const finger = () => test.info().project.name === "mobile-chromium";
/** What a click on the pin does; with a finger the order opens first, with the same words on its button. */
async function press(page: Page, reference: string, action: string) {
  await expect(pin(page, reference)).toHaveAccessibleName(new RegExp(`${action}$`));
  if (!finger()) return pin(page, reference).click();
  await pin(page, reference).dispatchEvent("pointerdown", { pointerType: "touch" });
  await pin(page, reference).dispatchEvent("click");
  await page.getByRole("region", { name: `Pedido ${reference}` }).getByRole("button", { name: action }).tap();
}
const suggest = (page: Page) => page.getByRole("region", { name: "Motoboy livre" }).getByRole("button", { name: "Sugerir rotas" }).click();
const inside = async (page: Page) => {
  const [content, window] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(content).toBeLessThanOrEqual(window);
};

test("a rota aberta fica no mapa, com as outras transparentes; atribuir passa para a próxima", async ({ page }) => {
  const { calls, maps, trips } = await openMapStore(page, { layout: "map", board: board() });
  await expect.poll(() => trips.length).toBe(2);
  await suggest(page);
  await expect(panel(page)).toContainText("3 rotas para 2 motoboys livres");
  await expect(stops(page, 1)).toHaveCount(3);
  await expect(stops(page, 1).nth(1)).toContainText("Mesma rua de #301");
  await expect(chosen(page)).toHaveCount(3);
  await expect(pin(page, "304")).toHaveClass(/is-faded/);
  await expect(pin(page, "301")).not.toHaveClass(/is-faded/);
  await inside(page);
  // Mapbox bills each way asked: only the open route's, not the other two.
  await expect.poll(() => trips.length).toBe(3);
  expect(trips[2]).toHaveLength(5);

  await press(page, "304", "Ver a rota 2");
  await expect(stops(page, 2)).toHaveCount(2);
  await expect(chosen(page)).toHaveCount(2);
  await press(page, "304", "Tirar da rota 2");
  await expect(stops(page, 2)).toHaveCount(1);
  await expect(panel(page)).toContainText("Tirados das rotas");
  await panel(page).getByRole("button", { name: "Pôr #304 na rota 2" }).click();
  await expect(stops(page, 2)).toHaveCount(2);
  await expect(panel(page)).not.toContainText("Tirados das rotas");

  // The store gives Marcos this route: João, next in line, goes to the first one.
  await panel(page).getByLabel("Motoboy da rota 2").selectOption("s-3");
  await panel(page).getByRole("button", { name: /^Rota 1/ }).click();
  await expect(panel(page).getByLabel("Motoboy da rota 1")).toHaveValue("s-4");
  await panel(page).getByRole("button", { name: "Atribuir rota" }).click();
  await expect(panel(page).getByRole("button", { name: /^Rota 1/ })).toHaveCount(0);
  expect(calls).toHaveLength(1);
  expect(calls[0].body).toMatchObject({ p_shift_id: "s-4", p_delivery_ids: ["d-301", "d-302", "d-303"] });
  await expect(page.getByText("Rota atribuída a João Martins. Falta liberar a retirada.")).toBeVisible();
  await expect(panel(page).getByLabel("Motoboy da rota 2")).toHaveValue("s-3");
  await expect(panel(page).getByRole("button", { name: /^Rota 2/ })).toBeFocused();
  await panel(page).getByRole("button", { name: "Atribuir rota" }).click();
  await expect(panel(page).getByLabel("Motoboy da rota 3")).toBeDisabled();
  await expect(panel(page)).toContainText("1 rota esperando um motoboy ficar livre");
  // The same map from the beginning.
  expect(maps.count).toBe(1);
  // Clicking the tab goes back to building by hand.
  await page.getByRole("navigation", { name: "Abas da operação" }).getByRole("button", { name: "Montagem" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Montagem", exact: true })).toBeVisible();
});

test("nas colunas abre a mesma tela, e as colunas voltam ao fechar, sem criar outro mapa a cada vez", async ({ page }) => {
  const { maps } = await openMapStore(page, { board: board() });
  const columns = page.locator(".ops-workspace");
  await expect(columns).toBeVisible();
  await suggest(page);
  await expect(chosen(page)).toHaveCount(3);
  await expect(columns).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Abas da operação" })).toHaveCount(0);
  await inside(page);
  // The Montagem's own map stays below; the big one is the only new one.
  const before = maps.count;
  await panel(page).getByRole("button", { name: "Como as rotas são montadas" }).click();
  await page.keyboard.press("Escape");
  await expect(panel(page).getByRole("note")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(columns).toBeVisible();
  await expect(map(page)).toHaveCount(0);
  await suggest(page);
  await expect(chosen(page)).toHaveCount(3);
  await panel(page).getByRole("button", { name: "Ajustar na montagem" }).click();
  await expect(columns).toBeVisible();
  await expect(page.getByLabel("Sequência planejada").locator(".ops-sequence > li")).toHaveCount(3);
  expect(maps.count).toBe(before);
});

test("pedido novo espera o Atualizar; pedido que saiu da fila sai da rota sozinho", async ({ page }) => {
  const { board: live } = await openMapStore(page, { layout: "map", board: board() });
  await suggest(page);
  await expect(stops(page, 1)).toHaveCount(3);
  live.orders.find(order => order.reference === "302")!.deliveryStatus = "CANCELLED";
  live.orders.push(waitingOrder("308", "Nina Reis", "Centro", 1, { address: "Rua Luiz Scavone, 90", ...near(-480, 280) }));
  await expect(panel(page)).toContainText("1 pedido novo chegou", { timeout: 12_000 });
  await expect(stops(page, 1)).toHaveCount(2);
  await expect(stops(page, 1).filter({ hasText: "#308" })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Atualizar" }).click();
  await expect(stops(page, 1).filter({ hasText: "#308" })).toHaveCount(1);
  await expect(panel(page)).not.toContainText("pedido novo");
});

test("o que pode atrasar aparece na lista e no pino", async ({ page }) => {
  const value = board();
  value.orders.find(order => order.reference === "301")!.promisedMinutes = 49;
  await openMapStore(page, { layout: "map", board: value });
  await suggest(page);
  await expect(panel(page)).toContainText("1 pode atrasar");
  await expect(stops(page, 1).first()).toContainText(/Pode atrasar \d+ min/);
  await expect(pin(page, "301")).toHaveText(/!/);
  await expect(pin(page, "302")).not.toHaveText(/!/);
});

test("tirar o último pedido não deixa a loja sem saída: dá para sugerir de novo", async ({ page }) => {
  const value = board();
  value.orders = value.orders.filter(order => order.reference === "301");
  await openMapStore(page, { layout: "map", board: value });
  await suggest(page);
  await panel(page).getByRole("button", { name: "Tirar #301 da rota 1" }).click();
  await expect(panel(page)).toContainText("Nenhuma rota sugerida");
  await expect(panel(page)).toContainText("#301 Carla Mendes");
  await panel(page).getByRole("button", { name: "Sugerir de novo" }).click();
  await expect(stops(page, 1)).toHaveCount(1);
});

test("ajustar os limites abre Dados da loja por cima, sem recarregar o mapa, e as sugestões antigas saem", async ({ page }) => {
  const { maps } = await openMapStore(page, { layout: "map", board: board() });
  await suggest(page);
  await panel(page).getByRole("button", { name: "Como as rotas são montadas" }).click();
  await panel(page).getByRole("link", { name: "Ajustar limites em Dados da loja" }).click();
  await expect(page).toHaveURL(/\/loja$/);
  const back = page.getByRole("link", { name: "Voltar à operação" });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(map(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  expect(maps.count).toBe(1);
});
