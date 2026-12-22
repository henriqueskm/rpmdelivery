import type { StoreStatus } from "../../services/access.ts";

/** One store as public.admin_overview() returns it. Days are "YYYY-MM-DD" in São Paulo. */
export type AdminStore = {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  status: StoreStatus;
  createdAt: string;
  ownerName: string | null;
  ownerEmail: string | null;
  emailConfirmed: boolean | null;
  trialEndsOn: string | null;
  feeCents: number | null;
  dueOn: string | null;
  note: string;
  reviewedAt: string | null;
  last30: number;
  previous30: number;
  /** Deliveries of the last 14 days, today last. */
  days: number[];
  lastUseAt: string | null;
  couriers: number;
  openRoutes: number;
  sources: string[];
  integrations: { provider: string; errorAt: string | null }[];
  samePhone: string | null;
  log: { action: string; detail: string | null; at: string }[];
};

export type Feedback = {
  id: string;
  origin: "STORE" | "COURIER";
  kind: "ERROR" | "IDEA";
  message: string;
  context: string | null;
  createdAt: string;
  resolvedAt: string | null;
  senderName: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  phone: string | null;
};

export type Overview = { now: string; today: string; stores: AdminStore[]; feedback: Feedback[] };

/** Estimated cost of one delivery (maps, WhatsApp), from the cost study of 2026-12-08. */
export const COST_PER_DELIVERY_CENTS = 44;

const DAY = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;
/** Whole days from `from` to `to`, both "YYYY-MM-DD". */
export const daysBetween = (from: string, to: string) => Math.round(dayNumber(to) - dayNumber(from));
export const addDays = (day: string, count: number) => new Date((dayNumber(day) + count) * DAY).toISOString().slice(0, 10);
/** "2026-12-22" as "22/12". */
export const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

const stamp = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
/** A moment as "22/12, 11:20", in São Paulo. */
export const moment = (at: string) => stamp.format(new Date(at));

export const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const whole = (value: number) => value.toLocaleString("pt-BR");

