import type { Page } from "@playwright/test";

/** One system's card on Integrações, opened: closed it is a line with the name and how it is. */
export async function openService(page: Page, name: string) {
  const card = page.getByRole("region", { name });
  await card.locator(".service-line[aria-expanded=false]").click();
  return card;
}
