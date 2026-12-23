import { expect, test } from "@playwright/test";
import { isCancelledAuthNavigation } from "./support/network";

test("smoke: a página inicial carrega sem erros críticos básicos", async ({
  page,
  baseURL,
}) => {
  const runtimeErrors: string[] = [];
  const consoleErrors: string[] = [];
  const networkErrors: string[] = [];
  const appOrigin = new URL(baseURL!).origin;

  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("response", (response) => {
    if (new URL(response.url()).origin === appOrigin && response.status() >= 400) {
      networkErrors.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    if (new URL(request.url()).origin === appOrigin && !isCancelledAuthNavigation(request)) {
      networkErrors.push(`${request.failure()?.errorText} ${request.url()}`);
    }
  });

  const response = await page.goto("/", { waitUntil: "load" });

  expect(response?.status(), "A página inicial deve responder HTTP 200").toBe(200);
  await expect(page).toHaveTitle("RpmDelivery · Entregas com motoboy próprio");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: /Entrega com motoboy próprio/ }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Falar no WhatsApp" })).toHaveAttribute(
    "href",
    /^https:\/\/wa\.me\/5511916178326\?text=/,
  );

  expect(runtimeErrors, "Exceções JavaScript não tratadas").toEqual([]);
  expect(consoleErrors, "Erros de console durante o carregamento").toEqual([]);
  expect(networkErrors, "Falhas HTTP ou de rede da aplicação local").toEqual([]);
});

test("site: o painel da loja leva ao login de quem não entrou", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Painel da loja" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Bom ter você aqui.", level: 1, exact: true })).toBeVisible();
});
