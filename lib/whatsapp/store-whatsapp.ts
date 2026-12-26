// The store's own WhatsApp (docs/store-whatsapp.md): what the Integrações card and the panel read, and the
// words they show. Pure, unit-tested.
import { shortTime } from "../integrations/store-integrations.ts";

export type WhatsAppStatus = "CONNECTING" | "CONNECTED" | "DISCONNECTED";

export type StoreWhatsApp = {
  canManage: boolean;
  /** Null: the store never started linking its number. */
  link: {
    status: WhatsAppStatus;
    paused: boolean;
    phone: string | null;
    profileName: string | null;
    reason: string | null;
    /** Null until the first time the number was linked. */
    connectedAt: string | null;
    lastSentAt: string | null;
    sent24h: number;
    failed24h: number;
  } | null;
};

/** The number as Orkesio sees it now (Edge Function whatsapp-connect). */
export type WhatsAppNow = {
  status: WhatsAppStatus;
  reason: string | null;
  phone: string | null;
  profileName: string | null;
  qrCode: string | null;
  pairCode: string | null;
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
const isStatus = (value: unknown): value is WhatsAppStatus =>
  value === "CONNECTING" || value === "CONNECTED" || value === "DISCONNECTED";

/** get_store_whatsapp's answer, or null when it is not one. */
export function parseStoreWhatsApp(value: unknown): StoreWhatsApp | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.canManage !== "boolean") return null;
  const l = v.link as Record<string, unknown> | null | undefined;
  if (!l) return { canManage: v.canManage, link: null };
  if (!isStatus(l.status)) return null;
  return { canManage: v.canManage, link: {
    status: l.status, paused: l.paused === true, phone: text(l.phone), profileName: text(l.profileName),
    reason: text(l.reason), connectedAt: text(l.connectedAt), lastSentAt: text(l.lastSentAt),
    sent24h: count(l.sent24h), failed24h: count(l.failed24h),
  } };
}

export function parseWhatsAppNow(value: unknown): WhatsAppNow | null {
  const v = value as Record<string, unknown> | null;
  if (!v || !isStatus(v.status)) return null;
  const qrCode = text(v.qrCode);
  return { status: v.status, reason: text(v.reason), phone: text(v.phone), profileName: text(v.profileName),
    qrCode: qrCode?.startsWith("data:image/png;base64,") ? qrCode : null, pairCode: text(v.pairCode) };
}

/** "(11) 91234-5678" for a Brazilian number with 55; the digits with + otherwise. */
export function shownPhone(phone: string | null): string | null {
  if (!phone) return null;
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(phone);
  return br ? `(${br[1]}) ${br[2]}-${br[3]}` : `+${phone}`;
}

/** The store's number as typed: DDD and 8 or 9 digits (many stores use WhatsApp on a landline). */
export const isStorePhone = (value: string) => /^[1-9]{2}[2-9]\d{7,8}$/.test(value.replace(/\D/g, ""));

export function formatStorePhone(value: string): string {
  const all = value.replace(/\D/g, "");
  const digits = (all.length > 11 && all.startsWith("55") ? all.slice(2) : all).slice(0, 11);
  if (digits.length <= 2) return digits && `(${digits}`;
  const split = digits.length > 10 ? 7 : 6;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, split)}${digits.length > split ? `-${digits.slice(split)}` : ""}`;
}

/** "ABCD-1234", as WhatsApp shows the code to type. */
export const shownPairCode = (code: string) => (/^[A-Z0-9]{8}$/i.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : code).toUpperCase();

/** Why the number is off, in the store's words. */
export function offReason(reason: string | null): string {
  if (reason === "logged_out") return "O aparelho foi removido em Aparelhos conectados, no celular da loja.";
  if (reason === "banned") return "O WhatsApp bloqueou este número. Abra o WhatsApp no celular da loja para ver o motivo e pedir a análise.";
  if (reason === "plan_limit") return "A ligação foi suspensa pelo limite do serviço. Fale com o suporte do RpmDelivery.";
  if (reason === "dropped") return "Confira se o celular da loja está ligado, com internet e com o WhatsApp aberto.";
  return "O celular da loja perdeu a ligação com o RpmDelivery.";
}

export type WhatsAppCardState = { label: string; tone: "off" | "on" | "paused" | "pending"; detail: string | null };

/** The badge and the line under it. A number never linked is just off, even with a code on screen. */
export function whatsAppCardState(data: StoreWhatsApp, now = new Date()): WhatsAppCardState {
  const link = data.link;
  if (!link?.connectedAt) return { label: "Desligado", tone: "off", detail: null };
  if (link.status === "DISCONNECTED") return { label: "Desconectado", tone: "pending",
    detail: `Os clientes não estão recebendo os avisos. ${offReason(link.reason)}` };
  if (link.paused) return { label: "Pausado", tone: "paused", detail: "Os clientes não estão recebendo os avisos. Ligue de novo quando quiser." };
  if (link.status === "CONNECTING") return { label: "Reconectando", tone: "pending", detail: "A ligação caiu e está voltando sozinha." };
  const last = shortTime(link.lastSentAt, now);
  const lines = [last ? `Último aviso enviado às ${last}.` : "Nenhum aviso enviado ainda."];
  if (link.sent24h) lines.push(`${link.sent24h} nas últimas 24 horas.`);
  if (link.failed24h) lines.push(link.failed24h === 1
    ? "1 não saiu: o telefone do pedido pode não ter WhatsApp."
    : `${link.failed24h} não saíram: o telefone do pedido pode não ter WhatsApp.`);
  return { label: "Ligado", tone: "on", detail: lines.join(" ") };
}

/** The panel's warning. Null while there is nothing for the store to do. */
export function whatsAppAlert(link: StoreWhatsApp["link"], now: Pick<WhatsAppNow, "status" | "reason"> | null): string | null {
  if (!link?.connectedAt || link.paused || now?.status !== "DISCONNECTED") return null;
  return `O WhatsApp da loja desconectou e os clientes não estão recebendo os avisos. ${offReason(now.reason)}`;
}
