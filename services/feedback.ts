import { getSupabase } from "@/lib/supabase/client";
import { pingAdminAlerts } from "@/services/admin";

export type FeedbackKind = "ERROR" | "IDEA";
export const FEEDBACK_MAX = 1000;

const errors: Record<string, string> = {
  RPM_FEEDBACK_FIELDS: "Escreva o que aconteceu, com pelo menos 3 letras.",
  RPM_FEEDBACK_TOO_MANY: "Você já mandou várias mensagens nesta hora. Espere um pouco e tente de novo.",
  RPM_MEMBER_REQUIRED: "Sua conta não tem mais acesso a esta loja.",
};

/** "Relatar erro ou sugestão", from the store's menu. The same requestId again is saved once. */
export async function sendStoreFeedback(requestId: string, restaurantId: string, kind: FeedbackKind, message: string, context: string) {
  const { error } = await getSupabase().rpc("submit_feedback", { p_request_id: requestId, p_kind: kind,
    p_message: message.trim(), p_restaurant_id: restaurantId, p_context: context.slice(0, 200) }).retry(false);
  if (error) {
    const code = /RPM_[A-Z_]+/.exec(error.message ?? "")?.[0];
    throw new Error((code && errors[code]) || "Não foi possível enviar. Confira a conexão e tente de novo.");
  }
  pingAdminAlerts();
}
