import { test, expect, type Page } from "@playwright/test";
import { encodePolyline } from "../../features/route-planning/polyline";

const token = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const started = "2026-11-13T22:40:00Z";
const states = {
  onRoute: { status: "ON_ROUTE", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: 2,
    courier: null, destination: null, startedAt: started, deliveredAt: null },
  next: { status: "NEXT", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: 0,
    courier: { latitude: -23.551, longitude: -46.633, recordedAt: "2026-11-13T22:52:00Z" },
    destination: { latitude: -23.556, longitude: -46.64 }, startedAt: started, deliveredAt: null },
  closer: { status: "NEXT", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: 0,
    courier: { latitude: -23.553, longitude: -46.636, recordedAt: "2026-11-13T22:52:15Z" },
    destination: { latitude: -23.556, longitude: -46.64 }, startedAt: started, deliveredAt: null },
  delivered: { status: "DELIVERED", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: null,
    courier: null, destination: null, startedAt: started, deliveredAt: "2026-11-13T22:58:00Z" },
  // Before the turn: the courier's ~1 km cell and a rounded-up distance, never the point.
  area: { status: "ON_ROUTE", restaurantName: "Cozinha da Vila", issueReason: null, stopsBefore: 1, courier: null,
    courierArea: { latitude: -23.545, longitude: -46.625, radiusMeters: 800, recordedAt: "2026-11-13T22:50:00Z" },
    distanceMeters: 2000, destination: { latitude: -23.556, longitude: -46.64 }, startedAt: started, deliveredAt: null },
};
const notFound = { code: "P0002", message: "RPM_TRACKING_NOT_FOUND", details: null, hint: null };

type Reply = { status?: number; body: unknown } | "abort";

async function mockTracking(page: Page, first: Reply, mapStyle: "ok" | "denied" = "ok") {
  let reply = first;
  const calls: unknown[] = [];
  const mapRequests: { url: string; referer?: string }[] = [];
  await page.route("**/rest/v1/rpc/get_tracking", async route => {
    calls.push(route.request().postDataJSON());
    if (reply === "abort") return route.abort("internetdisconnected");
    await route.fulfill({ status: reply.status ?? 200, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  // Minimal offline style: no real Mapbox request, no tiles, no public token.
  await page.route(/^https:\/\/(api|events)\.mapbox\.com\//, route => {
    const url = route.request().url();
    mapRequests.push({ url, referer: route.request().headers().referer });
    if (!new URL(url).pathname.startsWith("/styles/v1/mapbox/streets-v12")) return route.fulfill({ status: 204, body: "" });
    return mapStyle === "denied"
      ? route.fulfill({ status: 401, json: { message: "Not Authorized - Invalid Token" } })
      : route.fulfill({ json: { version: 8, name: "e2e", sources: {},
        layers: [{ id: "fundo", type: "background", paint: { "background-color": "#ecf1e7" } }] } });
  });
  const styleLoads = () => mapRequests.filter(request => request.url.includes("/styles/v1/")).length;
  return { calls, mapRequests, styleLoads, set: (next: Reply) => { reply = next; } };
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    // Expected failed RPC responses are logged by the browser as resource errors.
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push(message.text());
  });
  return errors;
}

test("cliente acompanha a caminho → próximo com mapa → entregue, e a página para de consultar", async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.install();
  const mock = await mockTracking(page, { body: states.onRoute });
  await page.goto(`/acompanhar/${token.toUpperCase()}`);

  await expect(page.getByRole("heading", { name: "Seu pedido está a caminho" })).toBeVisible();
  await expect(page.getByText("Pedido de Cozinha da Vila")).toBeVisible();
  await expect(page.getByText("2 entregas antes da sua", { exact: true })).toBeVisible();
  const steps = page.getByRole("list", { name: "Etapas da entrega" });
  await expect(steps.getByRole("listitem")).toHaveCount(4);
  await expect(steps.locator("[aria-current=step]")).toContainText("A caminho");
  await expect(page.getByRole("img")).toHaveCount(0);
  expect(mock.calls).toEqual([{ p_token: token }]);

  mock.set({ body: states.next });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "Você é o próximo!" })).toBeVisible();
  const map = page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" });
  await expect(map).toBeVisible();
  const courier = map.locator(".tracking-marker-courier");
  await expect(courier).toBeVisible();
  await expect(map.locator(".tracking-marker-destination")).toBeVisible();
  await expect(page.getByText(/Posição do entregador às \d{2}:\d{2}/)).toBeVisible();
  await expect(steps.locator("[aria-current=step]")).toContainText("Você é o próximo");
  await expect(page.getByText("2 entregas antes da sua")).toHaveCount(0);
  await expect.poll(mock.styleLoads).toBe(1);

  // A new reading glides the same marker on the same map: no new map load.
  const position = () => courier.evaluate(element => getComputedStyle(element).transform);
  const before = await position();
  mock.set({ body: states.closer });
  // The glide starts when the answer arrives, which takes real time: wait for it before moving the clock on.
  const answered = page.waitForResponse("**/rest/v1/rpc/get_tracking");
  await page.clock.runFor(15_000);
  await answered;
  await expect(courier).toBeVisible();
  await page.clock.runFor(7_000);
  const midway = await position();
  expect(midway).not.toBe(before);
  await page.clock.runFor(9_000);
  await expect.poll(position).not.toBe(midway);
  expect(mock.styleLoads()).toBe(1);
  // Mapbox URL restrictions need a Referer; it must be the site's origin only, never the path with the token.
  const origin = `${new URL(page.url()).origin}/`;
  expect(mock.mapRequests.length).toBeGreaterThan(0);
  for (const request of mock.mapRequests) expect(request.referer).toBe(origin);

  mock.set({ body: states.delivered });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "Pedido entregue" })).toBeVisible();
  await expect(page.getByText("Acompanhamento encerrado.")).toBeVisible();
  await expect(steps.locator("[aria-current=step]")).toHaveCount(0);
  const finished = mock.calls.length;
  await page.clock.runFor(120_000);
  expect(mock.calls.length).toBe(finished);
  expect(errors).toEqual([]);
});

