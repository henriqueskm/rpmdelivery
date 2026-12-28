import { test, expect, type Page } from "@playwright/test";
import { dayCloseBackend, dayReport } from "./support/day-close";
import { mapBoard, openMapStore } from "./support/map-board";
import { mockSupabase, testRestaurant, type RpcHandler } from "./support/supabase";

const LAYOUTS = [undefined, "map"] as const;
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const notice = (page: Page) => page.locator(".ops-day-notice");
const summaryOf = (page: Page) => page.getByRole("dialog", { name: /^Resumo de / });

async function open(page: Page, day: ReturnType<typeof dayCloseBackend>, layout?: "map", board = mapBoard()) {
  await openMapStore(page, { layout, board, rpc: { handlers: day.handlers, extraBoard: () => day.state } });
}
async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

for (const layout of LAYOUTS) test(`aviso de 10 minutos, adiar e voltar atrás (${layout ?? "colunas"})`, async ({ page }) => {
  const day = dayCloseBackend();
  day.state.dayClose = day.schedule(8);
  await open(page, day, layout);
  await expect(notice(page)).toContainText(/O dia fecha às \d{2}:\d{2}/);
  await expect(notice(page)).toContainText("Faltam 8 minutos. Os turnos de Marcos Pereira, João Martins e Carla Dias terminam junto.");
  await expect(notice(page)).toContainText("Antes de fechar, espera Rafael Souza e Diego Ramos voltarem da rua.");
  expect(await noSidewaysScroll(page)).toBe(true);

  const due = day.state.dayClose.dueAt;
  await notice(page).getByRole("button", { name: "Adiar 30 min" }).click();
  await expect(notice(page)).toContainText(/Fechamento adiado para \d{2}:\d{2}/);
  expect(day.called("postpone_day_close")[0].body).toEqual({ p_restaurant_id: testRestaurant.id, p_due_at: due });
  await notice(page).getByRole("button", { name: /^Voltar para \d{2}:\d{2}$/ }).click();
  await expect(notice(page)).toContainText("O dia fecha às");
  await notice(page).getByRole("button", { name: "Tudo bem" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator(".ops-alert-count")).toBeFocused();
});

test("no celular, o aviso sai da frente de uma aba aberta do mapa e volta depois", async ({ page, isMobile }) => {
  test.skip(!isMobile, "No computador a aba e o aviso ficam em lados opostos.");
  const day = dayCloseBackend();
  day.state.dayClose = day.schedule(-3, { blockedBy: "ORDERS" });
  await open(page, day, "map");
  await expect(notice(page)).toBeVisible();
  await page.getByRole("button", { name: /^Pedidos/ }).click();
  await expect(notice(page)).toBeHidden();
  await page.getByRole("button", { name: "Fechar Pedidos" }).click();
  await expect(notice(page)).toBeVisible();
});

test("em dia sem movimento não há aviso, e um horário distante também não", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.dayClose = day.schedule(5, { closes: false });
  await open(page, day);
  await expect(page.getByRole("heading", { name: "Central de operações" })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("esperando o motoboy: fechar agora pergunta antes e abre o resumo", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.dayClose = day.schedule(-3, { blockedBy: "ROUTES" });
  await open(page, day, "map");
  await expect(notice(page)).toContainText("Esperando Rafael Souza e Diego Ramos para fechar o dia");
  await notice(page).getByRole("button", { name: "Fechar agora" }).click();
  const question = page.getByRole("dialog", { name: "Fechar o dia agora?" });
  await expect(question).toContainText("Rafael Souza e Diego Ramos continuam em turno até voltar.");
  await question.getByRole("button", { name: "Voltar" }).click();
  expect(day.called("close_store_day")).toHaveLength(0);
  await notice(page).getByRole("button", { name: "Fechar agora" }).click();
  await question.getByRole("button", { name: "Fechar o dia" }).click();
  await expect(summaryOf(page)).toBeVisible();
  expect(day.called("close_store_day")).toHaveLength(1);
});

for (const layout of LAYOUTS) test(`pedido sem rota segura o fechamento (${layout ?? "colunas"})`, async ({ page }) => {
  const board = mapBoard();
  board.orders = board.orders.filter(order => order.deliveryStatus !== "WAITING" || order.reference === "203");
  const day = dayCloseBackend(dayReport(0, true));
  day.state.dayClose = day.schedule(-3, { blockedBy: "ORDERS" });
  await open(page, day, layout, board);
  await expect(notice(page)).toContainText("O dia não fechou: 1 pedido sem rota");
  await expect(notice(page)).toContainText("#203 · Jardim São Mateus");
  await expect(notice(page)).toContainText("há 1 h 15 min");
  await expect(notice(page)).toContainText(/Sem resposta até \d{2}:\d{2}, fecha e o pedido aparece no resumo\./);
  expect(await noSidewaysScroll(page)).toBe(true);
  await notice(page).getByRole("button", { name: "Fechar assim mesmo" }).click();
  const question = page.getByRole("dialog", { name: "Fechar o dia agora?" });
  await expect(question).toContainText("3 turnos terminam agora. Rafael Souza e Diego Ramos continuam em turno até voltar. 1 pedido fica sem rota e continua no painel.");
  await question.getByRole("button", { name: "Fechar o dia" }).click();
  await expect(summaryOf(page)).toContainText("1 pedido ficou sem rota: #126, Vila Belém. Ele continua no painel.");
});

test("ver pedido: mostra o pedido esquecido", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.dayClose = day.schedule(-3, { blockedBy: "ORDERS" });
  await open(page, day, "map");
  await expect(notice(page)).toContainText("pedidos sem rota");
  await notice(page).getByRole("button", { name: "Ver pedido" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator(".ops-map-tapped")).toContainText("#203");
});

test("o resumo abre sozinho até a loja concluir, corrige um pagamento e muda os totais", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.daySummary = "close-1";
  await open(page, day, "map");
  const summary = summaryOf(page);
  await expect(summary).toContainText(/Fechado sozinho às \d{2}:\d{2}, depois que Rafael Souza voltou\. Conta desde/);
  // 5290 + 4550 cash, 8790 + 11980 card, 6400 Pix; 3 × 4000 + 8 × 700 to pay. Cash is not in what is paid.
  await expect(summary.getByRole("definition").filter({ hasText: "R$ 370,10" })).toBeVisible();
  await expect(summary.getByRole("definition").filter({ hasText: "R$ 176,00" })).toBeVisible();
  await expect(summary.getByRole("region", { name: "Pagamentos" })).toContainText("R$ 98,40");
  const occurrences = summary.getByRole("region", { name: "Ocorrências" });
  await expect(occurrences).toContainText("#104 · Cliente não respondeu · Marcos PereiraEntregue depois");
  await expect(occurrences).toContainText("#102 · Faltou item · Dani LimaItem enviado depois");
  expect(await noSidewaysScroll(page)).toBe(true);

  await expect(summary).toContainText("Marcos Pereira1 sem pagamento");
  await expect(summary).toContainText("#106 sem forma de pagamento. Marcos Pereira pode ter recebido na porta.");
  await summary.getByRole("button", { name: "Informar o pagamento do pedido 106" }).click();
  const form = summary.getByRole("form", { name: "Pagamento do pedido 106" });
  await form.getByRole("button", { name: "Salvar" }).click();
  await expect(form.getByRole("alert")).toHaveText("Escolha como o cliente pagou.");
  await form.getByText("Dinheiro").click();
  await form.getByRole("button", { name: "Salvar" }).click();
  await expect(form.getByRole("alert")).toHaveText("Informe o valor cobrado, como 52,90.");
  await form.getByLabel("Valor cobrado").fill("45,00");
  await form.getByRole("button", { name: "Salvar" }).click();
  await expect(summary.getByText("Pagamento corrigido. Os totais já mudaram.")).toBeVisible();
  expect(day.called("correct_day_payment")[0].body).toEqual({ p_restaurant_id: testRestaurant.id, p_close_id: "close-1",
    p_delivery_id: "d-106", p_method: "CASH", p_amount_cents: 4500 });
  await expect(summary).not.toContainText("sem forma de pagamento");
  await expect(summary.getByRole("region", { name: "Pagamentos" })).toContainText("R$ 143,40");
  await expect(summary).toContainText("corrigido por Operador Teste, era: Não informado");
  await expect(summary.getByRole("button", { name: "Corrigir o pagamento do pedido 106" })).toBeFocused();

  // Escape leaves the correction first, then the summary.
  await summary.getByRole("button", { name: "Corrigir o pagamento do pedido 106" }).click();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(summary).toBeVisible();
  await summary.getByRole("button", { name: "Concluir" }).click();
  await expect(summary).toHaveCount(0);
  await expect.poll(() => day.called("mark_day_close_seen").length).toBe(1);
  // The next reads of the board do not bring it back.
  await page.waitForResponse(/get_operations_board/);
  await expect(summary).toHaveCount(0);
});

test("pelo teclado, nada do resumo fica escondido atrás do título ou dos botões", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.daySummary = "close-1";
  await open(page, day, "map");
  await summaryOf(page).getByText("Dani Lima", { exact: true }).click();
  for (const key of [...Array(12).fill("Tab"), ...Array(12).fill("Shift+Tab")]) {
    await page.keyboard.press(key);
    expect(await page.evaluate(() => {
      const active = document.activeElement!, { x, y, width, height } = active.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return !active.closest(".day-summary") || active.contains(top) || top!.contains(active);
    }), key).toBe(true);
  }
});

