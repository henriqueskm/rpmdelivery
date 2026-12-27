import { test, expect, type Page } from "@playwright/test";
import { openService } from "./support/integrations";
import { mockSupabase, testRestaurant, type RpcHandler } from "./support/supabase";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
type Link = { status: string; paused: boolean; reason: string | null; connectedAt: string | null };
const linked = (changes: Partial<Link> = {}) => ({
  status: "CONNECTED", paused: false, phone: "5511912345678", profileName: "Pizzaria da Vila", reason: null,
  connectedAt: "2026-12-26T12:00:00Z", lastSentAt: new Date().toISOString(), sent24h: 12, failed24h: 0, ...changes,
});
const now = (changes = {}) => ({ status: "CONNECTED", reason: null, phone: null, profileName: null, qrCode: null, pairCode: null, ...changes });

/** A store's number and the function that links it; the phone "reads" the code when the test says so. */
function backend(initial: ReturnType<typeof linked> | null = null, canManage = true) {
  const s = { link: initial, now: now(initial ? { status: initial.status, reason: initial.reason } : { status: "DISCONNECTED" }),
    calls: [] as Record<string, unknown>[] };
  const rpc: Record<string, RpcHandler> = {
    get_store_whatsapp: () => ({ json: { canManage, link: s.link } }),
    set_store_whatsapp_paused: body => {
      s.calls.push({ action: "pause", paused: body.p_paused });
      s.link = linked({ paused: body.p_paused as boolean });
      return { json: body.p_paused };
    },
  };
  const functions: Record<string, RpcHandler> = { "whatsapp-connect": body => {
    if (body.action === "status") return { json: s.now };
    s.calls.push(body);
    if (body.action === "disconnect") { s.link = null; return { json: { status: "REMOVED" } }; }
    s.now = body.phone ? now({ status: "CONNECTING", pairCode: "ABCD1234" }) : now({ status: "CONNECTING", qrCode: PIXEL });
    return { json: s.now };
  } };
  return { s, rpc, functions, confirm: () => { s.link = linked(); s.now = now({ phone: "5511912345678" }); } };
}

const card = (page: Page) => page.getByRole("region", { name: "WhatsApp da loja" });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("WhatsApp da loja: o dono lê o QR Code, pausa e desliga", async ({ page }) => {
  const store = backend();
  await mockSupabase(page, { existing: true, rpc: store.rpc, functions: store.functions });
  await signIn(page);
  await page.goto("/integracoes");
  await expect(card(page).getByText("Desligado", { exact: true })).toBeVisible();
  await openService(page, "WhatsApp da loja");
  await expect(card(page).getByText(/existe o risco de o WhatsApp bloquear o número/)).toBeVisible();
  await card(page).getByRole("button", { name: "Conectar por QR Code" }).click();
  await expect(card(page).getByAltText("Código QR para conectar o WhatsApp da loja")).toBeVisible();
  expect(store.s.calls).toEqual([{ restaurantId: testRestaurant.id, action: "connect" }]);

  store.confirm();
  await expect(card(page).getByText("Ligado", { exact: true })).toBeVisible();
  await expect(card(page).getByText("Número: (11) 91234-5678 · Pizzaria da Vila")).toBeVisible();
  await expect(card(page).getByAltText(/Código QR/)).toHaveCount(0);

  await card(page).getByRole("button", { name: "Pausar" }).click();
  await expect(card(page).getByText("Pausado", { exact: true })).toBeVisible();
  await card(page).getByRole("button", { name: "Ligar de novo" }).click();
  await expect(card(page).getByText("Ligado", { exact: true })).toBeVisible();

  await card(page).getByRole("button", { name: "Desligar" }).click();
  await card(page).getByRole("button", { name: "Cancelar" }).click();
  await card(page).getByRole("button", { name: "Desligar" }).click();
  await card(page).getByRole("button", { name: "Sim, desligar" }).click();
  await expect(card(page).getByText("Desligado", { exact: true })).toBeVisible();
  expect(store.s.calls.slice(1)).toEqual([{ action: "pause", paused: true }, { action: "pause", paused: false },
    { restaurantId: testRestaurant.id, action: "disconnect" }]);
});