test.describe("etapas e previsão", () => {
  test.use({ timezoneId: "America/Sao_Paulo" });

  test("etapas em ícones desde o preparo e previsão da loja em destaque; passada, sem inventar outra", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-11-13T22:30:00Z") });
    const mock = await mockTracking(page, { body: { ...states.onRoute, status: "PREPARING", stopsBefore: null,
      startedAt: null, promisedAt: "2026-11-13T22:51:00Z",
      storeLocation: { latitude: -23.549, longitude: -46.631 }, destination: { latitude: -23.556, longitude: -46.64 } } });
    await page.goto(`/acompanhar/${token}`);
    await expect(page.getByRole("heading", { name: "Pedido em preparo" })).toBeVisible();
    // The map from the kitchen on: the store and the customer's own pin.
    const map = page.getByRole("region", { name: "Mapa com a loja e o seu endereço" });
    await expect(map).toBeVisible();
    await expect(map.locator(".tracking-marker-store")).toBeVisible();
    await expect(map.locator(".tracking-marker-destination")).toBeVisible();
    await expect(page.getByText("A loja e o seu endereço. O entregador aparece aqui quando sair.")).toBeVisible();
    const steps = page.getByRole("list", { name: "Etapas da entrega" });
    await expect(steps.locator("[aria-current=step]")).toContainText("Em preparo (agora)");
    await expect(page.locator(".tracking-time-main")).toHaveText("Previsão de entrega até 19:51");
    await expect(page.getByText(/Saiu da loja às/)).toHaveCount(0);
    // Icons are pictures for the eye only: the list says it in words.
    await expect(page.getByRole("img")).toHaveCount(0);

    mock.set({ body: { ...states.next, promisedAt: "2026-11-13T22:51:00Z", storeLocation: { latitude: -23.549, longitude: -46.631 } } });
    await page.clock.runFor(30_000);
    await expect(steps.locator("[aria-current=step]")).toContainText("Você é o próximo (agora)");
    // Same map; on the street the rider takes the store's place.
    await expect(page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" })).toBeVisible();
    await expect(page.locator(".tracking-marker-store")).toHaveCount(0);
    expect(mock.styleLoads()).toBe(1);
    await expect(steps.locator("[data-state=done]")).toHaveCount(2);
    await expect(page.getByText("Saiu da loja às 19:40")).toBeVisible();
    await page.clock.runFor(22 * 60_000);
    await expect(page.locator(".tracking-time-main")).toHaveText("Passou da previsão de 19:51");

    mock.set({ body: { ...states.delivered, promisedAt: "2026-11-13T22:51:00Z" } });
    await page.clock.runFor(15_000);
    await expect(page.locator(".tracking-time-main")).toHaveText("Entregue às 19:58");
    await expect(steps.locator("[data-state=done]")).toHaveCount(4);
  });

  test("etapas e previsão cabem em 320/375/390 sem rolagem lateral", async ({ page }) => {
    for (const body of [{ ...states.onRoute, promisedAt: "2026-11-13T22:51:00Z" }, { ...states.delivered }]) {
      await mockTracking(page, { body });
      for (const width of [320, 375, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`/acompanhar/${token}`);
        await expect(page.getByRole("list", { name: "Etapas da entrega" })).toBeVisible();
        expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
        const box = await page.locator(".tracking-steps").boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(width - 20);
      }
    }
  });
});

