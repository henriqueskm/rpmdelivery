// The Integrações page and the panel's backstop read get_store_integrations (migration
// 20261225120000). Pure: parsing and the texts the store reads, unit-tested.

export type IntegrationProvider = "CARDAPIO_WEB" | "SAIPOS" | "SUITABLE" | "ANOTA_AI";
export const INTEGRATION_PROVIDERS: readonly IntegrationProvider[] = ["CARDAPIO_WEB", "SAIPOS", "SUITABLE", "ANOTA_AI"];
export type LinkStatus = "PENDING" | "ACTIVE" | "PAUSED" | "DISCONNECTED";

export type StoreIntegration = {
  provider: IntegrationProvider;
  status: LinkStatus;
  externalAccountId: string | null;
  externalAccountName: string | null;
  settings: Record<string, unknown>;
  connectedAt: string | null;
  lastEventAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  received24h: number;
  failed24h: number;
  pendingActions: number;
};

export type AttentionItem = {
  id: number;
  provider: IntegrationProvider;
  eventType: string;
  externalOrderId: string | null;
  orderId: string | null;
  at: string;
};

export type StoreIntegrations = {
  canManage: boolean;
  integrations: StoreIntegration[];
  attention: AttentionItem[];
  /** iFood, linked by the platform: the last read of its events. Null: not linked. */
  ifood: { linked: true; lastReadAt: string | null } | null;
};

/** The Edge Function that sends each system's progress (same list as _shared/integrations/outbox.ts). */
export const OUTBOX_FUNCTIONS: Record<IntegrationProvider, string> = {
  CARDAPIO_WEB: "cardapio-web-outbox",
  SAIPOS: "open-delivery-outbox",
  SUITABLE: "open-delivery-outbox",
  ANOTA_AI: "anota-ai-outbox",
};

export const PROVIDER_NAMES: Record<IntegrationProvider, string> = {
  CARDAPIO_WEB: "Cardápio Web", SAIPOS: "Saipos", SUITABLE: "Suitable", ANOTA_AI: "Anota AI",
};

const STATUSES: readonly LinkStatus[] = ["PENDING", "ACTIVE", "PAUSED", "DISCONNECTED"];
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
const isProvider = (value: unknown): value is IntegrationProvider => INTEGRATION_PROVIDERS.includes(value as IntegrationProvider);

/** The RPC's answer, or null when it is not one. Unknown systems are left out (a newer database). */
export function parseStoreIntegrations(value: unknown): StoreIntegrations | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || !Array.isArray(v.integrations)) return null;
  const integrations: StoreIntegration[] = [];
  for (const item of v.integrations as Record<string, unknown>[]) {
    if (!item || !isProvider(item.provider) || !STATUSES.includes(item.status as LinkStatus)) continue;
    integrations.push({
      provider: item.provider,
      status: item.status as LinkStatus,
      externalAccountId: text(item.externalAccountId),
      externalAccountName: text(item.externalAccountName),
      settings: item.settings && typeof item.settings === "object" && !Array.isArray(item.settings)
        ? item.settings as Record<string, unknown> : {},
      connectedAt: text(item.connectedAt),
      lastEventAt: text(item.lastEventAt),
      lastErrorAt: text(item.lastErrorAt),
      lastError: text(item.lastError),
      received24h: count(item.received24h),
      failed24h: count(item.failed24h),
      pendingActions: count(item.pendingActions),
    });
  }
  const attention: AttentionItem[] = [];
  for (const item of Array.isArray(v.attention) ? v.attention as Record<string, unknown>[] : []) {
    if (!item || !isProvider(item.provider) || typeof item.id !== "number" || !text(item.eventType) || !text(item.at)) continue;
    attention.push({ id: item.id, provider: item.provider, eventType: item.eventType as string,
      externalOrderId: text(item.externalOrderId), orderId: text(item.orderId), at: item.at as string });
  }
  const ifood = v.ifood && typeof v.ifood === "object" && (v.ifood as Record<string, unknown>).linked === true
    ? { linked: true as const, lastReadAt: text((v.ifood as Record<string, unknown>).lastReadAt) } : null;
  return { canManage: v.canManage === true, integrations, attention, ifood };
}

