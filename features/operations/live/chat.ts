/**
 * Chat loja ↔ motoboy, one conversation per courier shift. What the server sends (get_shift_chat,
 * the board's "chats"), the messages still waiting for the internet, and the ticks:
 * clock = not sent yet, ✓ = sent, ✓✓ = the other side saw it.
 */

export type ChatSide = "STORE" | "COURIER";
export type ChatMessage = { id: string; clientId: string; from: ChatSide; body: string; sentAt: string; readAt: string | null };
export type ChatView = {
  shiftId: string; side: ChatSide; courierName: string; storeName: string; open: boolean; unread: number; messages: ChatMessage[];
};
/** One conversation of the day on the board: what the store has not read and the last message. */
export type BoardChat = {
  shiftId: string; courierName: string; open: boolean; unread: number; lastAt: string; lastFrom: ChatSide; lastBody: string;
};
/** A message typed on this device that the server has not confirmed yet. */
export type Outgoing = { clientId: string; body: string; createdAt: number; failed?: string };
export type Tick = "pending" | "sent" | "read" | "failed";
export type ChatLine = { key: string; mine: boolean; body: string; at: string | number; tick: Tick | null; failed?: string };

export const MAX_CHAT_LENGTH = 500;
/** One tap, the most common things the counter says. */
export const STORE_QUICK_REPLIES = ["Pode vir buscar", "Pedido pronto", "Aguarde na loja", "Ok, obrigado"] as const;
/** While the internet is out, sends are tried again this often (and as soon as it comes back). */
export const CHAT_RETRY_MS = 10_000;

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isTime = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isSide = (v: unknown): v is ChatSide => v === "STORE" || v === "COURIER";
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;

function isMessage(v: unknown): v is ChatMessage {
  return isRecord(v) && isText(v.id) && isText(v.clientId) && isSide(v.from) && typeof v.body === "string"
    && isTime(v.sentAt) && (v.readAt === null || isTime(v.readAt));
}

/** Validates send_shift_message(): the message as saved. */
export function parseChatMessage(value: unknown): ChatMessage | null {
  return isMessage(value) ? value : null;
}

export function isBoardChat(v: unknown): v is BoardChat {
  return isRecord(v) && isText(v.shiftId) && typeof v.courierName === "string" && typeof v.open === "boolean"
    && isCount(v.unread) && isTime(v.lastAt) && isSide(v.lastFrom) && typeof v.lastBody === "string";
}

/** Validates get_shift_chat(); null when anything is off. */
export function parseChatView(value: unknown): ChatView | null {
  const v = value as Raw | null;
  return isRecord(v) && isText(v.shiftId) && isSide(v.side) && typeof v.courierName === "string"
    && typeof v.storeName === "string" && typeof v.open === "boolean" && isCount(v.unread)
    && Array.isArray(v.messages) && v.messages.every(isMessage) ? value as ChatView : null;
}

/** A new client id per message typed: sending it again never saves it twice. */
export function newClientId() {
  return crypto.randomUUID();
}

/** The waiting messages the server already has are done waiting. */
export function settleOutgoing(outgoing: Outgoing[], view: ChatView | null): Outgoing[] {
  if (!view) return outgoing;
  const saved = new Set(view.messages.map(message => message.clientId));
  return outgoing.filter(message => !saved.has(message.clientId));
}