test("WhatsApp da loja: no celular da loja, com código; o código vence e gera outro", async ({ page }) => {
  const store = backend();
  await mockSupabase(page, { existing: true, rpc: store.rpc, functions: store.functions });
  await signIn(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/integracoes");
  await openService(page, "WhatsApp da loja");
  await card(page).getByText("Estou no celular da loja: usar um código").click();
  await expect(card(page).getByRole("button", { name: "Gerar o código" })).toBeDisabled();
  // Many stores use WhatsApp on a landline.
  await card(page).getByLabel("Número do WhatsApp da loja").fill("1145381234");
  await expect(card(page).getByLabel("Número do WhatsApp da loja")).toHaveValue("(11) 4538-1234");
  await card(page).getByRole("button", { name: "Gerar o código" }).click();
  await expect(card(page).getByLabel("Código para digitar no WhatsApp")).toHaveText("ABCD-1234");
  expect(store.s.calls[0].phone).toBe("(11) 4538-1234");
  expect(await fits(page)).toBe(true);

  store.s.now = now({ status: "DISCONNECTED", reason: "code_timeout" });
  await expect(card(page).getByText("O código venceu antes de o celular confirmar. Gere outro.")).toBeVisible();
  await card(page).getByRole("button", { name: "Conectar por QR Code" }).click();
  await expect(card(page).getByAltText(/Código QR/)).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test("WhatsApp da loja: desconectou, o painel avisa e leva para conectar de novo", async ({ page }) => {
  const store = backend(linked());
  store.s.now = now({ status: "DISCONNECTED", reason: "logged_out" });
  await mockSupabase(page, { existing: true, rpc: store.rpc, functions: store.functions });
  await signIn(page);
  const banner = page.getByRole("alert").filter({ hasText: "O WhatsApp da loja desconectou e os clientes não estão recebendo os avisos." });
  await expect(banner).toBeVisible();
  store.s.link = linked({ status: "DISCONNECTED", reason: "logged_out" });
  await banner.getByRole("link", { name: "Conectar de novo" }).click();
  await expect(page).toHaveURL(/\/integracoes$/);
  await expect(card(page).getByText("Desconectado", { exact: true })).toBeVisible();
  await expect(card(page).getByText(/removido em Aparelhos conectados/)).toBeVisible();
  await card(page).getByRole("button", { name: "Conectar de novo" }).click();
  await expect(card(page).getByAltText(/Código QR/)).toBeVisible();
});

test("WhatsApp da loja: quem não gerencia só consulta; erro do serviço e banco sem a tabela", async ({ page }) => {
  const store = backend(linked(), false);
  const calls = await mockSupabase(page, { existing: true, role: "OPERATOR", rpc: store.rpc, functions: store.functions });
  await signIn(page);
  await page.goto("/integracoes");
  await expect(card(page).getByText("Ligado", { exact: true })).toBeVisible();
  await openService(page, "WhatsApp da loja");
  await expect(card(page).getByRole("button", { name: /Pausar|Desligar|Conectar/ })).toHaveCount(0);

  store.s.link = null;
  await page.reload();
  await expect(page.getByText("Somente o dono ou um gerente da loja liga, pausa ou desliga integrações.")).toBeVisible();
  await openService(page, "WhatsApp da loja");
  await expect(card(page).getByRole("button", { name: /Conectar/ })).toHaveCount(0);

  // The site is published before the migration: the card is not there, the rest of the page is.
  store.rpc.get_store_whatsapp = () => ({ status: 404, json: { code: "PGRST202", message: "not found" } });
  await page.reload();
  await expect(page.getByRole("region", { name: "iFood" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(calls.unexpected).toEqual([]);
});

test("WhatsApp da loja: serviço não publicado explica o que fazer", async ({ page }) => {
  const store = backend();
  await mockSupabase(page, { existing: true, rpc: store.rpc,
    functions: { "whatsapp-connect": () => ({ status: 503, json: { error: "WHATSAPP_NOT_CONFIGURED" } }) } });
  await signIn(page);
  await page.goto("/integracoes");
  await openService(page, "WhatsApp da loja");
  await card(page).getByRole("button", { name: "Conectar por QR Code" }).click();
  await expect(card(page).getByRole("alert")).toContainText("ainda não foram publicados");
});
