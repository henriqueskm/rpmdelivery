import { test, expect, type Page } from "@playwright/test";
import { mapBoard, openMapStore, STORE } from "./support/map-board";
import { groupBox } from "./support/orders";

test.use({ timezoneId: "America/Sao_Paulo" });

const map = (page: Page) => page.getByRole("region", { name: /^Mapa da operação/ });
const filter = (page: Page, name: string) => page.getByRole("group", { name: "O que aparece no mapa" }).getByRole("button", { name });
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Abas da operação" }).getByRole("button", { name });
const pins = (page: Page) => map(page).locator(".ops-pin");
const couriers = (page: Page) => map(page).locator(".ops-courier-pin");
/** Puts an order in the route: a click with the mouse; with a finger, the order opens first. */
async function pick(page: Page, reference: string) {
  const pin = map(page).getByRole("button", { name: new RegExp(`^Pedido ${reference},`) });
  if (test.info().project.name === "mobile-chromium") {
    await pin.tap();
    await page.getByRole("region", { name: `Pedido ${reference}` }).getByRole("button", { name: "Pôr na rota" }).tap();
  } else await pin.click();
  await expect(map(page).getByRole("button", { name: new RegExp(`^Pedido ${reference},.*Tirar da rota$`) })).toBeVisible();
}

test("colunas é o padrão; o menu da loja troca para o mapa inteiro, neste computador, e volta", async ({ page }) => {
  await openMapStore(page);
  await expect(page.getByRole("heading", { name: /^Montagem de rota/, includeHidden: true })).toBeAttached();
  await expect(map(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }).click();
  await page.getByRole("radio", { name: "Mapa inteiro" }).check();
  await expect(map(page)).toBeVisible();
  await expect(page.locator(".ops-workspace, .ops-mobile-tabs")).toHaveCount(0);
  await page.reload();
  await expect(map(page)).toBeVisible();
  await page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }).click();
  await page.getByRole("radio", { name: "Colunas" }).check();
  await expect(map(page)).toHaveCount(0);
  await expect(page.locator(".ops-workspace")).toBeVisible();
});