test("antes da vez o mapa mostra só a região do entregador; na vez, o ponto exato", async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.install();
  const mock = await mockTracking(page, { body: states.area });
  await page.goto(`/acompanhar/${token}`);
  const map = page.getByRole("region", { name: "Mapa com a região aproximada do entregador" });
  await expect(map).toBeVisible();
  await expect(map.locator(".tracking-marker-area")).toBeVisible();
  await expect(map.locator(".courier-marker-point")).toHaveCount(0);
  await expect(map.locator(".tracking-marker-destination")).toBeVisible();
  await expect(page.getByText(/Região aproximada do entregador às \d{2}:\d{2} · a menos de 2 km de você\. A posição exata aparece quando for a sua vez\./)).toBeVisible();

  mock.set({ body: { ...states.next, distanceMeters: 650 } });
  await page.clock.runFor(15_000);
  const exact = page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" });
  await expect(exact.locator(".tracking-marker-courier .courier-marker-point")).toBeVisible();
  await expect(exact.locator(".tracking-marker-area")).toHaveCount(0);
  await expect(page.getByText(/Posição do entregador às \d{2}:\d{2} · a 650 m de você/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Você é o próximo!" })).toBeVisible();

  // Within 500 m: time to go to the door.
  mock.set({ body: { ...states.next, distanceMeters: 400 } });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "Seu pedido está chegando!" })).toBeVisible();
  await expect(page.getByText("Vá recebê-lo na porta: o entregador está quase aí.")).toBeVisible();
  await expect(page.getByText("Estou chegando! Vá me receber na porta.")).toBeVisible();

  // At the door (GPS within 100 m or "Cheguei" in the app): "chegou", still the same step and map.
  mock.set({ body: { ...states.next, distanceMeters: 50, arrivedAt: "2026-11-13T22:55:00Z" } });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "O entregador chegou!" })).toBeVisible();
  await expect(page.getByText("Ele está no seu endereço. Vá recebê-lo na porta.")).toBeVisible();
  await expect(page.getByText("Cheguei! Estou aqui na frente. Pode vir me encontrar.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Etapas da entrega" }).locator("[aria-current=step]"))
    .toContainText("Você é o próximo");
  await expect(exact.locator(".tracking-marker-courier")).toBeVisible();
  // Same map all along: the area turned into the point without a new map load.
  expect(mock.styleLoads()).toBe(1);
  // The rider is small: the street under it stays readable.
  const rider = (await exact.locator(".tracking-marker-courier .courier-marker-rider").boundingBox())!;
  expect(rider.width).toBeLessThanOrEqual(44);
  expect(errors).toEqual([]);
});

