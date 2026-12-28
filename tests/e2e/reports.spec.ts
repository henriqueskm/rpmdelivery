import { test, expect, type Page } from "@playwright/test";
import { mockSupabase, testRestaurant, type RpcHandler } from "./support/supabase";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Mapbox is not reached in tests: the page shows its "unavailable" text or an empty canvas. */
async function blockMaps(page: Page) {
  await page.route(/^https:\/\/(api|events)\.mapbox\.com\//, route => route.fulfill({ status: 204, body: "" }));
}

const week = {
  periodStart: "2026-11-26T03:00:00Z", periodEnd: "2026-12-02T20:00:00Z", days: 7,
  summary: { delivered: 42, failed: 2, avgMinutes: 38, avgStoreMinutes: 14, avgStreetMinutes: 24, late: 6, avgLateMinutes: 9 },
  couriers: [
    { name: "Bruno Alves", delivered: 25, failed: 1, avgMinutes: 35, avgStreetMinutes: 22, late: 2 },
    { name: "Dani Lima", delivered: 17, failed: 1, avgMinutes: 43, avgStreetMinutes: 27, late: 4 },
  ],
  neighborhoods: [
    { name: "Vila Mariana", delivered: 20, avgMinutes: 32, late: 1 },
    { name: "Saúde", delivered: 15, avgMinutes: 41, late: 3 },
    { name: null, delivered: 7, avgMinutes: 46, late: 2 },
  ],
  spots: [{ latitude: -23.589, longitude: -46.634, deliveries: 30 }, { latitude: -23.61, longitude: -46.63, deliveries: 10 }],
};
const today = {
  ...week, days: 1, periodStart: "2026-12-02T03:00:00Z", couriers: [], neighborhoods: [], spots: [],
  summary: { delivered: 0, failed: 0, avgMinutes: null, avgStoreMinutes: null, avgStreetMinutes: null, late: 0, avgLateMinutes: null },
};

test("relatórios: o tempo das entregas, os atrasos, por motoboy, por bairro e o mapa de calor", async ({ page, isMobile }) => {
  const asked: Record<string, unknown>[] = [];
  let fail = false;
  const report: RpcHandler = body => {
    asked.push(body);
    if (fail) { fail = false; return { status: 500, json: { message: "boom" } }; }
    return { json: body.p_days === 1 ? today : week };
  };
  await mockSupabase(page, { existing: true, role: "OPERATOR", rpc: { get_delivery_report: report } });
  await blockMaps(page);
  await signIn(page);

  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  await page.getByRole("dialog", { name: "Menu da loja" }).getByRole("link", { name: "Relatórios" }).click();
  await expect(page).toHaveURL(/\/relatorios$/);
  await expect(page.getByRole("heading", { name: "Relatórios" })).toBeVisible();

  // The last 7 days by default.
  await expect(page.getByRole("button", { name: "7 dias" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("De 26/11 até agora")).toBeVisible();
  expect(asked[0]).toEqual({ p_restaurant_id: testRestaurant.id, p_days: 7 });
  const summary = page.getByRole("region", { name: "Resumo" });
  await expect(summary).toContainText("Entregas42");
  await expect(summary).toContainText("2 não entregues");
  await expect(summary).toContainText("Tempo médio38 min");
  await expect(summary).toContainText("14 min na loja · 24 min na rua");
  await expect(summary).toContainText("Atrasadas6 (14%)");
  await expect(summary).toContainText("Em média 9 min depois do prazo");

  const couriers = page.getByRole("table").first();
  await expect(couriers.getByRole("row", { name: /Dani Lima/ })).toContainText("43 min");
  // On a phone two of the columns are a line under the name.
  const dani = couriers.getByRole("row", { name: /Dani Lima/ });
  if (isMobile) await expect(dani.getByText("27 min na rua · 1 não entregue")).toBeVisible();
  else await expect(dani.getByRole("cell")).toHaveText(["17", "1", "43 min", "27 min", "4 (24%)"]);
  const bairros = page.getByRole("region", { name: "Por bairro" });
  await expect(bairros.getByRole("row", { name: /Saúde/ })).toContainText("1541 min3 (20%)");
  await expect(bairros.getByRole("row", { name: /Sem bairro/ })).toBeVisible();
  const heat = page.getByRole("region", { name: "Mapa de calor", exact: true });
  await expect(heat.getByText(/arredondados/)).toBeHidden();
  await heat.getByRole("button", { name: "O que é: Mapa de calor" }).click();
  await expect(heat.getByText(/arredondados/)).toBeVisible();
  await expect(heat).toContainText("arredondados a cerca de 100 m");
  await expect(heat).toContainText("2 entregas sem ponto no mapa contam só nos números.");

  // Today: nothing yet.
  await page.getByRole("button", { name: "Hoje" }).click();
  await expect(page.getByText("Nenhuma entrega neste período.")).toBeVisible();
  await expect(page.getByText("Hoje, desde a meia-noite")).toBeVisible();
  await expect(page.getByRole("region", { name: "Por motoboy" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Mapa de calor", exact: true })).toHaveCount(0);
  expect(asked.at(-1)).toEqual({ p_restaurant_id: testRestaurant.id, p_days: 1 });

  // A failure says so, and trying again works.
  fail = true;
  await page.getByRole("button", { name: "30 dias" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Não foi possível carregar o relatório." })).toBeVisible();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(summary).toContainText("Entregas42");
  expect(asked.at(-1)).toEqual({ p_restaurant_id: testRestaurant.id, p_days: 30 });

  // Phone width: the tables scroll inside their cards, never the page.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