test("o resumo espera a loja terminar o que está fazendo", async ({ page }) => {
  const day = dayCloseBackend();
  await open(page, day, "map");
  await page.getByRole("button", { name: "Novo pedido" }).click();
  day.state.daySummary = "close-1";
  await page.waitForResponse(/get_operations_board/);
  const form = page.getByRole("dialog", { name: "Novo pedido" });
  await expect(form).toBeVisible();
  await expect(summaryOf(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(summaryOf(page)).toBeVisible({ timeout: 8_000 });
});

test("imprimir leva só o resumo", async ({ page }) => {
  const day = dayCloseBackend();
  day.state.daySummary = "close-1";
  await page.addInitScript(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await open(page, day);
  await summaryOf(page).getByRole("button", { name: "Imprimir" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("main.operations")).toBeHidden();
  await expect(summaryOf(page).getByRole("region", { name: "Pagamentos" })).toBeVisible();
  await expect(page.locator(".day-summary-end")).toBeHidden();
});

test("relatórios: os dias fechados abrem o mesmo resumo", async ({ page }) => {
  const day = dayCloseBackend();
  await mockSupabase(page, { existing: true, rpc: day.handlers });
  await signIn(page);
  await page.goto("/relatorios");
  const list = page.getByRole("region", { name: "Dias fechados" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("listitem").nth(2)).toContainText("Fechado por Operador Teste");
  await list.getByRole("button", { name: "Ver todos os 4" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await list.getByRole("listitem").first().getByRole("button").click();
  const summary = summaryOf(page);
  await summary.getByText("Dani Lima", { exact: true }).click();
  await summary.getByRole("button", { name: "Corrigir o pagamento do pedido 101" }).click();
  await summary.getByRole("form").getByText("Pix").click();
  await summary.getByRole("form").getByRole("button", { name: "Salvar" }).click();
  await expect(summary).toContainText("corrigido por Operador Teste, era: Dinheiro R$ 52,90");
  await summary.getByRole("button", { name: "Concluir" }).click();
  await expect(list.getByRole("listitem").first()).toContainText("corrigido");
  expect(day.called("mark_day_close_seen")).toHaveLength(0);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test("relatórios: sem dia fechado, e quando a lista não carrega", async ({ page }) => {
  let fail = true;
  const days: RpcHandler = () => fail ? { status: 500, json: { message: "test failure" } } : { json: [] };
  await mockSupabase(page, { existing: true, rpc: { get_closed_days: days } });
  await signIn(page);
  await page.goto("/relatorios");
  const list = page.getByRole("region", { name: "Dias fechados" });
  await expect(list.getByRole("alert")).toContainText("Não foi possível carregar os dias fechados.");
  fail = false;
  await list.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(list).toContainText("Nenhum dia fechado ainda.");
});

test("um resumo antigo, sem a lista de entregas, abre sem correção", async ({ page }) => {
  const day = dayCloseBackend();
  const { periodStart, periodEnd, couriers, orders, payments } = dayReport();
  const old = { periodStart, periodEnd, couriers, orders, payments };
  await mockSupabase(page, { existing: true, rpc: { ...day.handlers, get_day_close_report: () => ({ json: old }) } });
  await signIn(page);
  await page.goto("/relatorios");
  await page.getByRole("region", { name: "Dias fechados" }).getByRole("listitem").nth(1).getByRole("button").click();
  await expect(summaryOf(page)).toContainText("Cobrou R$ 52,90 em dinheiro");
  await expect(summaryOf(page).getByRole("button", { name: /Corrigir|Informar/ })).toHaveCount(0);
  await expect(summaryOf(page).getByRole("region", { name: "Ocorrências" })).toHaveCount(0);
});

test("dados da loja: liga o fechamento e muda o horário", async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  const settings = { maxStops: 8, maxDetourMinutes: 7, neighborMeters: 1500, autoDispatch: false, autoDispatchHoldMinutes: 5, deliveryCodeRequired: false, canEdit: true };
  let dayClose = { on: false, time: "23:30", nextAt: null as string | null };
  await mockSupabase(page, { existing: true, rpc: {
    get_route_settings: () => ({ json: { ...settings, dayClose } }),
    set_day_close_schedule: body => {
      saved.push(body);
      dayClose = { on: Boolean(body.p_on), time: String(body.p_time), nextAt: body.p_on ? new Date(Date.now() + 60_000).toISOString() : null };
      return { json: { ...settings, dayClose } };
    } } });
  await signIn(page);
  await page.goto("/loja");
  const form = page.getByRole("form", { name: "Fechar o dia sozinho" });
  await expect(form.getByRole("switch", { name: "Fechar o dia sozinho" })).not.toBeChecked();
  await expect(form.getByLabel("Horário")).toHaveCount(0);
  await form.getByRole("switch", { name: "Fechar o dia sozinho" }).click();
  await expect(form.getByText("Fechamento automático ligado.")).toBeVisible();
  await expect(form.getByText(/^Próximo fechamento: /)).toBeVisible();
  await expect(form.getByRole("button", { name: "Salvar horário" })).toHaveCount(0);
  await form.getByLabel("Horário").fill("00:15");
  await form.getByRole("button", { name: "Salvar horário" }).click();
  await expect(form.getByText("Horário salvo.")).toBeVisible();
  expect(saved).toEqual([{ p_restaurant_id: testRestaurant.id, p_on: true, p_time: "23:30" }, { p_restaurant_id: testRestaurant.id, p_on: true, p_time: "00:15" }]);
  expect(await noSidewaysScroll(page)).toBe(true);
});