test("na vez do cliente, o caminho pelas ruas com os minutos e os km; fora do caminho, tudo volta como era", async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.install({ time: new Date("2026-11-13T22:52:05Z") });
  // Around the block: down the first street, then along the second one.
  const corners = [{ latitude: -23.556, longitude: -46.633 }, { latitude: -23.556, longitude: -46.6399 }];
  const courierWay = { start: [{ latitude: -23.551, longitude: -46.633 }, corners[0]],
    rest: encodePolyline(corners).slice(encodePolyline(corners.slice(0, 1)).length), seconds: 340, meters: 1260 };
  const next = { ...states.next, distanceMeters: 900, promisedAt: "2026-11-13T23:10:00Z" };
  const mock = await mockTracking(page, { body: { ...next, courierWay } });
  await page.goto(`/acompanhar/${token}`);
  const map = page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" });
  await expect(map.locator(".tracking-marker-courier")).toBeVisible();
  await expect(page.locator(".tracking-time-main")).toHaveText("Chega em cerca de 6 min");
  await expect(page.getByText(/^Previsão de entrega até \d{2}:\d{2}$/)).toBeVisible();
  await expect(page.getByText(/às \d{2}:\d{2} · a 1,3 km pelas ruas$/)).toBeVisible();

  // The markers have blue of their own: without them, only the line is blue on the plain test map.
  await page.addStyleTag({ content: ".mapboxgl-marker { visibility: hidden !important; }" });
  const blueDots = async () => {
    const data = (await map.locator("canvas").screenshot()).toString("base64");
    return page.evaluate(async source => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob());
      const canvas = document.createElement("canvas").getContext("2d")!;
      Object.assign(canvas.canvas, { width: image.width, height: image.height });
      canvas.drawImage(image, 0, 0);
      const { data: dots } = canvas.getImageData(0, 0, image.width, image.height);
      let blue = 0;
      for (let i = 0; i < dots.length; i += 4) if (Math.abs(dots[i] - 35) < 12 && Math.abs(dots[i + 1] - 79) < 12 && Math.abs(dots[i + 2] - 140) < 12) blue++;
      return blue;
    }, data);
  };
  await page.clock.runFor(1_000);
  await expect.poll(blueDots).toBeGreaterThan(300);

  // The minutes would stand still without a connection: they go, and come back with it.
  mock.set("abort");
  await page.clock.runFor(15_000);
  await expect(page.getByText("Sem conexão. Tentando atualizar…")).toBeVisible();
  await expect(page.locator(".tracking-time-main")).toHaveText(/^Previsão de entrega até/);
  mock.set({ body: { ...next, courierWay } });
  await page.clock.runFor(15_000);
  await expect(page.locator(".tracking-time-main")).toHaveText("Chega em cerca de 6 min");

  // At the door there is nothing left to ride, whatever the GPS says.
  mock.set({ body: { ...next, courierWay, arrivedAt: "2026-11-13T22:52:30Z" } });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "O entregador chegou!" })).toBeVisible();
  await expect(page.getByText(/Posição do entregador às \d{2}:\d{2}$/)).toBeVisible();
  await page.clock.runFor(1_000);
  await expect.poll(blueDots).toBe(0);

  mock.set({ body: { ...next, courierWay: null } });
  await page.clock.runFor(15_000);
  await expect(page.locator(".tracking-time-main")).toHaveText(/^Previsão de entrega até/);
  await expect(page.getByText(/às \d{2}:\d{2} · a 900 m de você$/)).toBeVisible();
  await page.clock.runFor(1_000);
  await expect.poll(blueDots).toBe(0);
  expect(mock.styleLoads()).toBe(1);
  expect(mock.mapRequests.some(request => request.url.includes("/directions"))).toBe(false);
  expect(errors).toEqual([]);
});

// The browser's push service is stubbed: headless Chromium has none to talk to.
async function stubPush(page: Page) {
  await page.addInitScript(() => {
    // Kept across reloads, like the browser keeps the permission and the subscription.
    const kept = (key: string) => sessionStorage.getItem(`e2e-${key}`) === "1";
    const keep = (key: string) => sessionStorage.setItem(`e2e-${key}`, "1");
    const endpoint = "https://fcm.googleapis.com/fcm/send/e2e-browser";
    const subscription = { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }) };
    Object.defineProperty(Notification, "permission", { get: () => (kept("granted") ? "granted" : "default") });
    Notification.requestPermission = async () => { keep("granted"); return "granted"; };
    const registration = { pushManager: {
      getSubscription: async () => (kept("subscribed") ? subscription : null),
      subscribe: async () => { keep("subscribed"); return subscription; },
    } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration,
    } });
  });
}

