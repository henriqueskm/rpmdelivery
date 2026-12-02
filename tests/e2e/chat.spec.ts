import { test, expect, type Page } from "@playwright/test";
import { mockSupabase, type RpcHandler, type RpcReply } from "./support/supabase";
import { storeBackend } from "./support/store-backend";

async function openPanel(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Central de operações" })).toBeVisible();
}

type Message = { id: string; clientId: string; from: "STORE" | "COURIER"; body: string; sentAt: string; readAt: string | null };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A small chat server: Ana (on a route) wrote; Eva's shift already ended today. */
function chatBackend() {
  const backend = storeBackend();
  const names: Record<string, string> = { "s-ana": "Ana Souza", "s-dani": "Dani Lima", "s-bruno": "Bruno Alves", "s-carla": "Carla Dias", "s-eva": "Eva Rocha" };
  const chats: Record<string, Message[]> = {
    "s-ana": [{ id: "m1", clientId: "c1", from: "COURIER", body: "Cliente do #1050 não atende", sentAt: ago(3), readAt: null }],
    "s-eva": [{ id: "m2", clientId: "c2", from: "STORE", body: "Obrigado, até amanhã", sentAt: ago(120), readAt: ago(119) }],
  };
  let offline = false;
  let refuse: RpcReply | null = null;
  const sent: Record<string, unknown>[] = [];
  const marked: string[] = [];
  const summary = () => Object.entries(chats).filter(([, list]) => list.length).map(([shiftId, list]) => ({
    shiftId, courierName: names[shiftId], open: shiftId !== "s-eva",
    unread: list.filter(m => m.from === "COURIER" && !m.readAt).length,
    lastAt: list.at(-1)!.sentAt, lastFrom: list.at(-1)!.from, lastBody: list.at(-1)!.body,
  }));
  const board = backend.handlers.get_operations_board;
  const handlers: Record<string, RpcHandler> = {
    ...backend.handlers,
    get_operations_board: async body => {
      const reply = await board(body);
      return reply === "abort" ? reply : { ...reply, json: { ...(reply.json as object), chats: summary() } };
    },
    get_shift_chat: body => {
      const shiftId = String(body.p_shift_id);
      const list = chats[shiftId] ?? [];
      // Ana reads the store's messages as soon as they arrive.
      if (shiftId === "s-ana") for (const m of list) if (m.from === "STORE" && !m.readAt) m.readAt = new Date().toISOString();
      return { json: { shiftId, side: "STORE", courierName: names[shiftId], storeName: "Cozinha da Vila", open: shiftId !== "s-eva",
        unread: list.filter(m => m.from === "COURIER" && !m.readAt).length, messages: list } };
    },
    mark_shift_chat_read: body => {
      marked.push(String(body.p_shift_id));
      for (const m of chats[String(body.p_shift_id)] ?? []) if (m.from === "COURIER") m.readAt ??= new Date().toISOString();
      return { json: 1 };
    },
    send_shift_message: body => {
      sent.push(body);
      if (offline) return "abort";
      if (refuse) { const reply = refuse; refuse = null; return reply; }
      const shiftId = String(body.p_shift_id);
      const list = (chats[shiftId] ??= []);
      const message: Message = { id: `m${Math.random()}`, clientId: String(body.p_client_id), from: "STORE",
        body: String(body.p_body), sentAt: new Date().toISOString(), readAt: null };
      if (!list.some(m => m.clientId === message.clientId)) list.push(message);
      return { json: list.find(m => m.clientId === message.clientId) };
    },
  };
  return {
    handlers, sent, marked, chats,
    setOffline(value: boolean) { offline = value; },
    refuseOnce(reply: RpcReply) { refuse = reply; },
  };
}

