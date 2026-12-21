import { getSupabase } from "@/lib/supabase/client";

/** What the store types from its Anota AI admin, and whether a delivered order is finalized there. */
export type AnotaAiLink = { pageId: string; pageToken: string; finalize: boolean };

const errors: Record<string, string> = {
  RPM_MANAGER_REQUIRED: "Somente o dono ou um gerente da loja liga integrações.",
  RPM_INTEGRATION_TAKEN: "Essa loja do Anota AI já está ligada a outra loja do RpmDelivery.",
  RPM_INTEGRATION_FIELDS: "Confira o ID da loja e a Chave de integração: copie de novo do Anota AI, sem espaços.",
  ANOTA_AI_PAGE_MISMATCH: "Essa Chave de integração é de outra loja do Anota AI. Confira o ID da loja.",
  ANOTA_AI_LINK_REFUSED: "O Anota AI recusou a Chave de integração. Copie de novo do Anota AI e tente outra vez.",
  ANOTA_AI_BUSY: "O Anota AI pediu para esperar. Tente de novo em um minuto.",
  ANOTA_AI_UNREACHABLE: "Não foi possível falar com o Anota AI agora. Tente de novo em alguns minutos.",
  ANOTA_AI_NOT_CONFIGURED: "A integração ainda não foi publicada. Fale com o suporte do RpmDelivery.",
};

async function errorCode(error: unknown): Promise<string | null> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return null;
  const body = await context.json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : null;
}

/**
 * Links the store to Anota AI (Edge Function anota-ai-connect): Anota AI starts sending the store's
 * orders to RpmDelivery. The key goes only to Anota AI and is not kept.
 */
export async function connectAnotaAi(restaurantId: string, link: AnotaAiLink): Promise<void> {
  const { data, error } = await getSupabase().functions.invoke("anota-ai-connect", {
    body: { restaurantId, pageId: link.pageId.trim(), pageToken: link.pageToken.trim(), finalize: link.finalize },
  });
  if (!error && (data as { ok?: unknown } | null)?.ok === true) return;
  const code = error ? await errorCode(error) : null;
  throw new Error((code && errors[code]) || "Não foi possível ligar o Anota AI. Tente de novo.");
}
