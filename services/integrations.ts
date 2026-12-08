import { getSupabase } from "@/lib/supabase/client";
import { parseStoreIntegrations, type IntegrationProvider, type StoreIntegrations } from "@/lib/integrations/store-integrations";

const errors: Record<string, string> = {
  RPM_MANAGER_REQUIRED: "Somente o dono ou um gerente da loja liga, pausa ou desliga integrações.",
  RPM_INTEGRATION_NOT_FOUND: "Esta integração não está ligada nesta loja.",
};

const message = (error: { message?: string } | null, fallback: string) => (error?.message && errors[error.message]) || fallback;

/** The store's links, what needs attention, and iFood's last read. */
export async function loadStoreIntegrations(restaurantId: string): Promise<StoreIntegrations> {
  const { data, error } = await getSupabase().rpc("get_store_integrations", { p_restaurant_id: restaurantId });
  const parsed = error ? null : parseStoreIntegrations(data);
  if (!parsed) throw new Error("Não foi possível carregar as integrações. Tente novamente.");
  return parsed;
}

/** Pauses (orders stop coming in) or turns a link back on. */
export async function setIntegrationPaused(restaurantId: string, provider: IntegrationProvider, paused: boolean) {
  const { error } = await getSupabase().rpc("set_store_integration_paused",
    { p_restaurant_id: restaurantId, p_provider: provider, p_paused: paused });
  if (error) throw new Error(message(error, "Não foi possível mudar a integração. Tente novamente."));
}

/** Disconnects: the saved access goes; orders already brought stay. */
export async function disconnectIntegration(restaurantId: string, provider: IntegrationProvider) {
  const { error } = await getSupabase().rpc("disconnect_store_integration",
    { p_restaurant_id: restaurantId, p_provider: provider });
  if (error) throw new Error(message(error, "Não foi possível desligar a integração. Tente novamente."));
}
