import { getSupabase } from "@/lib/supabase/client";
import type { IntegrationProvider } from "@/lib/integrations/store-integrations";

export type OpenDeliveryCredentials = { clientId: string; clientSecret: string; baseUrl: string };

const errors: Record<string, string> = {
  RPM_MANAGER_REQUIRED: "Somente o dono ou um gerente da loja liga integrações.",
  RPM_INTEGRATION_TAKEN: "Esse Merchant ID já está ligado a outra loja do RpmDelivery.",
  RPM_INTEGRATION_FIELDS: "Confira o Merchant ID: só letras, números, ponto, hífen e dois-pontos, sem espaço.",
  OPEN_DELIVERY_NOT_CONFIGURED: "A integração ainda não foi publicada. Fale com o suporte do RpmDelivery.",
};

async function errorCode(error: unknown): Promise<string | null> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return null;
  const body = await context.json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : null;
}

/**
 * Issues the store's client id and secret for Saipos or Suitable (Edge Function open-delivery-connect).
 * Shown once: the secret is not read back. Calling again replaces them.
 */
export async function generateOpenDeliveryCredentials(restaurantId: string, provider: IntegrationProvider,
  merchantId: string): Promise<OpenDeliveryCredentials> {
  const { data, error } = await getSupabase().functions.invoke("open-delivery-connect",
    { body: { restaurantId, provider, merchantId: merchantId.trim() } });
  const answer = data as Partial<OpenDeliveryCredentials> | null;
  if (!error && typeof answer?.clientId === "string" && typeof answer.clientSecret === "string" && typeof answer.baseUrl === "string")
    return { clientId: answer.clientId, clientSecret: answer.clientSecret, baseUrl: answer.baseUrl };
  const code = error ? await errorCode(error) : null;
  throw new Error((code && errors[code]) || "Não foi possível gerar as credenciais. Tente de novo.");
}
