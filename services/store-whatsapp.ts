import { getSupabase } from "@/lib/supabase/client";
import { parseStoreWhatsApp, parseWhatsAppNow, type StoreWhatsApp, type WhatsAppNow } from "@/lib/whatsapp/store-whatsapp";

const errors: Record<string, string> = {
  RPM_MANAGER_REQUIRED: "Somente o dono ou um gerente da loja liga o WhatsApp.",
  WHATSAPP_NOT_CONFIGURED: "Os avisos pelo WhatsApp da loja ainda não foram publicados. Fale com o suporte do RpmDelivery.",
  WHATSAPP_PLAN_FULL: "Não há vaga para mais um número agora. Fale com o suporte do RpmDelivery.",
  WHATSAPP_BUSY: "Muitos pedidos ao mesmo tempo. Espere um minuto e tente de novo.",
  WHATSAPP_PHONE_REFUSED: "O WhatsApp não aceitou o pedido. Confira o número com DDD e tente de novo.",
  WHATSAPP_UNREACHABLE: "Não foi possível falar com o WhatsApp agora. Tente de novo em alguns minutos.",
};

async function failure(error: unknown, fallback: string): Promise<Error> {
  const context = (error as { context?: unknown } | null)?.context;
  const body = context instanceof Response ? await context.json().catch(() => null) as { error?: unknown } | null : null;
  return new Error((typeof body?.error === "string" && errors[body.error]) || fallback);
}

/** The store's number and what went out. Null when the database does not have it yet. */
export async function loadStoreWhatsApp(restaurantId: string): Promise<StoreWhatsApp | null> {
  const { data, error } = await getSupabase().rpc("get_store_whatsapp", { p_restaurant_id: restaurantId });
  if (error?.code === "PGRST202") return null;
  const parsed = error ? null : parseStoreWhatsApp(data);
  if (!parsed) throw new Error("Não foi possível carregar o WhatsApp da loja.");
  return parsed;
}

export async function setWhatsAppPaused(restaurantId: string, paused: boolean): Promise<void> {
  const { error } = await getSupabase().rpc("set_store_whatsapp_paused", { p_restaurant_id: restaurantId, p_paused: paused });
  if (error) throw new Error(errors[error.message] ?? "Não foi possível mudar os avisos. Tente de novo.");
}

async function call(restaurantId: string, body: Record<string, unknown>, fallback: string): Promise<unknown> {
  const { data, error } = await getSupabase().functions.invoke("whatsapp-connect", { body: { restaurantId, ...body } });
  if (error) throw await failure(error, fallback);
  return data;
}

/** Asks for a QR code or, with the store's phone, for a code to type on it. */
export async function connectWhatsApp(restaurantId: string, phone?: string): Promise<WhatsAppNow> {
  const now = parseWhatsAppNow(await call(restaurantId, { action: "connect", ...(phone ? { phone } : {}) },
    "Não foi possível começar a ligação. Tente de novo."));
  if (!now) throw new Error("Não foi possível começar a ligação. Tente de novo.");
  return now;
}

/** The number as it is now. */
export async function readWhatsAppNow(restaurantId: string): Promise<WhatsAppNow> {
  const now = parseWhatsAppNow(await call(restaurantId, { action: "status" }, "Não foi possível conferir o WhatsApp da loja."));
  if (!now) throw new Error("Não foi possível conferir o WhatsApp da loja.");
  return now;
}

export async function disconnectWhatsApp(restaurantId: string): Promise<void> {
  await call(restaurantId, { action: "disconnect" }, "Não foi possível desligar agora. Tente de novo.");
}