test("chat: a loja conversa com o motoboy, com relógio sem internet, ✓ enviada e ✓✓ vista", async ({ page }) => {
  const chat = chatBackend();
  await mockSupabase(page, { existing: true, rpc: chat.handlers });
  await openPanel(page);

  // A courier message waiting: the top bar and the courier both say so.
  // The top bar's button (the couriers column's footer has another).
  const toolbar = page.locator(".ops-alert-toolbar");
  const open = toolbar.getByRole("button", { name: "Conversas · 1 mensagem nova" });
  await expect(open).toBeVisible();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Conversas" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("As conversas são apagadas no Fechar o dia.")).toBeVisible();
  const items = dialog.getByRole("listitem");
  await expect(items).toHaveCount(5);
  await expect(items.first()).toContainText("Ana Souza");
  await expect(items.first()).toContainText("Cliente do #1050 não atende");
  await expect(dialog.getByRole("button", { name: "Eva Rocha, turno encerrado" })).toContainText("Você: Obrigado, até amanhã");
  await expect(dialog.getByRole("button", { name: "Dani Lima" })).toContainText("Começar conversa");

  // Opening it marks Ana's message as seen.
  await dialog.getByRole("button", { name: "Ana Souza, 1 mensagem nova" }).click();
  const conversation = page.getByRole("dialog", { name: "Ana Souza" });
  await expect(conversation.getByText("Cliente do #1050 não atende")).toBeVisible();
  await expect.poll(() => chat.marked).toContain("s-ana");
  // The count goes on the next board read (every 5 s).
  await expect(toolbar.getByRole("button", { name: "Conversas", exact: true })).toBeVisible({ timeout: 12_000 });

  // A quick reply: sent (✓), then Ana sees it (✓✓) on the next read.
  await conversation.getByRole("button", { name: "Pode vir buscar" }).click();
  const quick = conversation.getByRole("listitem").filter({ hasText: "Pode vir buscar" });
  await expect(quick.getByRole("img", { name: /Enviada|Vista/ })).toBeVisible();
  await expect(quick.getByRole("img", { name: "Vista" })).toBeVisible({ timeout: 12_000 });
  expect(chat.sent[0]).toMatchObject({ p_shift_id: "s-ana", p_body: "Pode vir buscar" });

  // No internet: the clock, then it goes by itself when the internet is back (same client id).
  chat.setOffline(true);
  await conversation.getByRole("textbox", { name: "Mensagem" }).fill("Volta pela Rua B");
  await conversation.getByRole("textbox", { name: "Mensagem" }).press("Enter");
  const waiting = conversation.getByRole("listitem").filter({ hasText: "Volta pela Rua B" });
  await expect(waiting.getByRole("img", { name: "Enviando, sem internet por enquanto" })).toBeVisible();
  await expect(conversation.getByRole("textbox", { name: "Mensagem" })).toHaveValue("");
  chat.setOffline(false);
  await expect(waiting.getByRole("img", { name: /Enviada|Vista/ })).toBeVisible({ timeout: 15_000 });
  const tries = chat.sent.filter(body => body.p_body === "Volta pela Rua B");
  expect(new Set(tries.map(body => body.p_client_id)).size).toBe(1);
  expect(chat.chats["s-ana"].filter(m => m.body === "Volta pela Rua B")).toHaveLength(1);

  // Refused by the server: it says why, and can be dropped.
  chat.refuseOnce({ status: 400, json: { code: "54000", message: "RPM_CHAT_TOO_FAST" } });
  await conversation.getByRole("textbox", { name: "Mensagem" }).fill("Outra");
  await conversation.getByRole("button", { name: "Enviar" }).click();
  await expect(conversation.getByText("Muitas mensagens seguidas. Espere um pouco e tente de novo.")).toBeVisible();
  await conversation.getByRole("button", { name: "Descartar" }).click();
  await expect(conversation.getByRole("listitem").filter({ hasText: "Outra" })).toHaveCount(0);

  // An ended shift: read only.
  await conversation.getByRole("button", { name: "Voltar para as conversas" }).click();
  await dialog.getByRole("button", { name: "Eva Rocha, turno encerrado" }).click();
  const ended = page.getByRole("dialog", { name: "Eva Rocha" });
  await expect(ended.getByText("Turno encerrado. A conversa fica para leitura até o Fechar o dia.")).toBeVisible();
  await expect(ended.getByRole("textbox", { name: "Mensagem" })).toHaveCount(0);
  await ended.getByRole("button", { name: "Fechar conversas" }).click();
  await expect(ended).toBeHidden();
});

