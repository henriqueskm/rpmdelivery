import { expect, test, type Page } from "@playwright/test";
import { adminBackend, day } from "./support/admin-backend";
import { mockSupabase, testRestaurant } from "./support/supabase";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
}

async function openAdmin(page: Page) {
  const backend = adminBackend();
  await mockSupabase(page, { admin: true, rpc: backend.rpc });
  await login(page);
  await expect(page).toHaveURL(/\/administracao$/);
  await expect(page.getByRole("heading", { name: "Administração das lojas" })).toBeVisible();
  return backend;
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("aprovar com teste grátis tira a loja da fila e recusar pede só o motivo", async ({ page }) => {
  const backend = await openAdmin(page);
  const queue = page.getByRole("region", { name: "Esperando sua aprovação" });
  const odd = queue.getByRole("article", { name: "Lanches da Praça" });
  await expect(odd.getByText("E-mail não confirmado")).toBeVisible();
  await expect(odd.getByText("Mesmo celular da loja Burger da Vila")).toBeVisible();
  await expect(odd.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/5511987650002");
  expect(await noOverflow(page)).toBe(true);

  await queue.getByRole("article", { name: "Pizzaria do Bairro" }).getByRole("button", { name: "Aprovar" }).click();
  const approve = page.getByRole("dialog", { name: "Aprovar Pizzaria do Bairro?" });
  await expect(approve.getByRole("radio", { name: "15 dias" })).toBeChecked();
  await approve.getByText("30 dias").click();
  await approve.getByRole("button", { name: "Aprovar", exact: true }).click();
  await expect(page.getByText("Pizzaria do Bairro aprovada.")).toBeVisible();
  await expect(queue.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Pizzaria do Bairro/ })).toContainText("Teste, 30 dias");

  await odd.getByRole("button", { name: "Recusar" }).click();
  const refuse = page.getByRole("dialog", { name: "Recusar Lanches da Praça?" });
  await refuse.getByLabel(/Motivo/).fill("Celular repetido");
  await refuse.getByRole("button", { name: "Recusar", exact: true }).click();
  await expect(queue.getByText("Nenhuma loja esperando.")).toBeVisible();
  expect(backend.calls).toEqual([
    { name: "admin_review_store", body: { p_restaurant_id: "s-new", p_action: "APPROVE", p_trial_days: 30 } },
    { name: "admin_review_store", body: { p_restaurant_id: "s-odd", p_action: "REFUSE", p_reason: "Celular repetido" } },
  ]);
});

test("atenção abre a loja: marcar paga, mudar cobrança, anotar, suspender e reativar", async ({ page }) => {
  const backend = await openAdmin(page);
  const attention = page.getByRole("region", { name: "Precisam de atenção" });
  await expect(attention.getByRole("listitem")).toHaveCount(4);
  await attention.getByRole("button", { name: /Burger da Vila Mensalidade venceu/ }).click();
  const burger = page.getByRole("dialog", { name: "Burger da Vila" });
  await expect(burger.getByText(/Cardápio Web com erro desde/)).toBeVisible();
  await burger.getByRole("button", { name: "Marcar como paga" }).click();
  await page.getByRole("dialog", { name: "Marcar a mensalidade como paga?" }).getByRole("button", { name: "Marcar como paga" }).click();
  await expect(burger.getByText(/^Vence em/)).toBeVisible();

  await burger.getByRole("button", { name: "Mudar cobrança" }).click();
  const billing = page.getByRole("dialog", { name: "Cobrança de Burger da Vila" });
  await billing.getByLabel("Valor por mês (R$)").fill("abc");
  await billing.getByRole("button", { name: "Salvar" }).click();
  await expect(billing.getByRole("alert")).toContainText("Informe o valor da mensalidade");
  await billing.getByLabel("Valor por mês (R$)").fill("1.250,50");
  await billing.getByLabel("Próximo vencimento").fill(day(10));
  await billing.getByRole("button", { name: "Salvar" }).click();
  await expect(burger.getByText("R$ 1.250,50")).toBeVisible();

  await burger.getByLabel(/Suas anotações/).fill("Dono prefere ligação à tarde.");
  await burger.getByRole("button", { name: "Salvar anotação" }).click();
  await expect(burger.getByText("Anotação salva.")).toBeVisible();
  // Closing with the keyboard keeps what was typed after the last save.
  await burger.getByLabel(/Suas anotações/).fill("Dono prefere ligação à noite.");
  await page.keyboard.press("Escape");
  await expect(burger).toHaveCount(0);
  expect(backend.stores.find(item => item.id === "s-burger")!.note).toBe("Dono prefere ligação à noite.");

  await page.getByRole("button", { name: /^Cantina da Vila/ }).click();
  const vila = page.getByRole("dialog", { name: "Cantina da Vila" });
  await vila.getByRole("button", { name: "Suspender loja" }).click();
  const suspend = page.getByRole("dialog", { name: "Suspender Cantina da Vila?" });
  await expect(suspend.getByText(/Há 2 rotas em andamento agora: elas continuam até o fim/)).toBeVisible();
  await suspend.getByRole("button", { name: "Suspender", exact: true }).click();
  await vila.getByRole("button", { name: "Reativar loja" }).click();
  await page.getByRole("dialog", { name: "Reativar Cantina da Vila?" }).getByRole("button", { name: "Reativar", exact: true }).click();
  await expect(vila.getByRole("button", { name: "Suspender loja" })).toBeVisible();
  expect(backend.calls.map(call => call.name)).toEqual(["admin_mark_store_paid", "admin_set_store_billing", "admin_save_store_note",
    "admin_save_store_note", "admin_review_store", "admin_review_store"]);
  expect(backend.calls[1].body).toEqual({ p_restaurant_id: "s-burger", p_fee_cents: 125050, p_due_on: day(10) });
});