test("filtros combinam; abrir uma aba aplica só o dela e fechar devolve, sempre no mesmo mapa", async ({ page }) => {
  const { maps } = await openMapStore(page, { layout: "map" });
  await expect(pins(page)).toHaveCount(5);
  await expect(couriers(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "1 pedido sem endereço no mapa" })).toBeVisible();
  await filter(page, "Acompanhar rotas").click();
  await expect(couriers(page)).toHaveCount(0);
  await expect(filter(page, "Acompanhar rotas")).toHaveAttribute("aria-pressed", "false");

  await tab(page, "Rotas").click();
  await expect(page.getByRole("region", { name: "Rotas", exact: true })).toContainText("2 rotas na rua");
  await expect(couriers(page)).toHaveCount(2);
  await expect(pins(page)).toHaveCount(0);
  await tab(page, "Motoboys").click();
  await expect(page.getByRole("region", { name: "Rotas", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Motoboys", exact: true })).toContainText("Marcos Pereira");
  await tab(page, "Pedidos").click();
  await expect(pins(page)).toHaveCount(5);
  await expect(couriers(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Fechar Pedidos" }).click();
  await expect(tab(page, "Pedidos")).toBeFocused();
  await expect(filter(page, "Aguardando despacho")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page, "Montagem de rota")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page, "Acompanhar rotas")).toHaveAttribute("aria-pressed", "false");
  // Mapbox bills each map created: everything above happened on one.
  expect(maps.count).toBe(1);
});

test("montar, atribuir e liberar uma rota sem sair do mapa", async ({ page }) => {
  const { calls, maps } = await openMapStore(page, { layout: "map" });
  await pick(page, "203");
  await pick(page, "201");
  const chosen = map(page).locator(".ops-pin[data-selected]");
  await expect(chosen).toHaveCount(2);
  // Late is told by more than its red: the "!" stays when the order enters the route.
  await expect(map(page).locator('.ops-pin[data-order="d-203"]')).toHaveText("1!#203");
  const bar = page.getByRole("region", { name: "Rota em montagem" });
  await expect(bar).toContainText("2 pedidos na rota");
  await bar.getByRole("combobox").selectOption({ label: "João Martins" });
  await bar.getByRole("button", { name: "Atribuir rota" }).click();
  await expect(page.getByRole("region", { name: "Retiradas para liberar" })).toContainText("R-3 · João Martins");
  await expect(bar).toHaveCount(0);
  await expect(pins(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Liberar R-3" }).click();
  await expect(page.getByRole("region", { name: "Retiradas para liberar" })).toHaveCount(0);
  expect(calls.map(call => call.fn)).toEqual(["create_route", "release_route_pickup"]);
  expect(calls[0].body.p_delivery_ids).toEqual(["d-203", "d-201"]);
  expect(calls[0].body.p_shift_id).toBe("s-4");
  expect(maps.count).toBe(1);
});

test("clicar numa rota deixa só ela em destaque, com as outras transparentes; Esc volta", async ({ page }) => {
  await openMapStore(page, { layout: "map" });
  await couriers(page).filter({ hasText: "Diego" }).click();
  const drawer = page.getByRole("region", { name: "Rotas", exact: true });
  await expect(drawer.getByRole("article", { name: "Rota R-2", exact: true })).toHaveClass(/is-highlighted/);
  await expect(couriers(page).filter({ hasText: "Rafael" })).toHaveClass(/is-faded/);
  await expect(couriers(page).filter({ hasText: "Diego" })).not.toHaveClass(/is-faded/);
  await drawer.getByRole("button", { name: "Ver só a rota R-1 no mapa" }).click();
  await expect(couriers(page).filter({ hasText: "Diego" })).toHaveClass(/is-faded/);
  await page.keyboard.press("Escape");
  await expect(map(page).locator(".is-faded")).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(filter(page, "Aguardando despacho")).toHaveAttribute("aria-pressed", "true");
});

test("os filtros ficam numa linha só, no topo (no celular, logo abaixo dos botões), e nada passa da tela", async ({ page }) => {
  await openMapStore(page, { layout: "map" });
  await expect(pins(page)).toHaveCount(5);
  const widths = test.info().project.name === "mobile-chromium" ? [360, 412] : [1920, 1366, 1280, 1100, 1024, 800];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 });
    const boxes = await page.locator(".ops-map-filters button, .ops-header > .brand, .ops-new-order, .ops-alert-toolbar button, .ops-menu-button")
      .evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.left, y: r.top, right: r.right, bottom: r.bottom,
        filter: !!node.closest(".ops-map-filters"), cut: node.scrollWidth > node.clientWidth + 1 }; }));
    expect(new Set(boxes.filter(box => box.filter).map(box => Math.round(box.y))).size, `${width}: uma linha`).toBe(1);
    const filtersTop = boxes.find(box => box.filter)!.y;
    if (width <= 760) expect(filtersTop, `${width}: abaixo dos botões`).toBeGreaterThanOrEqual(Math.max(...boxes.filter(box => !box.filter).map(box => box.bottom)));
    else expect(filtersTop, `${width}: na linha dos botões`).toBe(Math.min(...boxes.map(box => box.y)));
    for (const [index, a] of boxes.entries()) {
      expect(a.x >= 0 && a.right <= width && !a.cut, `${width}: dentro da tela, sem corte (${index})`).toBe(true);
      for (const b of boxes.slice(index + 1))
        expect(a.right <= b.x + 0.5 || b.right <= a.x + 0.5 || a.bottom <= b.y + 0.5 || b.bottom <= a.y + 0.5, `${width}: sem sobrepor`).toBe(true);
    }
  }
});

test("nas colunas, Acompanhar rotas tem o mesmo destaque: uma rota acesa, as outras transparentes", async ({ page }) => {
  await openMapStore(page);
  await page.getByRole("button", { name: "Acompanhar rotas" }).click();
  const tracker = page.getByRole("dialog", { name: "Acompanhar rotas" });
  const riders = tracker.locator(".ops-courier-pin");
  await expect(riders).toHaveCount(2);
  await tracker.getByRole("button", { name: "Ver só a rota R-1 no mapa" }).click();
  await expect(riders.filter({ hasText: "R-2" })).toHaveClass(/is-faded/);
  await expect(tracker.getByRole("article", { name: "Rota R-1", exact: true })).toHaveClass(/is-highlighted/);
  await tracker.getByRole("button", { name: "Mostrar tudo no mapa" }).click();
  await expect(tracker.locator(".is-faded")).toHaveCount(0);
});