test("mascote oferece os avisos, liga e desliga para este pedido", async ({ page }) => {
  const errors = watchErrors(page);
  await stubPush(page);
  await mockTracking(page, { body: states.onRoute });
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  await page.route(/\/rest\/v1\/rpc\/(subscribe|unsubscribe)_tracking_push$/, async route => {
    const fn = new URL(route.request().url()).pathname.split("/").pop()!;
    calls.push({ fn, body: route.request().postDataJSON() });
    await route.fulfill({ json: { subscribed: fn.startsWith("subscribe") } });
  });
  await page.goto(`/acompanhar/${token}`);
  const mascot = page.getByRole("region", { name: "Recado do entregador" });
  await expect(mascot.getByText("Já estou na rua! Faço 2 entregas antes da sua e depois vou até você.")).toBeVisible();
  await mascot.getByRole("button", { name: "Avisar sobre minha entrega" }).click();
  await expect(mascot.getByText("Avisos ligados neste aparelho.")).toBeVisible();
  expect(calls).toEqual([{ fn: "subscribe_tracking_push", body: { p_token: token,
    p_endpoint: "https://fcm.googleapis.com/fcm/send/e2e-browser", p_p256dh: "B".repeat(87), p_auth: "a".repeat(22) } }]);

  // Coming back to the page later: still on, without asking again.
  await page.reload();
  await expect(mascot.getByText("Avisos ligados neste aparelho.")).toBeVisible();
  await mascot.getByRole("button", { name: "Desligar" }).click();
  await expect(mascot.getByRole("button", { name: "Avisar sobre minha entrega" })).toBeVisible();
  expect(calls.at(-1)).toEqual({ fn: "unsubscribe_tracking_push",
    body: { p_token: token, p_endpoint: "https://fcm.googleapis.com/fcm/send/e2e-browser" } });
  expect(errors).toEqual([]);
});

test("pedido entregue: o mascote se despede e não oferece avisos", async ({ page }) => {
  await stubPush(page);
  await mockTracking(page, { body: states.delivered });
  await page.goto(`/acompanhar/${token}`);
  const mascot = page.getByRole("region", { name: "Recado do entregador" });
  await expect(mascot.getByText("Entregue! Bom apetite.")).toBeVisible();
  await expect(mascot.getByRole("button")).toHaveCount(0);
});

test("loja que pede código na entrega: a página mostra os números até o pedido chegar", async ({ page }) => {
  const mock = await mockTracking(page, { body: { ...states.onRoute, deliveryCode: true, deliveryCodeDigits: "0482" } });
  await page.goto(`/acompanhar/${token}`);
  const code = page.locator(".tracking-code");
  await expect(code).toContainText("Código de entrega");
  await expect(code).toContainText("Diga ao entregador só quando ele chegar.");
  await expect(code.getByText("0482", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("tracking-delivery-code.png") });
  mock.set({ body: { ...states.delivered, deliveryCode: true, deliveryCodeDigits: "0482" } });
  await page.reload();
  await expect(page.getByText("Entregue", { exact: false }).first()).toBeVisible();
  await expect(code).toHaveCount(0);
  // A database without the digits yet: the page still says where the code comes from.
  mock.set({ body: { ...states.onRoute, deliveryCode: true } });
  await page.reload();
  await expect(code).toContainText("os 4 últimos números do seu telefone");
});

test("service worker e atalho da Tela de Início do pedido", async ({ page }) => {
  const worker = await page.request.get("/tracking-sw.js");
  expect(worker.ok()).toBe(true);
  expect(worker.headers()["content-type"]).toContain("javascript");
  expect(worker.headers()["cache-control"]).toContain("no-cache");
  const manifest = await page.request.get(`/acompanhar/${token.toUpperCase()}/manifest.webmanifest`);
  expect(manifest.headers()["content-type"]).toContain("application/manifest+json");
  // One app for every order: installed once, the next order's link opens in it; the icon opens this order.
  expect(await manifest.json()).toMatchObject({ id: "/acompanhar", start_url: `/acompanhar/${token}`, scope: "/acompanhar", display: "standalone" });
  expect((await page.request.get("/acompanhar/nao-e-token/manifest.webmanifest")).status()).toBe(404);
  await mockTracking(page, { body: states.onRoute });
  await page.goto(`/acompanhar/${token}`);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", `/acompanhar/${token}/manifest.webmanifest`);
});

test("link desconhecido ou malformado mostra não encontrado", async ({ page }) => {
  const mock = await mockTracking(page, { status: 404, body: notFound });
  await page.goto(`/acompanhar/${token}`);
  await expect(page.getByRole("heading", { name: "Link não encontrado" })).toBeVisible();
  expect(mock.calls).toHaveLength(1);

  await page.goto("/acompanhar/nao-e-um-token");
  await expect(page.getByRole("heading", { name: "Link não encontrado" })).toBeVisible();
  expect(mock.calls).toHaveLength(1);
});