test("lista filtra e procura; loja que mudou em outro aparelho avisa e atualiza", async ({ page }) => {
  const backend = await openAdmin(page);
  const list = page.getByRole("region", { name: "Lojas", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(5);
  await list.getByRole("button", { name: "Suspensas 1" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("button", { name: "Todas 5" }).click();
  await list.getByRole("searchbox").fill("sintetico");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("searchbox").fill("nada disso");
  await expect(list.getByText("Nenhuma loja encontrada.")).toBeVisible();

  backend.stores[0].status = "ACTIVE";
  await page.getByRole("article", { name: "Pizzaria do Bairro" }).getByRole("button", { name: "Aprovar" }).click();
  const dialog = page.getByRole("dialog", { name: "Aprovar Pizzaria do Bairro?" });
  await dialog.getByRole("button", { name: "Aprovar", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("A situação da loja já mudou");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("article", { name: "Pizzaria do Bairro" })).toHaveCount(0);
});

test("erros e sugestões de lojas e motoboys: responder, resolver e reabrir", async ({ page }) => {
  await openAdmin(page);
  const inbox = page.getByRole("region", { name: "Erros e sugestões" });
  const report = inbox.getByRole("article", { name: "Erro de Cantina da Vila, Helena Prado" });
  await expect(report.getByRole("link", { name: "Responder no WhatsApp" })).toHaveAttribute("href", "https://wa.me/5511987650001");
  await expect(inbox.getByRole("article", { name: "Sugestão de Bruno Alves, motoboy em Burger da Vila" })).toBeVisible();
  await report.getByRole("button", { name: "Marcar como resolvida" }).click();
  await expect(inbox.getByRole("article")).toHaveCount(1);
  await expect(inbox.getByRole("heading", { name: "Erros e sugestões" })).toBeFocused();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(inbox.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("Mensagem reaberta.")).toBeInViewport();
  await report.getByRole("button", { name: "Marcar como resolvida" }).click();
  await inbox.getByRole("button", { name: "Ver resolvidas" }).click();
  await report.getByRole("button", { name: "Reabrir" }).click();
  await expect(inbox.getByText("Nenhuma mensagem resolvida.")).toBeVisible();
});

test("avisos neste aparelho: cada tipo liga e desliga sozinho", async ({ page }) => {
  await page.addInitScript(() => {
    let permission = "default";
    let subscribed = false;
    const endpoint = "https://fcm.googleapis.com/fcm/send/e2e-admin";
    const subscription = { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }) };
    Object.defineProperty(Notification, "permission", { get: () => permission });
    Notification.requestPermission = async () => { permission = "granted"; return "granted"; };
    const registration = { pushManager: { getSubscription: async () => (subscribed ? subscription : null),
      subscribe: async () => { subscribed = true; return subscription; } } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration } });
  });
  const backend = await openAdmin(page);
  const alerts = page.getByRole("group", { name: "Avisar neste aparelho" });
  await alerts.getByRole("checkbox", { name: "Loja nova esperando" }).click();
  await expect(alerts.getByRole("checkbox", { name: "Loja nova esperando" })).toBeChecked();
  await alerts.getByRole("checkbox", { name: "Mensagem recebida" }).click();
  await expect(alerts.getByRole("checkbox", { name: "Mensagem recebida" })).toBeChecked();
  await alerts.getByRole("checkbox", { name: "Loja nova esperando" }).click();
  await expect(alerts.getByRole("checkbox", { name: "Loja nova esperando" })).not.toBeChecked();
  const saved = { p_endpoint: "https://fcm.googleapis.com/fcm/send/e2e-admin", p_p256dh: "B".repeat(87), p_auth: "a".repeat(22) };
  expect(backend.push).toEqual([
    { ...saved, p_signups: true, p_reports: false }, { ...saved, p_signups: true, p_reports: true }, { ...saved, p_signups: false, p_reports: true },
  ]);
});

test("quem não administra não entra; o dono da plataforma com loja tem o link no menu", async ({ page }) => {
  await mockSupabase(page, { existing: true });
  await login(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  await expect(page.getByRole("link", { name: "Dados da loja" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Administração das lojas" })).toHaveCount(0);
  await page.goto("/administracao");
  await expect(page).toHaveURL(/\/dashboard$/);

  await mockSupabase(page, { existing: true, admin: true, rpc: adminBackend().rpc });
  await page.reload();
  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  await page.getByRole("link", { name: "Administração das lojas" }).click();
  await expect(page.getByRole("link", { name: `Painel da ${testRestaurant.name}` })).toBeVisible();
});

test("loja esperando não abre o painel e entra sozinha quando é aprovada", async ({ page }) => {
  await page.clock.install();
  const calls = await mockSupabase(page, { existing: true, storeStatus: "PENDING" });
  await login(page);
  await expect(page).toHaveURL(/\/aguardando$/);
  await expect(page.getByText("Em análise")).toBeVisible();
  await expect.poll(() => calls.adminAlerts).toBeGreaterThan(0);
  await page.goto("/relatorios");
  await expect(page).toHaveURL(/\/aguardando$/);
  await expect(page.getByText("Em análise")).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  calls.store.status = "ACTIVE";
  await page.clock.runFor(16_000);
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(calls.unexpected).toEqual([]);
});

for (const [status, heading] of [["SUSPENDED", "O painel da sua loja está pausado."], ["REFUSED", "O cadastro da sua loja não foi aprovado."]] as const)
  test(`loja ${status} vê o motivo e o WhatsApp da RPM`, async ({ page }) => {
    await mockSupabase(page, { existing: true, storeStatus: status });
    await login(page);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByRole("link", { name: "Falar com a RPM no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5511916178326\?text=/);
    await expect(page.getByRole("button", { name: "Sair", exact: true })).toBeVisible();
  });

test("loja relata um erro pelo menu; uma falha não perde nem repete a mensagem", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  const calls = await mockSupabase(page, { existing: true, rpc: { submit_feedback: body => {
    sent.push(body);
    return sent.length === 1 ? { status: 500, json: { message: "falha", code: "XX000" } } : { json: "33333333-3333-4333-8333-333333333333" };
  } } });
  await login(page);
  await page.getByRole("button", { name: `${testRestaurant.name}, abrir menu` }).click();
  await page.getByRole("button", { name: "Relatar erro ou sugestão" }).click();
  const dialog = page.getByRole("dialog", { name: "Relatar erro ou sugestão" });
  await dialog.getByRole("button", { name: "Enviar para a RPM" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Escreva o que aconteceu");
  await dialog.getByRole("textbox").fill("O relatório não abre.");
  await dialog.getByRole("button", { name: "Enviar para a RPM" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Não foi possível enviar");
  await expect(dialog.getByRole("textbox")).toHaveValue("O relatório não abre.");
  await dialog.getByRole("button", { name: "Enviar para a RPM" }).click();
  await expect(page.getByRole("dialog", { name: "Mensagem enviada" })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0]).toMatchObject({ p_kind: "ERROR", p_message: "O relatório não abre.", p_restaurant_id: testRestaurant.id });
  await expect.poll(() => calls.adminAlerts).toBe(1);
});
