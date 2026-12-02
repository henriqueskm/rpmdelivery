/**
 * The customer's chat with the courier on the tracking page, one conversation per delivery. What the
 * server sends (get_tracking's "chat", get_tracking_chat), the messages still waiting for the
 * internet, and the ticks: clock = not sent yet, ✓ = sent, ✓✓ = the courier saw it.
 * Pure: the page only renders this.
 */

export type ChatSender = "COURIER" | "CUSTOMER";
export type TrackingChatMessage = {
  id: string; clientId: string; from: ChatSender; body: string; sentAt: string; readAt: string | null;
};
/** get_tracking's "chat": whether the courier can be written to now, and what is new. */
export type TrackingChatSummary = { open: boolean; unread: number; courierName: string };
export type TrackingChat = {
  deliveryId: string; courierName: string; storeName: string; open: boolean; unread: number; messages: TrackingChatMessage[];
};
/** A message typed on this phone that the server has not confirmed yet. */
export type Outgoing = { clientId: string; body: string; createdAt: number; failed?: string };
export type Tick = "pending" | "sent" | "read" | "failed";
export type ChatLine = { key: string; mine: boolean; body: string; at: string | number; tick: Tick | null; failed?: string };

export const MAX_CHAT_LENGTH = 500;
/** One tap, what customers say the most while the courier arrives. */
export const CUSTOMER_QUICK_REPLIES = ["Já estou descendo", "Pode deixar na portaria", "Toque o interfone"] as const;
/** While the chat is open it is read this often (the page has no live signal: it is not signed in). */
export const CHAT_READ_MS = 5_000;
/** While the internet is out, sends are tried again this often (and as soon as it comes back). */
export const CHAT_RETRY_MS = 10_000;

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isTime = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isSender = (v: unknown): v is ChatSender => v === "COURIER" || v === "CUSTOMER";
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

function isMessage(v: unknown): v is TrackingChatMessage {
  return isRecord(v) && isText(v.id) && isText(v.clientId) && isSender(v.from) && typeof v.body === "string"
    && isTime(v.sentAt) && (v.readAt === null || isTime(v.readAt));
}

/** get_tracking's "chat"; null when there is none (or anything is off). */
export function parseChatSummary(value: unknown): TrackingChatSummary | null {
  if (!isRecord(value) || typeof value.open !== "boolean" || !isCount(value.unread)) return null;
  return { open: value.open, unread: value.unread, courierName: isText(value.courierName) ? value.courierName : "Entregador" };
}

/** Validates send_tracking_message(): the message as saved. */
export function parseChatMessage(value: unknown): TrackingChatMessage | null {
  return isMessage(value) ? value : null;
}

/** Validates get_tracking_chat(); null when anything is off. */
export function parseTrackingChat(value: unknown): TrackingChat | null {
  if (!isRecord(value) || !isText(value.deliveryId) || typeof value.courierName !== "string"
    || typeof value.storeName !== "string" || typeof value.open !== "boolean" || !isCount(value.unread)
    || !Array.isArray(value.messages) || !value.messages.every(isMessage)) return null;
  return { deliveryId: value.deliveryId, courierName: value.courierName || "Entregador", storeName: value.storeName,
    open: value.open, unread: value.unread, messages: value.messages };
}

/** The waiting messages the server already has are done waiting. */
export function settleOutgoing(outgoing: Outgoing[], chat: TrackingChat | null): Outgoing[] {
  if (!chat) return outgoing;
  const saved = new Set(chat.messages.map(message => message.clientId));
  return outgoing.filter(message => !saved.has(message.clientId));
}

/** The conversation as shown: the server's messages, then the ones still waiting on this phone. */
export function chatLines(chat: TrackingChat | null, outgoing: Outgoing[]): ChatLine[] {
  const saved = chat?.messages ?? [];
  const known = new Set(saved.map(message => message.clientId));
  return [
    ...saved.map(message => {
      const mine = message.from === "CUSTOMER";
      return { key: message.clientId, mine, body: message.body, at: message.sentAt,
        tick: mine ? (message.readAt ? "read" : "sent") as Tick : null };
    }),
    ...outgoing.filter(message => !known.has(message.clientId)).map(message => ({
      key: message.clientId, mine: true, body: message.body, at: message.createdAt,
      tick: (message.failed ? "failed" : "pending") as Tick, ...(message.failed ? { failed: message.failed } : {}),
    })),
  ];
}

/**
 * What a refused send says. null = no answer from the server (no internet, a timeout): the message
 * stays with the clock and is sent again.
 */
export function chatRefusal(code: string | undefined | null, message?: string | null): string | null {
  if (!code || !/^[0-9A-Z]{5}$/.test(code)) return null;
  if (code === "55000") return "A entrega terminou. A mensagem não foi enviada.";
  if (code === "54000") return message?.includes("RPM_CHAT_LIMIT")
    ? "Limite de mensagens desta entrega. Fale com a loja se precisar."
    : "Muitas mensagens seguidas. Espere um pouco e tente de novo.";
  if (code === "22023") return "Mensagem vazia ou longa demais.";
  if (code === "P0002") return "Este link expirou. Fale com a loja.";
  return "Não foi possível enviar.";
}

export const TICK_LABEL: Record<Tick, string> = {
  pending: "Enviando, sem internet por enquanto", sent: "Enviada", read: "Vista pelo entregador", failed: "Não enviada",
};

const clock = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
/** "14:05" in São Paulo time. */
export function chatTime(at: string | number): string {
  return clock.format(new Date(at));
}

/** "Conversar com o entregador", with what is new. */
export function chatButtonLabel(name: string, unread: number) {
  const who = name && name !== "Entregador" ? `com ${name}, o entregador` : "com o entregador";
  if (!unread) return `Conversar ${who}`;
  return `Conversar ${who}, ${unread === 1 ? "1 mensagem nova" : `${unread} mensagens novas`}`;
}