test("falha na primeira leitura permite tentar de novo; queda depois mantém o último status", async ({ page }) => {
  await page.clock.install();
  const mock = await mockTracking(page, "abort");
  await page.goto(`/acompanhar/${token}`);
  await expect(page.getByRole("heading", { name: "Não foi possível carregar" })).toBeVisible();

  mock.set({ body: states.onRoute });
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByRole("heading", { name: "Seu pedido está a caminho" })).toBeVisible();

  mock.set("abort");
  await page.clock.runFor(15_000);
  await expect(page.getByText("Sem conexão. Tentando atualizar…")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seu pedido está a caminho" })).toBeVisible();

  mock.set({ body: states.next });
  await page.clock.runFor(15_000);
  await expect(page.getByRole("heading", { name: "Você é o próximo!" })).toBeVisible();
  await expect(page.getByText("Sem conexão. Tentando atualizar…")).toHaveCount(0);
});

test("ocorrência e nome longo de loja cabem em 320/375/390 sem rolagem lateral", async ({ page }) => {
  await mockTracking(page, { body: { ...states.onRoute, status: "ATTEMPT_FAILED", issueReason: "CUSTOMER_NOT_RESPONDING",
    stopsBefore: null, restaurantName: "Restaurante e Pizzaria Sabor da Vila Mariana Delivery Expresso 24 Horas" } });
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/acompanhar/${token}`);
    await expect(page.getByRole("heading", { name: "Não conseguimos entregar" })).toBeVisible();
    await expect(page.getByText(/ninguém atendeu\. Restaurante e Pizzaria .+ vai decidir o próximo passo\./)).toBeVisible();
    await expect(page.getByRole("list", { name: "Etapas da entrega" })).toHaveCount(0);
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
  }
});

test("mapa cabe em 320/375/390 sem alargar a página", async ({ page }) => {
  await mockTracking(page, { body: states.next });
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/acompanhar/${token}`);
    const map = page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" });
    await expect(map.locator(".tracking-marker-courier")).toBeVisible();
    const box = (await map.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // innerWidth grows with overflowing content on phones, so compare with the set viewport.
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
  }
});

test("token do mapa recusado mostra aviso e mantém o acompanhamento", async ({ page }) => {
  await mockTracking(page, { body: states.next }, "denied");
  await page.goto(`/acompanhar/${token}`);
  await expect(page.getByRole("heading", { name: "Você é o próximo!" })).toBeVisible();
  await expect(page.getByText("Mapa indisponível no momento.")).toBeVisible();
  await expect(page.getByText(/Posição do entregador às \d{2}:\d{2}/)).toBeVisible();
});

test("mapa volta sozinho para o entregador depois que o cliente para de mexer", async ({ page }) => {
  await page.clock.install();
  await mockTracking(page, { body: states.next });
  await page.goto(`/acompanhar/${token}`);
  const map = page.getByRole("region", { name: "Mapa com o entregador e o seu endereço" });
  const courier = map.locator(".tracking-marker-courier");
  await expect(courier).toBeVisible();
  await page.clock.runFor(1_000);
  const framed = (await courier.boundingBox())!;
  // Mapbox's controls speak Portuguese, and the courier is framed clear of them.
  await expect(map.getByRole("button", { name: "Aproximar" })).toBeVisible();
  const zoom = (await map.locator(".mapboxgl-ctrl-group").boundingBox())!;
  expect(framed.x + framed.width < zoom.x || framed.y > zoom.y + zoom.height).toBe(true);
  const offset = async () => {
    const box = (await courier.boundingBox())!;
    return Math.abs(box.x - framed.x) + Math.abs(box.y - framed.y);
  };

  await map.getByRole("button", { name: "Afastar" }).click();
  await page.clock.runFor(1_000);
  expect(await offset()).toBeGreaterThan(10);
  const away = await courier.boundingBox();

  // Still where the customer left it while they might keep looking around.
  await page.clock.runFor(4_000);
  expect(await courier.boundingBox()).toEqual(away);

  await page.clock.runFor(3_000);
  await expect.poll(offset).toBeLessThan(2);
});
