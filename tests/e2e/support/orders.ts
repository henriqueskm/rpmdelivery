import type { Page } from "@playwright/test";

/** The box of a group in "Aguardando despacho": a deadline band or a bairro. */
export const groupBox = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true }).getByRole("checkbox", { name: new RegExp(`^Selecionar [\\d.]+ pedidos?: `) });

/** Every order on the list: [first] opens the route, the groups bring the rest. */
export async function selectAll(page: Page, first: string) {
  await page.getByRole("checkbox", { name: `Selecionar pedido ${first}`, exact: true }).check();
  for (const box of await page.locator(".ops-order-group input").all()) await box.check();
}
