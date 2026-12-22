import { expect, test, type Page } from "@playwright/test";
import { groupBox, selectAll } from "./support/orders";

async function area(page: Page, name: string) {
  // "Acompanhar rotas" is a modal: close it before using the columns.
  if (await page.locator(".ops-tracker").isVisible()) await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Central de operações", exact: true })).toBeVisible();
  const tab = page.getByRole("tab", { name, exact: true });
  if (await tab.isVisible()) await tab.click();
}
/** Routes have no column: they live in "Acompanhar rotas". */
async function routes(page: Page) {
  const tracker = page.getByRole("dialog", { name: "Acompanhar rotas" });
  if (!(await tracker.isVisible())) await page.locator(".ops-follow-routes").click();
  await expect(tracker).toBeVisible();
}
const route = (page: Page, reference: string) =>
  page.getByRole("article", { name: `Rota ${reference}`, exact: true });

test("observações integrais e conferência ampliada preservam foco e montagem em 320/375/390", async ({ page }) => {
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/preview/operacao?scenario=worst");
    const originalNote = await page.locator(".ops-order").filter({ hasText: "#1048" }).locator(".ops-order-note").innerText();
    await selectAll(page, "1048");
    await page.getByRole("tab", { name: /^Montagem/ }).click();
    await expect(page.locator(".ops-stop-note").first()).toContainText(originalNote.replace(/^!\s*/, ""));
    const expand = page.getByRole("button", { name: "Ampliar conferência da rota" });
    await expand.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Conferir montagem" });
    await expect(dialog.getByRole("button", { name: "Fechar conferência" })).toBeFocused();
    await expect(dialog).toContainText("Alergia alimentar: conferir etiqueta.");
    await expect(dialog).toContainText("Não deixar na recepção sem confirmação.");
    await expect(dialog).toContainText("Entrada pela portaria de visitantes.");
    await expect(dialog.locator(".ops-stop-address").first()).toHaveText(/Avenida/);
    await expect(dialog).toContainText("Demonstração · dados fictícios");
    expect(await dialog.locator(".ops-stop-note").first().evaluate(el => el.scrollHeight <= el.clientHeight && getComputedStyle(el).webkitLineClamp === "none")).toBe(true);
    expect(await dialog.locator(".ops-sequence-controls button").evaluateAll(elements => elements.every(el => el.getBoundingClientRect().width >= 44 && el.getBoundingClientRect().height >= 44))).toBe(true);
    await dialog.getByRole("button", { name: "Mover pedido 1048 para baixo" }).click();
    await expect(dialog.locator(".ops-stop-content").nth(1)).toContainText("#1048");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(expand).toBeFocused();
    await expect(page.locator(".ops-stop-content").nth(1)).toContainText("#1048");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("conferência de pico amplia sequência e atribui somente PREPARING", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/preview/operacao?scenario=busy");
  await groupBox(page, "Atrasados").click();
  await page.getByRole("tab", { name: /^Montagem/ }).click();
  await page.evaluate(() => document.fonts.ready);
  const measure = async () => page.locator(".ops-sequence li").evaluateAll(rows => {
    const list = rows[0].closest(".ops-panel-scroll")!.getBoundingClientRect();
    const top = Math.max(0, list.top), bottom = Math.min(innerHeight, list.bottom);
    return {
      visibleHeight: bottom - top,
      completeStops: rows.filter(el => { const r = el.getBoundingClientRect(); return r.top >= top && r.bottom <= bottom; }).length,
    };
  });
  const inline = await measure();
  await page.getByRole("button", { name: "Ampliar conferência da rota" }).click();
  const dialog = page.getByRole("dialog", { name: "Conferir montagem" });
  const expanded = await measure();
  // Text metrics differ between Windows and Linux; prove useful capacity and area.
  expect(expanded.completeStops).toBeGreaterThanOrEqual(inline.completeStops + 2);
  expect(expanded.visibleHeight).toBeGreaterThanOrEqual(inline.visibleHeight * 1.8);
  for (const control of [dialog.getByLabel("Motoboy disponível"), dialog.getByRole("button", { name: "Atribuir rota (demo)" })]) {
    const r = await control.boundingBox();
    expect(r!.y + r!.height).toBeLessThanOrEqual(844);
  }
  await dialog.getByLabel("Motoboy disponível").selectOption("livia");
  await dialog.getByRole("button", { name: "Atribuir rota (demo)" }).click();
  await expect(dialog).not.toBeVisible();
  // The new route waits for its release: the banner's button takes the focus.
  await expect(page.getByRole("button", { name: "Abrir e liberar" })).toBeFocused();
  await routes(page);
  await expect(route(page, "R-43")).toContainText("Em preparação");
  await expect(route(page, "R-43")).toContainText("Lívia Oliveira");
  await expect(route(page, "R-43").getByRole("button", { name: /Iniciar rota/ })).toHaveCount(0);
});

test("pico preserva área útil no desktop e atribuição acessível no mobile", async ({ page }) => {
  // Compare a mesma fixture diurna: a data explícita na virada do dia ocupa mais altura.
  // setFixedTime estabiliza Date sem pausar timers de hidratação ou interação.
  await page.clock.setFixedTime(new Date("2026-10-12T18:00:00Z"));
  for (const [width, height] of [[1280, 800], [1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/preview/operacao?scenario=busy");
    // Fontes locais precisam estar prontas antes de medir a geometria das linhas.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await groupBox(page, "Atrasados").click();
    const completeRows = async (selector: string) => page.locator(selector).evaluateAll((rows) => {
      const list = rows[0].closest(".ops-panel-scroll")!.getBoundingClientRect();
      return rows.filter(row => {
        const rect = row.getBoundingClientRect();
        return rect.top >= Math.max(0, list.top) && rect.bottom <= Math.min(innerHeight, list.bottom);
      }).length;
    });
    // On a phone the "Rota esperando liberação" banner (R-42 waits here) takes one row's height.
    expect(await completeRows(".ops-order")).toBeGreaterThanOrEqual(width === 390 ? 5 : 8);
    const builderTab = page.getByRole("tab", { name: /^Montagem/ });
    if (await builderTab.isVisible()) await builderTab.click();
    // Same banner on a phone: the column gives up its height so "Atribuir rota" stays on screen (checked below).
    expect(await completeRows(".ops-sequence li")).toBeGreaterThanOrEqual(width === 390 ? 2 : 3);
    if (width === 390) {
      const bounds = await page.getByRole("button", { name: "Atribuir rota (demo)" }).boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height);
    }
    await expect(page.getByText("Demonstração com dados fictícios.", { exact: true })).toBeVisible();
  }
});

test("montagem com textos extremos mantém controles e fallback de toque em 320/390", async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/preview/operacao?scenario=worst");
    await expect(page.locator("#ops-panel-orders .ops-panel-footer")).toHaveCount(0);
    await selectAll(page, "1048");
    await page.getByRole("tab", { name: /^Montagem/ }).click();
    const buttons = page.locator(".ops-sequence-controls button");
    expect(await buttons.evaluateAll(elements => elements.every(el => {
      const rect = el.getBoundingClientRect();
      return rect.width >= 44 && rect.height >= 44;
    }))).toBe(true);
    await expect(page.locator(".ops-stop-content").first()).toContainText("Maria Aparecida de Albuquerque e Vasconcelos");
    await page.getByRole("button", { name: "Mover pedido 1048 para baixo" }).press("Enter");
    await expect(page.locator(".ops-stop-content").nth(1)).toContainText("#1048");
    await page.getByRole("button", { name: "Remover pedido 1048 da montagem" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByRole("button", { name: "Atribuir rota (demo)" })).toBeEnabled();
  }
});

test("cadastro e despacho locais: reserva, início pelo motoboy, bloqueio e retorno à fila", async ({
  page,
}) => {
  const errors: string[] = [];
  const failures: string[] = [];
  const unexpected: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("requestfailed", (r) => failures.push(r.url()));
  page.on("request", (r) => {
    if (r.method() !== "GET" || new URL(r.url()).hostname !== "127.0.0.1")
      unexpected.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/preview/operacao");
  await expect(
    page.getByRole("heading", { name: "Central de operações" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Novo pedido", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Novo pedido", exact: true });
  // Quick order: the WhatsApp comes first.
  await expect(form.getByLabel("WhatsApp", { exact: true })).toBeFocused();
  await form
    .getByLabel("Nome do cliente", { exact: true })
    .fill("Cliente fictício de teste");
  await form.getByLabel("WhatsApp", { exact: true }).fill("(11) 90000-0000");
  await form.getByLabel("Endereço", { exact: true }).fill("Rua fictícia, 99");
  await form.getByLabel("Bairro", { exact: true }).fill("Centro");
  await form
    .getByLabel("Complemento / referência", { exact: true })
    .fill("Portaria azul");
  await form
    .getByLabel("Observações", { exact: true })
    .fill("Conferir embalagem");
  await form.getByRole("button", { name: "Cadastrar pedido (demo)" }).click();
  await expect(form).not.toBeVisible();
  for (const ref of ["1049", "1048", "1047"])
    await page
      .getByRole("checkbox", { name: `Selecionar pedido ${ref}`, exact: true })
      .check();
  if (await page.getByRole("tab", { name: /^Montagem/ }).isVisible())
    await page.getByRole("tab", { name: /^Montagem/ }).click();
  await page
    .getByRole("button", { name: "Mover pedido 1049 para baixo" })
    .click();
  await expect(page.getByLabel("Motoboy disponível")).toHaveValue("joao");
  await page.getByRole("button", { name: "Atribuir rota (demo)" }).click();
  await expect(page.getByRole("region", { name: "Retiradas para liberar" })).toContainText("R-43 · João Martins");
  await expect(page.getByRole("button", { name: "Abrir e liberar" })).toBeFocused();
  await page.getByRole("button", { name: "Abrir e liberar" }).click();
  const created = route(page, "R-43");
  await expect(created).toBeFocused();
  await expect(created).toContainText("Em preparação");
  await expect(created.getByRole("listitem").first()).toContainText("1048");
  await expect(
    created.getByRole("button", { name: /Iniciar rota/ }),
  ).toHaveCount(0);
  await area(page, "Motoboys");
  const joao = page.locator(".ops-courier").filter({ hasText: "João Martins" });
  await expect(joao).toContainText("Reservado");
  await expect(page.locator(".ops-courier.is-next")).toContainText(
    "Lívia Oliveira",
  );
  await routes(page);
  await created.getByRole("button", { name: "Editar montagem" }).click();
  if (await page.getByRole("tab", { name: /^Montagem/ }).isVisible())
    await expect(page.getByRole("tab", { name: /^Montagem/ })).toBeFocused();
  await page
    .getByRole("button", { name: "Remover pedido 1047 da montagem" })
    .click();
  await page.getByRole("button", { name: "Salvar montagem (demo)" }).click();
  await routes(page);
  await expect(created.getByRole("listitem")).toHaveCount(2);
  await created.getByRole("button", { name: "Liberar retirada", exact: true }).click();
  // Released: the banner no longer lists it (R-42 still waits).
  await expect(page.getByRole("region", { name: "Retiradas para liberar" })).not.toContainText("R-43");
  await created
    .getByRole("button", { name: "Visão do motoboy (demo)" })
    .click();
  const driver = page.getByRole("dialog", { name: "Aplicativo do motoboy" });
  await expect(driver).toContainText("Cliente fictício de teste");
  await expect(driver).toContainText("Portaria azul");
  await driver
    .getByRole("button", { name: "Recolhi os pedidos · Iniciar rota" })
    .click();
  await expect(driver).toContainText("Em rota");
  await expect(
    driver.getByRole("heading", { name: /#1048/ }),
  ).toBeFocused();
  await expect(
    created.getByRole("button", { name: "Editar montagem" }),
  ).toHaveCount(0);
  await driver.getByRole("button", { name: "Entregue", exact:true }).click();
  await driver.getByRole("button", { name: "Entregue", exact:true }).click();
  await expect(driver).toContainText("Retornando");
  await expect(
    driver.getByRole("button", { name: "Confirmar retorno — simulação" }),
  ).toBeFocused();
  await driver
    .getByRole("button", { name: "Confirmar retorno — simulação" })
    .click();
  await expect(driver).toContainText("final da fila");
  await expect(
    driver.getByRole("button", { name: "Fechar visão do motoboy" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  // Finished routes fold under "Concluídas hoje".
  await page.locator(".ops-routes-done > summary").click();
  await expect(created).toContainText("Concluída");
  await area(page, "Montagem");
  await expect(
    page.getByLabel("Motoboy disponível").getByRole("option"),
  ).toHaveText([
    "Lívia Oliveira · próximo da fila",
    "Bianca Souza",
    "João Martins",
  ]);
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: "Selecionar pedido 1049", exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(failures).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("PREPARING pode ajustar composição; ocorrência em ON_ROUTE exige decisão da loja", async ({
  page,
}) => {
  await page.goto("/preview/operacao");
  await routes(page);
  await route(page, "R-42")
    .getByRole("button", { name: "Editar montagem" })
    .click();
  await page
    .getByRole("button", { name: "Remover pedido 1042 da montagem" })
    .click();
  await area(page, "Pedidos");
  await page
    .getByRole("checkbox", { name: "Selecionar pedido 1048", exact: true })
    .check();
  if (await page.getByRole("tab", { name: /^Montagem/ }).isVisible())
    await page.getByRole("tab", { name: /^Montagem/ }).click();
  await page
    .getByRole("button", { name: "Mover pedido 1048 para cima" })
    .click();
  await expect(page.getByLabel("Motoboy reservado")).toBeDisabled();
  await page.getByRole("button", { name: "Salvar montagem (demo)" }).click();
  await routes(page);
  await expect(route(page, "R-42").locator(".ops-route-destination")).toHaveText([
    "#1048 · Vila Mariana",
    "#1041 · Bela Vista",
  ]);
  await expect(
    route(page, "R-41").getByRole("button", { name: "Editar montagem" }),
  ).toHaveCount(0);
  await page.getByRole("button",{name:"Abrir Central de ocorrências"}).click();
  await expect(page.getByRole("dialog",{name:"Central de ocorrências"})).toContainText("Cliente não localizado");
  await page.keyboard.press("Escape");
  await routes(page);
  await route(page, "R-41")
    .getByRole("button", { name: "Visão do motoboy (demo)" })
    .click();
  await expect(
    page.getByRole("button", { name: "Entregue",exact:true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await area(page, "Pedidos");
  await expect(
    page.getByRole("checkbox", { name: "Selecionar pedido 1042", exact: true }),
  ).not.toBeChecked();
});

test("busca, filtros e seleção em pico: grupos, limite de uma rota e lista cortada", async ({
  page,
}) => {
  await page.goto("/preview/operacao?scenario=busy");
  const orders = page.locator("#ops-panel-orders");
  await expect(orders.locator(".ops-order")).toHaveCount(60);
  await page.getByRole("button", { name: /^Mostrar mais \(\d+\)$/ }).click();
  await expect(orders.locator(".ops-order")).toHaveCount(120);
  // One click never puts more in the route than a route takes; the next one takes the group out.
  await groupBox(page, "Atrasados").click();
  await expect(orders).toContainText("30 selecionados");
  await expect(groupBox(page, "Atrasados")).toBeChecked({ indeterminate: true });
  await groupBox(page, "Atrasados").click();
  await expect(orders).toContainText("0 selecionados");
  await page.getByRole("button", { name: "Pedidos de Atrasados" }).click();
  await expect(page.getByRole("region", { name: "Atrasados", exact: true }).locator(".ops-order")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Vencem em até 10 min" })).toBeVisible();
  await page.getByLabel("Buscar pedidos").fill("não existe esse cliente");
  await expect(
    page.getByText("Nenhum resultado", { exact: true }),
  ).toBeVisible();
  await expect(orders.locator(".ops-order-group")).toHaveCount(0);
  await page.getByLabel("Buscar pedidos").fill("Centro");
  await expect(page.getByRole("region", { name: "Encontrados" })).toBeVisible();
  await page.getByLabel("Com observação").check();
  await expect(orders.locator(".ops-order").first()).toContainText(
    "Conferir referência",
  );
  await page.reload();
  await expect(page.getByLabel("Cenário")).toHaveValue("busy");
  await expect(orders).toContainText("0 selecionados");
});

test("reflow em 320/375/390, 1280/1440 e tela ampla suporta textos extremos", async ({
  page,
}) => {
  for (const width of [320, 375, 390, 640, 1280, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/preview/operacao?scenario=worst");
    await expect(
      page.getByText("Maria Aparecida de Albuquerque e Vasconcelos", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page
        .locator(".ops-order-note")
        .filter({ hasText: "<b>Sem talheres</b>" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (width >= 1100) {
      await expect(page.getByRole("tabpanel")).toHaveCount(3);
      await expect(
        page.getByRole("heading", { name: "Montagem de rota" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Motoboys", exact: true }),
      ).toBeVisible();
    } else {
      await expect(page.getByRole("tabpanel")).toHaveCount(1);
      await page.getByRole("tab", { name: "Pedidos", exact: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByRole("tab", { name: "Montagem", exact: true }),
      ).toBeFocused();
      await expect(
        page.getByRole("heading", { name: "Montagem de rota" }),
      ).toBeVisible();
    }
  }
});

test("vazio, um pedido e modal com teclado oferecem caminhos claros", async ({
  page,
}) => {
  await page.goto("/preview/operacao?scenario=empty");
  await expect(
    page.getByText("Nenhum pedido aguardando", { exact: true }),
  ).toBeVisible();
  await area(page, "Montagem");
  await expect(
    page.getByRole("button", { name: "Atribuir rota (demo)" }),
  ).toBeDisabled();
  await area(page, "Motoboys");
  await expect(
    page.getByText("Nenhum motoboy no turno", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Novo pedido", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Novo pedido", exact: true });
  await dialog.getByLabel("WhatsApp", { exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Fechar novo pedido" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Novo pedido", exact: true }),
  ).toBeFocused();
  await page.getByLabel("Cenário").selectOption("one");
  await expect(page.getByLabel("Cenário")).toBeFocused();
  await expect(
    page.getByRole("checkbox", { name: "Selecionar pedido 1048", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".ops-order")).toHaveCount(1);
});

test("cadastro valida campos vazios e celular sem perder os dados preenchidos", async ({
  page,
}) => {
  await page.goto("/preview/operacao");
  await page.getByRole("button", { name: "Novo pedido", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Novo pedido", exact: true });
  await dialog.getByLabel("Nome do cliente", { exact: true }).fill("   ");
  await dialog.getByLabel("WhatsApp", { exact: true }).fill("1234");
  await dialog.getByLabel("Endereço", { exact: true }).fill("Rua fictícia, 17");
  await dialog.getByLabel("Bairro", { exact: true }).fill("Centro");
  await dialog.getByRole("button", { name: "Cadastrar pedido (demo)" }).click();
  await expect(
    dialog.getByLabel("Nome do cliente", { exact: true }),
  ).toBeFocused();
  await dialog
    .getByLabel("Nome do cliente", { exact: true })
    .fill("Cliente de demonstração");
  await dialog.getByRole("button", { name: "Cadastrar pedido (demo)" }).click();
  await expect(dialog.getByLabel("WhatsApp", { exact: true })).toBeFocused();
  await expect(dialog.getByLabel("Endereço", { exact: true })).toHaveValue(
    "Rua fictícia, 17",
  );
  await dialog.getByLabel("WhatsApp", { exact: true }).fill("(11) 90000-0000");
  await dialog.getByLabel("Nº do pedido (opcional)").fill("BALCAO-X1");
  await dialog.getByRole("button", { name: "Cadastrar pedido (demo)" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("checkbox", {
      name: "Selecionar pedido BALCAO-X1",
      exact: true,
    }),
  ).toBeVisible();
});