/** "agora", "há 12 min", "há 5 h", "há 4 dias", or "nunca usou". */
export function lastUse(store: AdminStore, now: string) {
  if (!store.lastUseAt) return "nunca usou";
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(store.lastUseAt)) / 60_000));
  if (minutes < 5) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  if (minutes < 1440) return `há ${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / 1440);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}

const count = (days: number) => `${days} ${days === 1 ? "dia" : "dias"}`;

export function statusLabel(store: AdminStore, today: string) {
  if (store.status === "PENDING") return "Esperando";
  if (store.status === "SUSPENDED") return "Suspensa";
  if (store.status === "REFUSED") return "Recusada";
  if (!store.trialEndsOn) return "Ativa";
  const left = daysBetween(today, store.trialEndsOn);
  return left < 0 ? "Teste acabou" : left === 0 ? "Teste até hoje" : `Teste, ${count(left)}`;
}

export const PROVIDERS: Record<string, string> = {
  IFOOD: "iFood", CARDAPIO_WEB: "Cardápio Web", SAIPOS: "Saipos", SUITABLE: "Suitable", ANOTA_AI: "Anota AI",
};

/** Where the store's orders come from: what it linked, plus what arrived in the last 30 days. */
export function orderSources(store: AdminStore) {
  const names = store.integrations.map(link => PROVIDERS[link.provider] ?? link.provider);
  if (store.sources.includes("IFOOD")) names.push("iFood");
  if (store.sources.includes("PRINTER")) names.push("Impressora");
  if (store.sources.includes("PANEL")) names.push("Digitados");
  return [...new Set(names)];
}

/** Deliveries fell by a quarter or more against the 30 days before (small stores swing too much to tell). */
export const dropPercent = (store: AdminStore) => {
  if (store.previous30 < 30) return 0;
  const drop = Math.round((1 - store.last30 / store.previous30) * 100);
  return drop >= 25 ? drop : 0;
};

export type Issue = { store: AdminStore; urgent: boolean; text: string };

/** What the owner of the platform should look at, the urgent first. */
export function storeIssues({ stores, today, now }: Overview): Issue[] {
  const issues: Issue[] = [];
  for (const store of stores) {
    if (store.status !== "ACTIVE") continue;
    const add = (urgent: boolean, text: string) => issues.push({ store, urgent, text });
    for (const link of store.integrations)
      if (link.errorAt) add(true, `${PROVIDERS[link.provider] ?? link.provider} com erro desde ${moment(link.errorAt)}`);
    if (store.dueOn && store.dueOn < today) add(true, `Mensalidade venceu em ${shortDay(store.dueOn)}`);
    if (store.trialEndsOn) {
      const left = daysBetween(today, store.trialEndsOn);
      if (left < 0) add(true, `Teste grátis acabou em ${shortDay(store.trialEndsOn)}`);
      else if (left <= 3) add(false, left === 0 ? "Teste grátis termina hoje" : `Teste grátis termina em ${count(left)}`);
    }
    const idle = store.lastUseAt ? Math.floor((Date.parse(now) - Date.parse(store.lastUseAt)) / DAY) : null;
    if (idle === null) {
      const waiting = Math.floor((Date.parse(now) - Date.parse(store.reviewedAt ?? store.createdAt)) / DAY);
      if (waiting >= 2) add(false, `Liberada há ${count(waiting)}, ainda sem nenhum pedido`);
    } else if (idle >= 3) add(false, `Sem nenhum pedido há ${count(idle)}`);
    else if (dropPercent(store)) add(false, `Entregas caíram ${dropPercent(store)}% em 30 dias`);
  }
  return issues.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

export function totals(stores: AdminStore[]) {
  const active = stores.filter(store => store.status === "ACTIVE");
  const add = (pick: (store: AdminStore) => number) => active.reduce((sum, store) => sum + pick(store), 0);
  const last30 = add(store => store.last30);
  return { active: active.length, today: add(store => store.days.at(-1) ?? 0), last30,
    feesCents: add(store => store.feeCents ?? 0), costCents: last30 * COST_PER_DELIVERY_CENTS };
}

export type StoreFilter = "all" | "active" | "trial" | "suspended" | "refused";
export const FILTERS: { key: StoreFilter; label: string; match: (store: AdminStore) => boolean }[] = [
  { key: "all", label: "Todas", match: () => true },
  { key: "active", label: "Ativas", match: store => store.status === "ACTIVE" && !store.trialEndsOn },
  { key: "trial", label: "Em teste", match: store => store.status === "ACTIVE" && !!store.trialEndsOn },
  { key: "suspended", label: "Suspensas", match: store => store.status === "SUSPENDED" },
  { key: "refused", label: "Recusadas", match: store => store.status === "REFUSED" },
];

const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export function searchStores(stores: AdminStore[], filter: StoreFilter, query: string) {
  const match = FILTERS.find(item => item.key === filter)!.match;
  const words = plain(query.trim());
  return stores.filter(store => store.status !== "PENDING" && match(store)
    && plain([store.name, store.address, store.ownerName, store.ownerEmail].join(" ")).includes(words));
}

/** Bairro and city: "Rua A, 120, Vila Madalena, São Paulo - SP, 05400-000, Brasil" as "Vila Madalena, São Paulo - SP". */
export function storePlace(address: string) {
  const parts = address.split(",").map(part => part.trim()).filter(part => part && !/^(\d{5}-?\d{3}|bra[sz]il)$/i.test(part));
  const place = parts.slice(1).filter(part => !/^\d+\w?$/.test(part)).slice(-2);
  return place.length ? place.join(", ") : address;
}

const LOG: Record<string, string> = {
  SIGNUP: "Cadastro feito pela loja", APPROVED: "Aprovada por você", REFUSED: "Recusada por você",
  SUSPENDED: "Suspensa por você", REACTIVATED: "Reativada por você", BILLING: "Cobrança alterada", PAID: "Mensalidade paga",
};
export const logText = (entry: AdminStore["log"][number]) =>
  `${LOG[entry.action] ?? entry.action}${entry.detail ? `: ${entry.detail}` : ""}`;

/** "R$ 199,90", "199.90" or "199" in cents; null when it is not an amount above zero. */
export function parseFee(text: string) {
  const clean = text.replace(/[R$\s]/g, "");
  const normal = clean.includes(",") ? clean.replaceAll(".", "").replace(",", ".") : clean;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(normal)) return null;
  return Math.round(Number(normal) * 100) || null;
}

/** The phone's WhatsApp conversation, or null without a Brazilian number. */
export function whatsappLink(phone: string | null) {
  const digits = phone?.replace(/\D/g, "") ?? "";
  return /^55\d{10,11}$/.test(digits) ? `https://wa.me/${digits}` : null;
}
export function formatPhone(phone: string | null) {
  const match = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(phone ?? "");
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

/** The answer is ours and typed by the database; this only refuses a shape the page cannot draw. */
export function parseOverview(value: unknown): Overview | null {
  if (!value || typeof value !== "object") return null;
  const { now, today, stores, feedback } = value as Record<string, unknown>;
  if (typeof now !== "string" || typeof today !== "string" || !Array.isArray(stores) || !Array.isArray(feedback)) return null;
  const sound = stores.every(store => store && typeof store.id === "string" && typeof store.name === "string"
    && Array.isArray(store.days) && Array.isArray(store.integrations) && Array.isArray(store.sources) && Array.isArray(store.log));
  return sound ? { now, today, stores: stores as AdminStore[], feedback: feedback as Feedback[] } : null;
}