/** The link of one system, if the store has one that is not disconnected. */
export function linkOf(data: StoreIntegrations | null, provider: IntegrationProvider): StoreIntegration | null {
  return data?.integrations.find(link => link.provider === provider && link.status !== "DISCONNECTED") ?? null;
}

/** "14:32" today, "07/12 14:32" another day. */
export function shortTime(iso: string | null, now = new Date()): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  const day = (d: Date) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
  return day(date) === day(now) ? time : `${day(date)} ${time}`;
}

export type CardState = { label: string; tone: "off" | "on" | "warning" | "paused" | "pending" | "soon"; detail: string | null };

/** The badge and the line under it, for a system's card. available: its integration is built. */
export function cardState(link: StoreIntegration | null, available: boolean, now = new Date()): CardState {
  if (!available && !link) return { label: "Em breve", tone: "soon", detail: null };
  if (!link) return { label: "Desligado", tone: "off", detail: null };
  if (link.status === "PENDING") return { label: "Conectando", tone: "pending", detail: "Termine a autorização para começar a receber os pedidos." };
  if (link.status === "PAUSED") return { label: "Pausado", tone: "paused", detail: "Os pedidos não estão entrando." };
  const last = shortTime(link.lastEventAt, now);
  const errorAt = shortTime(link.lastErrorAt, now);
  const received = last ? `Último pedido ou aviso às ${last}.` : "Nenhum pedido recebido ainda.";
  if (link.failed24h > 0 && errorAt)
    return { label: "Ligado", tone: "warning", detail: `Falhou às ${errorAt}. O sistema tenta de novo sozinho. ${received}` };
  return { label: "Ligado", tone: "on", detail: received };
}

/** What the panel says about an item that needs the store. */
export function attentionText(item: AttentionItem): string {
  const name = PROVIDER_NAMES[item.provider];
  const order = item.externalOrderId ? ` (pedido ${item.externalOrderId})` : "";
  if (item.eventType === "ORDER_CANCELLED_ON_ROUTE")
    return `O ${name} cancelou um pedido${order} que já está em rota. Avise o motoboy.`;
  if (item.eventType === "ORDER_NOT_IMPORTED")
    return `Um pedido do ${name}${order} não entrou no painel. Confira no ${name} e cadastre à mão.`;
  if (item.eventType === "AUTH_LOST")
    return `O ${name} não aceitou mais o acesso do RpmDelivery. Desligue e conecte de novo em Integrações.`;
  return `O ${name} pediu atenção a um pedido${order}. Confira no ${name}.`;
}

/** The outbox functions to ping for the store's active links (Saipos and Suitable share one). */
export function outboxesToPing(data: StoreIntegrations | null): string[] {
  const names = (data?.integrations ?? [])
    .filter(link => link.status === "ACTIVE" && link.settings.statusSync !== false)
    .map(link => OUTBOX_FUNCTIONS[link.provider]);
  return [...new Set(names)];
}

/** Where an order came from, as far as the sync below needs it. */
type SyncedOrder = { id: string; delivery: string; origin?: { source: string } | null };
const SENDS_PROGRESS = new Set(["OPEN_DELIVERY", "CARDAPIO_WEB", "ANOTA_AI"]);

/**
 * A fingerprint of the orders that came through an integration and where their delivery stands.
 * When it changes (an order cancelled, handed over at the counter, put on a route) the panel asks the
 * outboxes at once instead of at the next minute. Empty when the board has no such order.
 */
export function integrationOrdersKey(orders: readonly SyncedOrder[]): string {
  return orders.filter(order => order.origin && SENDS_PROGRESS.has(order.origin.source))
    .map(order => `${order.id}:${order.delivery}`).sort().join("|");
}