test("montagem mostra tempo e km pelas ruas, pedidos uma vez só, quando a loja para de clicar", async ({ page }) => {
  const { trips } = await openMapStore(page, { layout: "map" });
  // The two routes on the street, once each: store, stops in order, store.
  await expect.poll(() => trips.length).toBe(2);
  expect(trips.map(trip => trip.length)).toEqual([5, 4]);
  await pick(page, "203");
  await pick(page, "201");
  const bar = page.getByRole("region", { name: "Rota em montagem" });
  // Three ways of 2 min and 600 m, and 3 min at each of the two doors.
  await expect(bar).toContainText("~12 min · 1,8 km, ida e volta");
  const asked = trips.length;
  expect(trips.at(-1)).toHaveLength(4);
  // A mouse is quicker than the wait: only the final choice was asked for.
  if (test.info().project.name !== "mobile-chromium") expect(asked).toBe(3);
  await bar.getByRole("button", { name: "Atribuir rota" }).click();
  await tab(page, "Rotas").click();
  const drawer = page.getByRole("region", { name: "Rotas", exact: true });
  await expect(drawer.getByRole("article", { name: "Rota R-3", exact: true })).toContainText("2 entregas · ~12 min · 1,8 km, ida e volta");
  // The new route is the trip already asked, and the board refreshing asks nothing.
  await page.waitForTimeout(6_000);
  expect(trips.length).toBe(asked);
});

test("sem o caminho das ruas o mapa segue com a linha reta e nenhum tempo inventado", async ({ page }) => {
  const { trips } = await openMapStore(page, { layout: "map", way: () => null });
  await pick(page, "203");
  const bar = page.getByRole("region", { name: "Rota em montagem" });
  await expect.poll(() => trips.some(trip => trip.length === 3)).toBe(true);
  await expect(bar).toContainText("1 pedido na rota");
  await expect(bar).not.toContainText(/ km/);
  await tab(page, "Rotas").click();
  await expect(page.getByRole("article", { name: "Rota R-1", exact: true })).toContainText("1 de 3 entregues");
  await expect(page.getByRole("article", { name: "Rota R-1", exact: true })).not.toContainText("última entrega em");
});

test("nas colunas, a Montagem mostra tempo e km e a fila diz quem volta antes; cada rota é pedida uma vez", async ({ page }) => {
  const { trips } = await openMapStore(page);
  const phone = test.info().project.name === "mobile-chromium";
  await expect.poll(() => trips.map(trip => trip.length)).toEqual([5, 4]);
  if (phone) await page.getByRole("tab", { name: "Montagem" }).click();
  await page.locator(".ops-waiting-map").getByRole("button", { name: /^Pedido 203,/ }).click();
  await expect(page.locator(".ops-builder-summary")).toContainText("1 entrega · ~7 min · 1,2 km, ida e volta");
  await expect(page.getByText("Ninguém livre agora.")).toHaveCount(0);
  if (phone) await page.getByRole("tab", { name: /^Motoboys/ }).click();
  const line = page.locator(".ops-courier");
  await expect(line.nth(2)).toContainText(/volta em ~\d+ min/);
  await expect(line.filter({ hasText: "Rafael Souza" })).toContainText("Em rota · faltam 2 de 3 entregas");
  await page.getByRole("button", { name: "Acompanhar rotas" }).click();
  await expect(page.getByRole("dialog", { name: "Acompanhar rotas" }).getByText("A linha é o caminho sugerido pelas ruas")).toBeVisible();
  expect(trips.map(trip => trip.length)).toEqual([5, 4, 3]);
});

test("ninguém livre: a Montagem diz quem volta primeiro; sem GPS não há previsão", async ({ page }) => {
  const board = mapBoard();
  board.couriers = board.couriers.filter(courier => courier.status !== "AVAILABLE");
  board.routePositions = board.routePositions.filter(position => position.routeId === "r-2");
  await openMapStore(page, { board, layout: "map" });
  await tab(page, "Montagem").click();
  await expect(page.locator(".ops-next-back")).toHaveText(/^Ninguém livre agora\. Diego volta em ~\d+ min\.$/);
  await tab(page, "Motoboys").click();
  const line = page.locator(".ops-courier");
  await expect(line.nth(0)).toContainText("Diego Ramos");
  await expect(line.filter({ hasText: "Rafael Souza" })).toContainText("sem previsão");
});