test("chat: Conversas no rodapé dos motoboys, o balão na ficha e Conversar na rota", async ({ page }) => {
  const chat = chatBackend();
  await mockSupabase(page, { existing: true, rpc: chat.handlers });
  await openPanel(page);
  if (await page.getByRole("tab", { name: /Motoboys/ }).isVisible()) await page.getByRole("tab", { name: /Motoboys/ }).click();
  const column = page.locator("#ops-panel-couriers");
  // The rows keep their width for the names: no chat button on each courier.
  await expect(column.getByRole("button", { name: /^Conversar com/ })).toHaveCount(0);

  await column.screenshot({ path: test.info().outputPath("couriers-footer.png") });
  // The footer opens every conversation; the store picks one.
  await column.getByRole("button", { name: "Conversas · 1 mensagem nova" }).click();
  const list = page.getByRole("dialog", { name: "Conversas" });
  await expect(list.getByRole("listitem")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();

  // The courier card has the balloon: it closes the card and opens that conversation.
  await column.getByRole("button", { name: "Abrir ficha de Ana Souza" }).click();
  const card = page.getByRole("dialog", { name: "Ana Souza" });
  await expect(card.getByText("Celular")).toBeVisible();
  await card.screenshot({ path: test.info().outputPath("courier-card.png") });
  await card.getByRole("button", { name: "Conversar com Ana Souza, 1 mensagem nova" }).click();
  const conversation = page.getByRole("dialog", { name: "Ana Souza" });
  await expect(conversation.getByText("Cliente do #1050 não atende")).toBeVisible();
  await expect(page.locator(".ops-courier-card")).not.toHaveAttribute("open", "");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^Acompanhar rotas/ }).click();
  const tracker = page.getByRole("dialog", { name: "Acompanhar rotas" });
  await tracker.getByRole("button", { name: "Conversar com Dani Lima" }).click();
  const dani = page.getByRole("dialog", { name: "Dani Lima" });
  await expect(dani.getByText("Nenhuma mensagem ainda.")).toBeVisible();
  await dani.getByRole("button", { name: "Pedido pronto" }).click();
  await expect(dani.getByRole("listitem").filter({ hasText: "Pedido pronto" })).toBeVisible();

  // Phone width: nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("chat: a loja lê as conversas dos motoboys com os clientes, sem escrever", async ({ page }) => {
  const chat = chatBackend();
  const customerChats = [
    { deliveryId: "d-1050", customerName: "Marina Costa", courierName: "Ana", open: true, count: 2,
      lastAt: ago(1), lastFrom: "CUSTOMER", lastBody: "Pode deixar na portaria" },
    { deliveryId: "d-1044", customerName: "Rui Prado", courierName: "Bruno", open: false, count: 1,
      lastAt: ago(40), lastFrom: "COURIER", lastBody: "Cheguei" },
  ];
  const read: string[] = [];
  const board = chat.handlers.get_operations_board;
  await mockSupabase(page, { existing: true, rpc: {
    ...chat.handlers,
    get_operations_board: async body => {
      const reply = await board(body);
      return reply === "abort" ? reply : { ...reply, json: { ...(reply.json as object), customerChats } };
    },
    get_delivery_chat: body => {
      read.push(String(body.p_delivery_id));
      return { json: { deliveryId: "d-1050", side: "STORE", courierName: "Ana", customerName: "Marina Costa", storeName: "Cozinha da Vila",
        open: true, unread: 0, messages: [
          { id: "k1", clientId: "k1", from: "COURIER", body: "Cheguei", sentAt: ago(2), readAt: ago(2) },
          { id: "k2", clientId: "k2", from: "CUSTOMER", body: "Pode deixar na portaria", sentAt: ago(1), readAt: null },
        ] } };
    },
  } });
  await openPanel(page);

  await page.locator(".ops-alert-toolbar").getByRole("button", { name: /^Conversas/ }).click();
  const dialog = page.getByRole("dialog", { name: "Conversas" });
  const customers = dialog.getByRole("region", { name: "Com clientes" });
  await expect(customers.getByRole("listitem")).toHaveCount(2);
  await expect(customers.getByRole("button", { name: "Marina Costa, com Ana" })).toContainText("Cliente: Pode deixar na portaria");
  await expect(customers.getByRole("button", { name: "Rui Prado, com Bruno, entrega encerrada" })).toContainText("Bruno: Cheguei");
  await dialog.screenshot({ path: test.info().outputPath("customer-chats-list.png") });

  await customers.getByRole("button", { name: "Marina Costa, com Ana" }).click();
  const thread = page.getByRole("dialog", { name: "Marina Costa" });
  await expect(thread.getByText("Conversa de Ana com o cliente. A loja só acompanha.")).toBeVisible();
  await expect(thread.getByRole("listitem").filter({ hasText: "Pode deixar na portaria" })).toContainText("Cliente");
  await expect(thread.getByRole("listitem").filter({ hasText: "Cheguei" })).toContainText("Ana");
  await expect(thread.getByRole("textbox")).toHaveCount(0);
  expect(read).toContain("d-1050");
  await thread.getByRole("button", { name: "Voltar para as conversas" }).click();
  await expect(dialog.getByRole("region", { name: "Com clientes" })).toBeVisible();
});
