import { getSupabase } from "@/lib/supabase/client";
import { parseCourierDrivers, parseDriverOptions, type CourierDriver, type CwDriverOption } from "@/lib/integrations/cardapio-web";

const errors: Record<string, string> = {
  RPM_MANAGER_REQUIRED: "Somente o dono ou um gerente da loja liga integrações.",
  RPM_INTEGRATION_OFF: "O Cardápio Web não está conectado nesta loja.",
  RPM_COURIER_NOT_FOUND: "Este motoboy não está ativo na loja.",
  CW_AUTH_LOST: "O Cardápio Web não aceitou mais o acesso. Desligue e conecte de novo.",
  CW_SCOPE: "O app do RpmDelivery no Cardápio Web está sem a permissão de entregadores.",
  CARDAPIO_WEB_NOT_CONFIGURED: "A integração com o Cardápio Web ainda não foi ativada no RpmDelivery.",
  RPM_CONNECT_EXPIRED: "A conexão passou de 10 minutos ou já tinha sido usada. Clique em Conectar de novo.",
  RPM_CONNECT_OTHER_USER: "Essa autorização foi começada por outra pessoa e não foi usada. Para ligar a sua loja, clique em Conectar ao Cardápio Web aqui.",
  RPM_INTEGRATION_TAKEN: "Essa loja do Cardápio Web já está ligada a outra loja do RpmDelivery. Desligue lá primeiro.",
};
const text = (code: unknown, fallback: string) => (typeof code === "string" && errors[code]) || fallback;

/** The error code a function answered (its JSON { error }), when there is one. */
async function functionError(error: unknown): Promise<string | null> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return null;
  const body = await context.clone().json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : null;
}

/** Starts the connection: the address of Cardápio Web's authorization page. */
export async function startCardapioWebConnection(restaurantId: string): Promise<string> {
  const { data, error } = await getSupabase().functions.invoke("cardapio-web-oauth", { body: { restaurantId } });
  const url = (data as { url?: unknown } | null)?.url;
  if (error || typeof url !== "string" || !url.startsWith("https://")) {
    throw new Error(text(await functionError(error), "Não foi possível abrir o Cardápio Web agora. Tente novamente."));
  }
  return url;
}

/** Back from Cardápio Web: links the store, for the same user who started the connection. */
export async function confirmCardapioWebConnection(confirm: string): Promise<void> {
  const { data, error } = await getSupabase().functions.invoke("cardapio-web-oauth", { body: { confirm } });
  if (error || (data as { ok?: unknown } | null)?.ok !== true) {
    throw new Error(text(await functionError(error), "Não foi possível terminar a conexão agora. Tente de novo em alguns minutos."));
  }
}

/** The store's active couriers and the Cardápio Web driver picked for each. */
export async function loadCourierDrivers(restaurantId: string): Promise<CourierDriver[]> {
  const { data, error } = await getSupabase().rpc("get_cardapio_web_couriers", { p_restaurant_id: restaurantId });
  const rows = error ? null : parseCourierDrivers(data);
  if (!rows) throw new Error(text(error?.message, "Não foi possível carregar os motoboys. Tente novamente."));
  return rows;
}

/** The drivers registered in the store's Cardápio Web (active only). */
export async function loadCwDrivers(restaurantId: string): Promise<CwDriverOption[]> {
  const { data, error } = await getSupabase().functions.invoke("cardapio-web-drivers", { body: { restaurantId } });
  const drivers = error ? null : parseDriverOptions(data);
  if (!drivers) throw new Error(text(await functionError(error), "Não foi possível ler os entregadores do Cardápio Web. Tente novamente."));
  return drivers;
}

/** Picks (or clears, with null) the Cardápio Web driver for a courier. */
export async function setCourierDriver(restaurantId: string, courierId: string, driver: CwDriverOption | null) {
  const { error } = await getSupabase().rpc("set_cardapio_web_driver", { p_restaurant_id: restaurantId,
    p_courier_id: courierId, p_driver_id: driver?.id ?? null, p_driver_name: driver?.name ?? null });
  if (error) throw new Error(text(error.message, "Não foi possível salvar o entregador. Tente novamente."));
}