test("por bairro: um clique põe o bairro na rota do mais perto ao mais longe; a escolha fica neste computador", async ({ page }) => {
  const board = mapBoard();
  const at = (reference: string) => board.orders.find(order => order.reference === reference)!;
  // Centro: 201 (546 m), 205 (1.4 km) and 206, without a point on the map.
  at("205").neighborhood = "centro"; at("206").neighborhood = "Centro ";
  await openMapStore(page, { board, layout: "map" });
  await tab(page, "Pedidos").click();
  await expect(page.locator(".ops-order-ref")).toHaveText(["#203", "#204", "#205", "#202", "#201", "#206"]);
  await page.getByRole("button", { name: "Por bairro" }).click();
  await expect(page.locator(".ops-order-group strong")).toHaveText(["centro", "Sozinhos no bairro"]);
  await groupBox(page, "centro").check();
  const pick = (reference: string) => page.getByRole("checkbox", { name: `Selecionar pedido ${reference}`, exact: true });
  for (const [reference, place] of [["201", "1"], ["205", "2"], ["206", "3"]]) await expect(pick(reference)).toHaveAttribute("data-mark", place);
  await pick("205").uncheck();
  await expect(groupBox(page, "centro")).toBeChecked({ indeterminate: true });
  await page.reload();
  await tab(page, "Pedidos").click();
  await expect(page.getByRole("button", { name: "Por bairro" })).toHaveAttribute("aria-pressed", "true");
});

test("linhas de duas linhas: nada passa da lista nem se sobrepõe, no computador, na aba do mapa e no celular", async ({ page }) => {
  const board = mapBoard();
  Object.assign(board.orders.find(order => order.reference === "203")!, { customer: "Maria Aparecida de Albuquerque e Vasconcelos",
    neighborhood: "Loteamento Residencial Terras de São Sebastião", notes: "Sem cebola. Conferir a embalagem antes de sair.", reference: "WHATSAPP-203-ALMOCO" });
  Object.assign(board, { orderPayments: [{ deliveryId: "d-203", method: "CASH", amountDueCents: 123490, changeForCents: 200000 }],
    trackingTokens: [{ deliveryId: "d-203", token: "11111111-1111-4111-8111-111111111111" }] });
  await openMapStore(page, { board });
  const widths = test.info().project.name === "mobile-chromium" ? [320, 360, 412] : [1100, 1280, 1920];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 });
    const row = page.locator(".ops-order").filter({ hasText: "#WHATSAPP-203" });
    await expect(row).toBeVisible();
    const boxes = await row.locator(".ops-order-ref, .ops-customer, .ops-order-payment, .ops-destination, .ops-order-note, .ops-due, .ops-order-whatsapp, .ops-order-menu > summary")
      .evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { name: node.className, x: r.left, y: r.top, right: r.right, bottom: r.bottom }; }));
    expect(boxes).toHaveLength(8);
    const list = (await page.locator(".ops-order-list").boundingBox())!;
    for (const [index, a] of boxes.entries()) {
      expect(a.right - a.x > 20 && a.x >= list.x && a.right <= list.x + list.width + 0.5, `${width}: ${a.name} dentro`).toBe(true);
      for (const b of boxes.slice(index + 1))
        expect(a.right <= b.x + 0.5 || b.right <= a.x + 0.5 || a.bottom <= b.y + 1 || b.bottom <= a.y + 1, `${width}: ${a.name} x ${b.name}`).toBe(true);
    }
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(50);
  }
});

