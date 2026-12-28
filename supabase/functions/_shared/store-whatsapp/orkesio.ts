// Orkesio (docs.orkesio.com), the API behind the store's own WhatsApp: addresses, headers, bodies and
// what each answer means. Pure: no Deno or Node APIs and no network, so the unit tests import it.
//
// A store is one "inbox" there. Creating it takes the platform's admin token; everything else takes the
// inbox's own token plus its id. Nothing here logs a token, a phone or a message.
import type { ClaimedNotification, SendOutcome } from "../whatsapp.ts";

export type OrkesioConfig = { serverUrl: string; siteUrl: string };
export type Inbox = { inboxId: string; token: string };
export type OrkesioRequest = { method: "GET" | "POST" | "DELETE"; url: string; headers: Record<string, string>; body?: string };

const httpsOrigin = (value: string | undefined) => {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" ? url.origin : null;
  } catch { return null; }
};

/** The platform's Orkesio server and the site of the tracking links. Null: not set up yet. */
export function readOrkesioConfig(get: (name: string) => string | undefined): OrkesioConfig | null {
  const serverUrl = httpsOrigin(get("ORKESIO_SERVER_URL"));
  const siteUrl = httpsOrigin(get("PUBLIC_SITE_URL"));
  return serverUrl && siteUrl ? { serverUrl, siteUrl } : null;
}

// =========================================================
// Requests
// =========================================================
/** How many days of old conversations the phone sends when it links: the least Orkesio takes (0 means all). */
const HISTORY_DAYS = 1;

function request(config: OrkesioConfig, method: OrkesioRequest["method"], path: string,
  auth: Record<string, string>, body?: Record<string, unknown>): OrkesioRequest {
  return {
    method, url: `${config.serverUrl}${path}`,
    headers: body ? { ...auth, "content-type": "application/json" } : auth,
    ...(body ? { body: JSON.stringify(body) } : {}),
  };
}
const inboxAuth = (inbox: Inbox) => ({ token: inbox.token, inboxid: inbox.inboxId });

/** The store's inbox. The phone shows system_name under "Aparelhos conectados". */
export const createInbox = (config: OrkesioConfig, adminToken: string, restaurantId: string, restaurantName: string) =>
  request(config, "POST", "/inbox/create", { admintoken: adminToken },
    { name: `RpmDelivery ${oneLine(restaurantName)}`.trim(), system_name: "RpmDelivery", admin_field_01: restaurantId });
/** Asks for a QR code or, with the phone (country code and digits), for a code to type on it. */
export const connectInbox = (config: OrkesioConfig, inbox: Inbox, phone?: string) =>
  request(config, "POST", "/inbox/connect", inboxAuth(inbox), { history_days: HISTORY_DAYS, ...(phone ? { phone } : {}) });
export const inboxStatus = (config: OrkesioConfig, inbox: Inbox) =>
  request(config, "GET", "/inbox/status", inboxAuth(inbox));
/** Brings back a paired number that dropped, without a new QR code. */
export const resetInbox = (config: OrkesioConfig, inbox: Inbox) =>
  request(config, "POST", "/inbox/reset", inboxAuth(inbox));
/** Unlinks the phone and forgets the inbox there. */
export const deleteInbox = (config: OrkesioConfig, inbox: Inbox) =>
  request(config, "DELETE", "/inbox", inboxAuth(inbox));
export const findSent = (config: OrkesioConfig, inbox: Inbox, notificationId: string) =>
  request(config, "GET", `/messages?track_id=${encodeURIComponent(notificationId)}&limit=1`, inboxAuth(inbox));

/** The message, sent now: the answer comes after WhatsApp took it, instead of from Orkesio's queue. */
export const sendText = (config: OrkesioConfig, inbox: Inbox, item: ClaimedNotification) =>
  request(config, "POST", "/messages", inboxAuth(inbox), {
    to: recipient(item.to), type: "text", text: messageText(config, item), link_preview: false,
    track_source: "rpmdelivery", track_id: item.notificationId, options: { async: false },
  });