/** The conversation as shown: the server's messages, then the ones still waiting on this device. */
export function chatLines(view: ChatView | null, outgoing: Outgoing[], side: ChatSide): ChatLine[] {
  const saved = view?.messages ?? [];
  const known = new Set(saved.map(message => message.clientId));
  return [
    ...saved.map(message => {
      const mine = message.from === side;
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
export function chatRefusal(code: string | undefined | null): string | null {
  if (!code || !/^[0-9A-Z]{5}$/.test(code)) return null;
  if (code === "55000") return "O turno terminou. A mensagem não foi enviada.";
  if (code === "54000") return "Muitas mensagens seguidas. Espere um pouco e tente de novo.";
  if (code === "22023") return "Mensagem vazia ou longa demais.";
  if (code === "42501") return "Sem permissão para esta conversa.";
  return "Não foi possível enviar.";
}

export const TICK_LABEL: Record<Tick, string> = {
  pending: "Enviando, sem internet por enquanto", sent: "Enviada", read: "Vista", failed: "Não enviada",
};

/** Courier messages the store has not read, over every conversation of the day. */
export function totalUnread(chats: BoardChat[] | undefined): number {
  return (chats ?? []).reduce((sum, chat) => sum + chat.unread, 0);
}

export type Conversation = { shiftId: string; name: string; open: boolean; unread: number; last?: { from: ChatSide; body: string; at: string } };

/**
 * The "Conversas" list: every courier with an open shift (to start one), then the conversations of
 * shifts already ended today (read only), newest first, unread first.
 */
export function conversations(couriers: { id: string; name: string }[], chats: BoardChat[] | undefined): Conversation[] {
  const byShift = new Map((chats ?? []).map(chat => [chat.shiftId, chat]));
  const open = couriers.map(courier => {
    const chat = byShift.get(courier.id);
    return { shiftId: courier.id, name: courier.name, open: true, unread: chat?.unread ?? 0,
      ...(chat ? { last: { from: chat.lastFrom, body: chat.lastBody, at: chat.lastAt } } : {}) };
  });
  const onShift = new Set(couriers.map(courier => courier.id));
  const ended = (chats ?? []).filter(chat => !onShift.has(chat.shiftId)).map(chat => ({
    shiftId: chat.shiftId, name: chat.courierName, open: false, unread: chat.unread,
    last: { from: chat.lastFrom, body: chat.lastBody, at: chat.lastAt },
  }));
  const rank = (c: Conversation) => [c.unread > 0 ? 0 : 1, c.open ? 0 : 1, -(c.last ? Date.parse(c.last.at) : 0)];
  return [...open, ...ended].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.name.localeCompare(b.name, "pt-BR");
  });
}

const clock = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
/** "14:05" in São Paulo time. */
export function chatTime(at: string | number): string {
  return clock.format(new Date(at));
}

// ------------------------------------------------------------ courier ↔ customer, read by the store

/** The board's "customerChats": a delivery's conversation between its courier and the customer. */
export type CustomerChat = {
  deliveryId: string; customerName: string; courierName: string; open: boolean; count: number;
  lastAt: string; lastFrom: "COURIER" | "CUSTOMER"; lastBody: string;
};
export type CustomerMessage = { id: string; clientId: string; from: "COURIER" | "CUSTOMER"; body: string; sentAt: string; readAt: string | null };
/** get_delivery_chat() as the store reads it (it never writes in it). */
export type CustomerChatView = {
  deliveryId: string; courierName: string; customerName: string; open: boolean; messages: CustomerMessage[];
};

const isParty = (v: unknown): v is "COURIER" | "CUSTOMER" => v === "COURIER" || v === "CUSTOMER";

export function isCustomerChat(v: unknown): v is CustomerChat {
  return isRecord(v) && isText(v.deliveryId) && typeof v.customerName === "string" && typeof v.courierName === "string"
    && typeof v.open === "boolean" && isCount(v.count) && isTime(v.lastAt) && isParty(v.lastFrom) && typeof v.lastBody === "string";
}

export function parseCustomerChatView(value: unknown): CustomerChatView | null {
  if (!isRecord(value) || !isText(value.deliveryId) || typeof value.courierName !== "string"
    || typeof value.open !== "boolean" || !Array.isArray(value.messages)) return null;
  const messages = value.messages.every(m => isRecord(m) && isText(m.id) && isText(m.clientId) && isParty(m.from)
    && typeof m.body === "string" && isTime(m.sentAt) && (m.readAt === null || isTime(m.readAt)));
  return messages ? { deliveryId: value.deliveryId, courierName: value.courierName,
    customerName: typeof value.customerName === "string" ? value.customerName : "", open: value.open,
    messages: value.messages as CustomerMessage[] } : null;
}

/** The customer conversations in the list: the ones still on the street first, newest first. */
export function customerConversations(chats: CustomerChat[] | undefined): CustomerChat[] {
  return [...(chats ?? [])].sort((a, b) => Number(b.open) - Number(a.open) || Date.parse(b.lastAt) - Date.parse(a.lastAt));
}