for (const layout of ["map", undefined] as const)
  test(`computador 3 min atrás do servidor: o aviso de ocorrência fecha no × e a loja decide (${layout ? "mapa inteiro" : "colunas"})`, async ({ page }) => {
    const ahead = 3 * 60_000;
    const { board, calls } = await openMapStore(page, { layout, ahead });
    if (layout) await tab(page, "Pedidos").click();
    await expect(page.getByText("Mariana Costa").first()).toBeVisible();
    // The courier reports it now, by the server's clock.
    board.orders.find(order => order.deliveryId === "d-102")!.deliveryStatus = "ATTEMPT_FAILED";
    board.issues = [{ id: "i-1", deliveryId: "d-102", routeId: "r-1", attempt: 1, reason: "CUSTOMER_NOT_FOUND", notes: null,
      reportedAt: new Date(Date.now() + ahead - 5_000).toISOString(), decisionDeadline: new Date(Date.now() + ahead + 595_000).toISOString(),
      decision: null, decidedAt: null, decidedBy: null }];
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const banner = page.getByRole("complementary", { name: "Nova ocorrência de entrega" });
    await expect(banner).toContainText("#102 · R-1 · Rafael Souza: Cliente não localizado.");
    if (layout && test.info().project.name !== "mobile-chromium") {
      const box = async (target: ReturnType<Page["locator"]>) => (await target.boundingBox())!;
      // Windows of a big screen, of a small notebook and of a tablet: nothing the store uses is under it.
      for (const size of [{ width: 1440, height: 900 }, { width: 1360, height: 610 }, { width: 820, height: 700 }]) {
        await page.setViewportSize(size);
        const notice = await box(banner), drawer = await box(page.getByRole("region", { name: "Pedidos", exact: true }));
        expect(size.width - notice.x - notice.width).toBeCloseTo(14, 0);
        expect(notice.x).toBeGreaterThanOrEqual(drawer.x + drawer.width);
        expect(notice.y).toBeGreaterThanOrEqual((await box(page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }))).y + 54);
        expect(notice.y + notice.height).toBeLessThan((await box(page.locator(".ops-map-zoom"))).y);
      }
    }
    await banner.getByRole("button", { name: "Fechar aviso sem resolver ocorrências" }).click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByText("A ocorrência ou a rota mudou.", { exact: false })).toHaveCount(0);
    // Closing the notice decides nothing: the occurrence waits in the Central, and can be decided right away.
    await page.getByRole("button", { name: "1 ocorrência para decidir" }).click();
    await page.getByRole("dialog", { name: "Central de ocorrências" }).getByRole("button", { name: "Tentar novamente" }).click();
    await expect.poll(() => calls.at(-1)?.body.p_decision).toBe("RETRY");
  });

test("motoboy longe do caminho previsto: o painel pede o caminho de onde ele está, uma vez", async ({ page }) => {
  const board = mapBoard();
  // The delivery is beside the store, and the courier starts from the other side of town.
  board.routes = [{ ...board.routes[1], deliveryIds: ["d-105"] }];
  Object.assign(board.orders.find(order => order.deliveryId === "d-105")!, { latitude: STORE.latitude + 0.0003, longitude: STORE.longitude + 0.0002, deliveryStatus: "NEXT" });
  const start = { latitude: STORE.latitude - 0.02, longitude: STORE.longitude - 0.04 };
  board.routePositions = [{ ...board.routePositions[1], ...start }];
  const { trips } = await openMapStore(page, { layout: "map", board });
  await tab(page, "Rotas").click();
  await expect(page.locator("#ops-route-r-2")).toContainText("última entrega em ~2 min (600 m)");
  expect(trips.map(trip => trip.length)).toEqual([3, 3]);
  expect(trips[1][0]).toEqual(start);
  // Along the new way: a little less to ride, and nothing new is asked.
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  board.routePositions = [{ ...board.routePositions[0], longitude: start.longitude + 0.02 }];
  await refresh();
  await expect(page.locator("#ops-route-r-2")).toContainText(/última entrega em ~1 min \([34]\d0\sm\)/);
  // Off it again so soon: the line waits, straight, before another paid question.
  board.routePositions = [{ ...board.routePositions[0], latitude: start.latitude - 0.03 }];
  await refresh();
  await expect(page.locator("#ops-route-r-2")).not.toContainText("última entrega");
  await page.waitForTimeout(1_000);
  expect(trips).toHaveLength(2);
});

test("entrega ao lado da loja fica por cima da placa da loja, com e sem a rota em destaque", async ({ page }) => {
  const board = mapBoard();
  // Some 20 m away: on the store's own sign, also with the route alone and the map at rest (farther, it only
  // passes over the sign while the map moves, which a slow machine misses). Its courier is there too.
  Object.assign(board.orders.find(order => order.deliveryId === "d-103")!, { latitude: STORE.latitude + 0.00015, longitude: STORE.longitude + 0.0001 });
  Object.assign(board.routePositions[0], STORE);
  await openMapStore(page, { layout: "map", board });
  const stop = page.getByRole("button", { name: "Rota R-1, pedido 103, 3ª entrega" });
  const onTop = (over: string) => stop.evaluate((node, selector) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const pile = document.elementsFromPoint(x + width / 2, y + height / 2);
    const other = pile.findIndex(item => item.closest(selector));
    return other > 0 && pile.indexOf(node) < other;
  }, over);
  await tab(page, "Rotas").click();
  await expect.poll(() => onTop(".ops-map-marker-store")).toBe(true);
  await page.getByRole("button", { name: "Ver só a rota R-1 no mapa" }).click();
  await expect.poll(() => onTop(".ops-map-marker-store")).toBe(true);
  await expect.poll(() => onTop(".ops-courier-pin")).toBe(true);
  // The same map in the columns' "Acompanhar rotas".
  await page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }).click();
  await page.getByRole("radio", { name: "Colunas" }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Acompanhar rotas" }).first().click();
  await expect.poll(() => onTop(".ops-map-marker-store")).toBe(true);
});