// =========================================================
// The text
// =========================================================
const STORED_PHONE = /^\+55[1-9]{2}\d{8,9}$/;
const TRACKING_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// WhatsApp's own formatting marks and Orkesio's {{placeholders}} never come from a store's name.
const oneLine = (name: string) => name.replace(/[*_~`{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);

function recipient(phone: string) {
  if (!STORED_PHONE.test(phone)) throw new Error("INVALID_PHONE");
  return phone.slice(1);
}

/** The words Henrique approved: docs/store-whatsapp.md. An unknown kind is never sent. */
export function messageText(config: OrkesioConfig, item: ClaimedNotification): string {
  if (!TRACKING_TOKEN.test(item.trackingToken)) throw new Error("INVALID_TRACKING_TOKEN");
  const store = oneLine(item.restaurantName);
  if (!store) throw new Error("INVALID_STORE_NAME");
  const link = `${config.siteUrl}/acompanhar/${item.trackingToken.toLowerCase()}`;
  if (item.type === "TRACKING_LINK") return [
    `🛵 Seu pedido de *${store}* saiu para entrega!`,
    `No link você acompanha a entrega pelo mapa, vê a previsão e pode falar com o motoboy pelo chat:\n${link}`,
    ...(item.deliveryCode === true
      ? ["🔑 O *código de entrega* também está no link. Informe ao motoboy quando ele chegar."] : []),
  ].join("\n\n");
  if (item.type === "COURIER_NEARBY") {
    return `📍 Seu pedido de *${store}* está chegando! O motoboy já está perto do seu endereço.\n\nAcompanhe por aqui:\n${link}`;
  }
  // At the door, only when "está chegando" did not go out (20270105120000).
  if (item.type === "COURIER_ARRIVED") return [
    `🏠 O motoboy chegou com o seu pedido de *${store}*! Ele está te esperando na porta.`,
    `Se precisar, fale com ele pelo chat:\n${link}`,
    ...(item.deliveryCode === true ? ["🔑 Informe o *código de entrega* que está no link."] : []),
  ].join("\n\n");
  throw new Error("UNSUPPORTED_TYPE");
}

// =========================================================
// Answers
// =========================================================
export type InboxState = {
  status: "CONNECTING" | "CONNECTED" | "DISCONNECTED";
  reason: string | null;
  /** Paired and only dropped: resetInbox may bring it back without the store doing anything. */
  recoverable: boolean;
  phone: string | null;
  profileName: string | null;
  /** While linking: a PNG data URL, and the code to type on the phone. */
  qrCode: string | null;
  pairCode: string | null;
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

const qrDataUrl = (value: unknown) => {
  const code = text(value);
  if (!code) return null;
  const base64 = code.replace(/^data:image\/png;base64,/, "");
  return /^[A-Za-z0-9+/=\s]+$/.test(base64) ? `data:image/png;base64,${base64.replace(/\s/g, "")}` : null;
};

/** The new inbox's id and token, or null when the answer has none. */
export function readCreatedInbox(payload: unknown): Inbox | null {
  const p = payload as { id?: unknown; token?: unknown } | null;
  const inboxId = text(p?.id), token = text(p?.token);
  return inboxId && token ? { inboxId, token } : null;
}

/** The inbox as Orkesio describes it. Null when the answer is not one. */
export function readInboxState(payload: unknown): InboxState | null {
  const p = payload as Record<string, unknown> | null;
  const raw = text(p?.status);
  if (!p || !raw) return null;
  const common = { phone: text(p.phone)?.replace(/\D/g, "") || null, profileName: text(p.profile_name) };
  if (raw === "connected") return { status: "CONNECTED", reason: null, recoverable: false, ...common, qrCode: null, pairCode: null };
  if (raw === "connecting") return { status: "CONNECTING", reason: null, recoverable: false, ...common,
    qrCode: qrDataUrl(p.qr_code), pairCode: text(p.pair_code) };
  // reason comes only when the store has to act (logged_out, banned, plan_limit, token_expired); a code
  // nobody read in time says so in last_disconnect_reason. Neither: the connection just dropped.
  const last = text(p.last_disconnect_reason);
  const timedOut = !!last && /code timeout/i.test(last);
  const reason = text(p.reason) ?? (raw === "hibernated" ? "plan_limit" : timedOut ? "code_timeout" : null);
  return { status: "DISCONNECTED", reason, recoverable: raw === "disconnected" && !reason, ...common, qrCode: null, pairCode: null };
}

const errorCode = (payload: unknown) => text((payload as { error?: unknown } | null)?.error)?.replace(/[^a-z0-9_]/gi, "").slice(0, 60) ?? null;

/** SENT, RETRY or FAILED. unlinked: the number has to be linked again. unsure: it may have gone out. */
export type SendResult = SendOutcome & { unlinked?: boolean; unsure?: boolean };

/**
 * What a send's answer means. Only Orkesio's error code is kept, never its message (it may carry the
 * phone). account_restricted and new_chat_limit are WhatsApp's own limits on starting conversations:
 * trying again only makes them worse.
 */
export function classifySend(status: number, payload: unknown): SendResult {
  const p = payload as { id?: unknown; status?: unknown } | null;
  if (status >= 200 && status < 300) {
    const id = text(p?.id);
    if (p?.status === "failed") return { outcome: "FAILED", error: "ORKESIO_failed" };
    return id ? { outcome: "SENT", providerMessageId: id.slice(0, 200) } : { outcome: "RETRY", error: "ORKESIO_NO_MESSAGE_ID", unsure: true };
  }
  const error = `ORKESIO_${errorCode(payload) ?? status}`;
  if (status === 401) return { outcome: "RETRY", error, unlinked: true };
  if (status === 503) return { outcome: "RETRY", error, unlinked: errorCode(payload) === "disconnected" };
  if (status === 409 || status === 429) return { outcome: "RETRY", error };
  if (status >= 500 && status !== 501) return { outcome: "RETRY", error, unsure: errorCode(payload) !== "send_failed" };
  return { outcome: "FAILED", error };
}

/** The message found by its track_id after an answer that never came. Null: it did not go out. */
export function readFoundMessage(payload: unknown): SendOutcome | null {
  const list = (payload as { messages?: unknown } | null)?.messages;
  const found = Array.isArray(list) ? list[0] as { id?: unknown; status?: unknown } | undefined : undefined;
  const id = text(found?.id);
  return id && found?.status !== "failed" ? { outcome: "SENT", providerMessageId: id.slice(0, 200) } : null;
}
