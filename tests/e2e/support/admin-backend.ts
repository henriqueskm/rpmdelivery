import type { RpcHandler } from "./supabase";

// In-memory stand-in for the platform's RPCs (admin_overview and its commands). Synthetic data only.

const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY - hours * 3_600_000).toISOString();
const saoPaulo = (time: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(time));
export const day = (offset = 0) => saoPaulo(Date.now() + offset * DAY);

function store(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id, name, address: "Rua Sintética, 120, Vila Madalena, São Paulo - SP", phone: "+5511987650001", status: "ACTIVE",
    createdAt: ago(60), ownerName: "Helena Prado", ownerEmail: `${id}@example.test`, emailConfirmed: true,
    trialEndsOn: null as string | null, feeCents: null as number | null, dueOn: null as string | null, note: "", reviewedAt: ago(59),
    last30: 480, previous30: 450, days: [12, 18, 9, 22, 30, 28, 14, 13, 17, 10, 21, 31, 27, 8], lastUseAt: ago(0, 1),
    couriers: 4, openRoutes: 0, sources: ["PRINTER"], integrations: [] as { provider: string; errorAt: string | null }[],
    samePhone: null as string | null, log: [{ action: "APPROVED", detail: null as string | null, at: ago(59) }], ...extra,
  };
}

export function adminBackend() {
  const stores = [
    store("s-new", "Pizzaria do Bairro", { status: "PENDING", createdAt: ago(0, 1), reviewedAt: null, last30: 0, previous30: 0,
      days: Array(14).fill(0), lastUseAt: null, couriers: 0, sources: [], log: [{ action: "SIGNUP", detail: null, at: ago(0, 1) }] }),
    store("s-odd", "Lanches da Praça", { status: "PENDING", createdAt: ago(0, 5), reviewedAt: null, last30: 0, previous30: 0, phone: "+5511987650002",
      days: Array(14).fill(0), lastUseAt: null, couriers: 0, sources: [], emailConfirmed: false, samePhone: "Burger da Vila",
      log: [{ action: "SIGNUP", detail: null, at: ago(0, 5) }] }),
    store("s-vila", "Cantina da Vila", { feeCents: 19900, dueOn: day(9), openRoutes: 2,
      integrations: [{ provider: "SAIPOS", errorAt: null }] }),
    store("s-burger", "Burger da Vila", { feeCents: 14900, dueOn: day(-3), phone: "+5511987650002",
      integrations: [{ provider: "CARDAPIO_WEB", errorAt: ago(0, 3) }] }),
    store("s-trial", "Sushi Sintético", { trialEndsOn: day(2), last30: 40, previous30: 0 }),
    store("s-idle", "Marmitas da Ana", { last30: 60, previous30: 210, lastUseAt: ago(5), days: [6, 5, 7, 4, 6, 5, 4, 3, 2, 0, 0, 0, 0, 0] }),
    store("s-off", "Padaria Parada", { status: "SUSPENDED", last30: 0, previous30: 12, days: Array(14).fill(0), lastUseAt: ago(40) }),
  ];
  const feedback = [
    { id: "f-1", origin: "STORE", kind: "ERROR", message: "A tela de relatórios fica em branco quando escolho o mês passado.",
      context: "Painel · Chrome no Windows", createdAt: ago(0, 2), resolvedAt: null as string | null, senderName: "Helena Prado",
      restaurantId: "s-vila", restaurantName: "Cantina da Vila", phone: "+5511987650001" },
    { id: "f-2", origin: "COURIER", kind: "IDEA", message: "Seria bom ver o troco maior na tela.", context: "App 1.0.18 · Android 14",
      createdAt: ago(1), resolvedAt: null as string | null, senderName: "Bruno Alves", restaurantId: "s-burger",
      restaurantName: "Burger da Vila", phone: "+5511987650009" },
  ];
  const push: Record<string, unknown>[] = [];
  const calls: { name: string; body: Record<string, unknown> }[] = [];
  const refused = (message: string) => ({ status: 400, json: { code: "P0001", message } });

  const command = (name: string, run: (body: Record<string, unknown>) => string | void): RpcHandler => body => {
    calls.push({ name, body });
    const error = run(body);
    return error ? refused(error) : { json: null };
  };
  const find = (body: Record<string, unknown>) => stores.find(item => item.id === body.p_restaurant_id)!;
  const rpc: Record<string, RpcHandler> = {
    admin_overview: () => ({ json: { now: new Date().toISOString(), today: day(), stores, feedback } }),
    admin_review_store: command("admin_review_store", body => {
      const target = find(body);
      const next = { APPROVE: "ACTIVE", REFUSE: "REFUSED", SUSPEND: "SUSPENDED", REACTIVATE: "ACTIVE" }[body.p_action as string]!;
      if (target.status === next) return "RPM_STORE_STATE";
      target.status = next;
      target.reviewedAt = new Date().toISOString();
      if (body.p_action === "APPROVE") target.trialEndsOn = body.p_trial_days ? day(Number(body.p_trial_days)) : null;
      const action = { APPROVE: "APPROVED", REFUSE: "REFUSED", SUSPEND: "SUSPENDED", REACTIVATE: "REACTIVATED" }[body.p_action as string]!;
      target.log.unshift({ action, detail: (body.p_reason as string) ?? null, at: new Date().toISOString() });
    }),
    admin_set_store_billing: command("admin_set_store_billing", body => {
      Object.assign(find(body), { trialEndsOn: body.p_trial_ends_on ?? null, feeCents: body.p_fee_cents ?? null, dueOn: body.p_due_on ?? null });
    }),
    admin_mark_store_paid: command("admin_mark_store_paid", body => { find(body).dueOn = day(27); }),
    admin_save_store_note: command("admin_save_store_note", body => { find(body).note = body.p_note as string; }),
    admin_resolve_feedback: command("admin_resolve_feedback", body => {
      feedback.find(item => item.id === body.p_feedback_id)!.resolvedAt = body.p_resolved ? new Date().toISOString() : null;
    }),
    admin_get_push: () => ({ json: null }),
    admin_save_push: body => { push.push(body); return { json: null }; },
  };
  return { stores, feedback, push, calls, rpc };
}