test("áreas verdes do mapa ficam suaves, para as ruas e os nomes aparecerem", async ({ page }) => {
  // A park over the whole city, with the name and the strong green of Mapbox's own layer.
  const park = { type: "Feature", properties: { class: "park" }, geometry: { type: "Polygon",
    coordinates: [[[-48, -24], [-45, -24], [-45, -22], [-48, -22], [-48, -24]]] } };
  await openMapStore(page, { layout: "map", style: { version: 8, name: "e2e", sources: { land: { type: "geojson", data: park } }, layers: [
    { id: "land", type: "background", paint: { "background-color": "#ffffff" } },
    { id: "landuse", type: "fill", source: "land", paint: { "fill-color": "#00ff00", "fill-opacity": 1 } }] } });
  await expect(pins(page)).toHaveCount(5);
  const ground = async () => {
    const { height } = page.viewportSize()!;
    // At the edge of the window, where nothing floats over the map.
    const shot = await page.screenshot({ clip: { x: 3, y: height / 2, width: 2, height: 2 } });
    return page.evaluate(async data => {
      const canvas = document.createElement("canvas").getContext("2d")!;
      canvas.drawImage(await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), 0, 0);
      return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    }, shot.toString("base64"));
  };
  // 30% of the green over white: 255 × 0.7 of red and blue left.
  await expect.poll(async () => { const [red, green, blue] = await ground(); return green > 250 && Math.abs(red - 179) < 6 && Math.abs(blue - 179) < 6; }).toBe(true);
});

test("tempo do motoboy livre em horas e dias, igual nas colunas e no mapa inteiro, sem sair da linha", async ({ page }) => {
  const board = mapBoard();
  const free = (shiftId: string, name: string, minutes: number) => {
    const since = new Date(Date.now() - minutes * 60_000).toISOString();
    return { shiftId, name, status: "AVAILABLE", linkActive: true, requestedAt: since, availableSince: since };
  };
  board.couriers = [free("s-6", "Marcos Vinícius de Albuquerque Pereira", 1560), free("s-7", "Carla Dias", 1439), free("s-8", "João Martins", 90), free("s-9", "Ana Souza", 5)];
  await openMapStore(page, { board });
  const pills = page.locator(".ops-courier .ops-courier-pill");
  const check = async (layout: string) => {
    await expect(pills).toHaveText([/^Disponível · 1 d 2 h$/, /^Disponível · 23 h 59 min$|^Disponível · 1 d$/, /^Disponível · 1 h 3[01] min$/, /^Disponível · [56] min$/]);
    const rows = await page.locator(".ops-courier").evaluateAll(items => items.map(item => {
      const pill = item.querySelector(".ops-courier-pill")!.getBoundingClientRect();
      return { spare: item.getBoundingClientRect().right - pill.right, name: item.querySelector(".ops-courier-name")!.getBoundingClientRect().width };
    }));
    for (const row of rows) {
      expect(row.spare).toBeGreaterThanOrEqual(0);
      expect(row.name).toBeGreaterThan(60);
    }
    await page.screenshot({ path: test.info().outputPath(`tempo-livre-${layout}.png`) });
  };
  const mobileTab = page.getByRole("tab", { name: /^Motoboys/ });
  await expect(page.locator(".ops-workspace")).toBeVisible();
  if (await mobileTab.isVisible()) await mobileTab.click();
  await check("colunas");
  await page.getByRole("button", { name: "Cozinha da Vila, abrir menu" }).click();
  await page.getByRole("radio", { name: "Mapa inteiro" }).check();
  await page.keyboard.press("Escape");
  await tab(page, "Motoboys").click();
  await check("mapa-inteiro");
});
