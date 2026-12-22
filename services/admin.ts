import { getSupabase } from "@/lib/supabase/client";
import { parseOverview, type Overview } from "@/features/admin/stores";

const errors: Record<string, string> = {
  RPM_ADMIN_REQUIRED: "Esta conta não administra a RpmDelivery.",
  RPM_STORE_STATE: "A situação da loja já mudou. A lista foi atualizada; confira antes de repetir.",
  RPM_STORE_NOT_FOUND: "Esta loja não existe mais.",
  RPM_ADMIN_FIELDS: "Confira os campos e tente de novo.",
};

type Answer = { error: { message?: string } | null };
async function command(call: PromiseLike<Answer>) {
  const { error } = await call;
  if (!error) return;
  const code = /RPM_[A-Z_]+/.exec(error.message ?? "")?.[0];
  throw new Error((code && errors[code]) || "Não foi possível salvar. Confira a conexão e tente de novo.");
}

export async function loadOverview(): Promise<Overview> {
  const { data, error } = await getSupabase().rpc("admin_overview");
  const overview = error ? null : parseOverview(data);
  if (!overview) throw new Error("Não foi possível carregar as lojas. Tente novamente.");
  return overview;
}

export type Review = "APPROVE" | "REFUSE" | "SUSPEND" | "REACTIVATE";
export const reviewStore = (id: string, action: Review, options: { trialDays?: number; reason?: string } = {}) =>
  command(getSupabase().rpc("admin_review_store", { p_restaurant_id: id, p_action: action,
    ...(options.trialDays ? { p_trial_days: options.trialDays } : {}),
    ...(options.reason?.trim() ? { p_reason: options.reason.trim() } : {}) }).retry(false));

export type Billing = { trialEndsOn: string } | { feeCents: number; dueOn: string } | null;
export const setBilling = (id: string, billing: Billing) =>
  command(getSupabase().rpc("admin_set_store_billing", { p_restaurant_id: id,
    ...(billing && "trialEndsOn" in billing ? { p_trial_ends_on: billing.trialEndsOn } : {}),
    ...(billing && "feeCents" in billing ? { p_fee_cents: billing.feeCents, p_due_on: billing.dueOn } : {}) }).retry(false));

export const markPaid = (id: string, dueOn: string) =>
  command(getSupabase().rpc("admin_mark_store_paid", { p_restaurant_id: id, p_due_on: dueOn }).retry(false));

export const saveNote = (id: string, note: string) =>
  command(getSupabase().rpc("admin_save_store_note", { p_restaurant_id: id, p_note: note }).retry(false));

export const resolveFeedback = (id: string, resolved: boolean) =>
  command(getSupabase().rpc("admin_resolve_feedback", { p_feedback_id: id, p_resolved: resolved }).retry(false));

/** Asks the server to ring the admin's browsers. Never blocks or fails what the person was doing. */
export function pingAdminAlerts() {
  void getSupabase().functions.invoke("admin-alerts", { body: {} }).catch(() => undefined);
}
