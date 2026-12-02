import { test, expect, type Page } from "@playwright/test";

const token = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";
const onRoute = { status: "ON_ROUTE", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: 1,
  courier: null, destination: null, startedAt: "2026-11-13T22:40:00Z", deliveredAt: null };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

type Message = { id: string; clientId: string; from: "COURIER" | "CUSTOMER"; body: string; sentAt: string; readAt: string | null };

/** A small chat server for one delivery: João (the courier) already wrote. */
async function chatServer(page: Page, options: { chat?: "open" | "closed" | "none" } = {}) {
  const kind = options.chat ?? "open";
  const messages: Message[] = [{ id: "m1", clientId: "c1", from: "COURIER", body: "Cheguei no portão", sentAt: ago(1), readAt: null }];
  const sent: Record<string, unknown>[] = [];
  let marked = 0;
  let offline = false;
  const unread = () => messages.filter(m => m.from === "COURIER" && !m.readAt).length;
  const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/rest/v1/rpc/get_tracking", route => route.fulfill(json({
    ...(kind === "closed" ? { ...onRoute, status: "DELIVERED", deliveredAt: ago(0) } : onRoute),
    chat: kind === "none" ? null : { open: kind === "open", unread: unread(), courierName: "João" },
  })));
  await page.route("**/rest/v1/rpc/get_tracking_chat", route => {
    // João reads the customer's messages as soon as they arrive.
    for (const m of messages) if (m.from === "CUSTOMER" && !m.readAt && sent.length) m.readAt = new Date().toISOString();
    return route.fulfill(json({ deliveryId: "d1", courierName: "João", storeName: "Cozinha da Vila", open: kind === "open",
      unread: unread(), messages }));
  });
  await page.route("**/rest/v1/rpc/mark_tracking_chat_read", route => {
    marked += 1;
    for (const m of messages) if (m.from === "COURIER") m.readAt ??= new Date().toISOString();
    return route.fulfill(json(1));
  });
  await page.route("**/rest/v1/rpc/send_tracking_message", route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    if (offline) return route.abort("internetdisconnected");
    let saved = messages.find(m => m.clientId === body.p_client_id);
    if (!saved) {
      saved = { id: `m${messages.length + 1}`, clientId: String(body.p_client_id), from: "CUSTOMER", body: String(body.p_body),
        sentAt: new Date().toISOString(), readAt: null };
      messages.push(saved);
    }
    return route.fulfill(json(saved));
  });
  return { messages, sent, marked: () => marked, setOffline(value: boolean) { offline = value; } };
}

test("cliente conversa com o entregador: abre com a mensagem nova, ✓ enviada, ✓✓ vista e relógio sem internet", async ({ page }) => {
  const server = await chatServer(page);
  await page.goto(`/acompanhar/${token}`);

  // Opened with something new (the notification was tapped): the conversation shows at once, and is seen.
  const conversation = page.getByRole("dialog", { name: "João" });
  await expect(conversation).toBeVisible();
  await expect(conversation.getByText("Cheguei no portão")).toBeVisible();
  await expect(conversation.getByText("O entregador responde quando puder parar com segurança.")).toBeVisible();
  await expect.poll(server.marked).toBeGreaterThan(0);
  await conversation.screenshot({ path: test.info().outputPath("tracking-chat.png") });

  // A quick reply: sent (✓), then João sees it (✓✓) on the next read (every 5 s).
  await conversation.getByRole("button", { name: "Já estou descendo" }).click();
  const quick = conversation.getByRole("listitem").filter({ hasText: "Já estou descendo" });
  await expect(quick.getByRole("img", { name: /Enviada|Vista pelo entregador/ })).toBeVisible();
  await expect(quick.getByRole("img", { name: "Vista pelo entregador" })).toBeVisible({ timeout: 12_000 });
  expect(server.sent[0]).toMatchObject({ p_token: token, p_body: "Já estou descendo" });

  // No internet: the clock, then it goes by itself when the internet is back (same client id).
  server.setOffline(true);
  const box = conversation.getByRole("textbox", { name: "Mensagem" });
  await box.fill("Apartamento 12, bloco B");
  await box.press("Enter");
  const waiting = conversation.getByRole("listitem").filter({ hasText: "Apartamento 12, bloco B" });
  await expect(waiting.getByRole("img", { name: "Enviando, sem internet por enquanto" })).toBeVisible();
  await expect(box).toHaveValue("");
  server.setOffline(false);
  await expect(waiting.getByRole("img", { name: /Enviada|Vista pelo entregador/ })).toBeVisible({ timeout: 15_000 });
  const tries = server.sent.filter(body => body.p_body === "Apartamento 12, bloco B");
  expect(new Set(tries.map(body => body.p_client_id)).size).toBe(1);
  expect(server.messages.filter(m => m.body === "Apartamento 12, bloco B")).toHaveLength(1);

  // Closed: the button stays on the page.
  await conversation.getByRole("button", { name: "Fechar conversa" }).click();
  await expect(conversation).toBeHidden();
  await expect(page.getByRole("button", { name: /^Conversar com João, o entregador/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("tracking-chat-button.png"), fullPage: true });

  // Phone width: nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("cliente: entrega terminada só lê; pedido sem conversa não mostra o botão", async ({ page }) => {
  await chatServer(page, { chat: "closed" });
  await page.goto(`/acompanhar/${token}`);
  const conversation = page.getByRole("dialog", { name: "João" });
  await expect(conversation).toBeVisible();
  await expect(conversation.getByText("A entrega terminou. A conversa fica aqui só para leitura.")).toBeVisible();
  await expect(conversation.getByRole("textbox", { name: "Mensagem" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Conversar com João/ })).toContainText("A entrega terminou. Só leitura.");

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await chatServer(page, { chat: "none" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Seu pedido está a caminho" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Conversar com/ })).toHaveCount(0);
});
