import { expect, test } from "@playwright/test";

test("simulação: do site até a rota na rua, sem falar com nenhum servidor de fora", async ({ page, baseURL }) => {
  // The map is drawn by the CPU here: more time, and no camera moves in between.
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = [];
  const outside: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== new URL(baseURL!).origin) outside.push(request.url());
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Abrir a simulação" }).click();
  await expect(page).toHaveURL(/\/simulacao$/);
  await expect(page.locator("#carregando")).toBeHidden();

  const guide = page.locator("#guia");
  await expect(guide).toContainText("Monte uma rota");
  await page.getByRole("button", { name: "Sugerir rota" }).click();
  await expect(guide).toContainText("Escolha o motoboy");
  await page.getByRole("button", { name: "Atribuir rota" }).click();
  await expect(guide).toContainText("Libere a saída");
  await page.getByRole("button", { name: "Liberar retirada" }).click();
  await expect(guide).toContainText("Acompanhe na rua");
  await page.getByRole("button", { name: /^Rotas/ }).last().click();
  await page.getByRole("button", { name: /R-44 João Martins/ }).click();
  await expect(guide.getByRole("link", { name: "Falar no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5511916178326\?text=/);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow, "Sem rolagem para o lado").toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
  expect(outside, "A simulação só usa arquivos do próprio site").toEqual([]);

  await page.getByRole("link", { name: "Voltar ao site" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Entrega com motoboy próprio");
});
