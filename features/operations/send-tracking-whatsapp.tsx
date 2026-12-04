"use client";
import { useSyncExternalStore } from "react";
import { isTrackingToken, trackingMessage, trackingUrl, whatsAppLink } from "@/lib/tracking/links";
import { isValidBrazilianMobilePhone, parseBrazilianMobilePhone } from "@/lib/brazilian-mobile-phone";
import type { DemoOrder } from "./model";

/**
 * The store sends the tracking link from its own WhatsApp: the customer gets it in the conversation
 * they already have with the store. It opens WhatsApp (app or web) on that customer with the message
 * written; the store only taps send. RpmDelivery's own automatic message still goes when the route
 * leaves, so a forgotten tap costs nothing.
 *
 * This computer remembers which orders it opened (order ids only, in localStorage) and shows a ✓:
 * the store sees at a glance whom it already sent. It cannot know whether the message was really sent.
 */
const SENT_KEY = "rpm_whatsapp_sent";
const SENT_LIMIT = 300;
const listeners = new Set<() => void>();

function subscribe(changed: () => void) {
  listeners.add(changed);
  window.addEventListener("storage", changed);
  return () => { listeners.delete(changed); window.removeEventListener("storage", changed); };
}
function sentRaw() {
  try { return window.localStorage.getItem(SENT_KEY) ?? ""; } catch { return ""; }
}
function sentIds(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw || "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}
function markSent(id: string) {
  try {
    const list = [...sentIds(sentRaw()).filter(other => other !== id), id].slice(-SENT_LIMIT);
    window.localStorage.setItem(SENT_KEY, JSON.stringify(list));
  } catch { /* Private window or blocked storage: only the ✓ is lost. */ }
  listeners.forEach(changed => changed());
}
const noSubscription = () => () => {};

/** The wa.me link for this order, or null when it has no mobile (app contacts, 0800) or no tracking link. */
export function storeWhatsAppHref(order: Pick<DemoOrder, "phone" | "trackingToken">, restaurantName: string, origin: string) {
  if (!order.trackingToken || !isTrackingToken(order.trackingToken)) return null;
  if (!order.phone || !isValidBrazilianMobilePhone(order.phone) || !restaurantName.trim()) return null;
  const phone = parseBrazilianMobilePhone(order.phone);
  if (!phone) return null;
  return whatsAppLink(phone, trackingMessage("SHARE", restaurantName, trackingUrl(origin, order.trackingToken)));
}

export function SendTrackingWhatsApp({ order, restaurantName, variant = "icon" }: {
  order: DemoOrder;
  restaurantName: string;
  /** icon: the order row, beside "⋯". text: a stop in "Acompanhar rotas". */
  variant?: "icon" | "text";
}) {
  const origin = useSyncExternalStore(noSubscription, () => window.location.origin, () => null);
  const sent = sentIds(useSyncExternalStore(subscribe, sentRaw, () => "")).includes(order.id);
  const href = origin ? storeWhatsAppHref(order, restaurantName, origin) : null;
  if (!href) return null;
  const label = sent
    ? `Link do pedido ${order.reference} já aberto no WhatsApp da loja. Enviar de novo`
    : `Enviar link do pedido ${order.reference} pelo WhatsApp da loja`;
  const open = () => markSent(order.id);
  if (variant === "text") return (
    <a className="ops-whatsapp-text" href={href} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={open}>
      <WhatsAppGlyph />{sent ? "Enviado no WhatsApp ✓" : "Enviar no WhatsApp"}
    </a>
  );
  return (
    <a className={`ops-order-whatsapp ${sent ? "is-sent" : ""}`} href={href} target="_blank" rel="noopener noreferrer"
      aria-label={label} title={sent ? "Já aberto no WhatsApp · enviar de novo" : "Enviar o link pelo WhatsApp da loja"} onClick={open}>
      <WhatsAppGlyph />
      {sent && <span className="ops-order-whatsapp-sent" aria-hidden="true">✓</span>}
    </a>
  );
}

/** A speech bubble with a handset: reads as WhatsApp without the brand's artwork. */
function WhatsAppGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2z" />
      <path d="M9 8.6c.2-.4.5-.5.8-.5h.5c.2 0 .4.1.5.4l.6 1.5c.1.3 0 .5-.1.7l-.5.6c.6 1.1 1.5 2 2.6 2.6l.6-.5c.2-.2.4-.2.7-.1l1.5.6c.3.1.4.3.4.5v.5c0 .3-.1.6-.5.8-.6.4-1.4.5-2.2.2-2.2-.8-3.9-2.5-4.7-4.7-.3-.8-.2-1.6.2-2.2z" />
    </svg>
  );
}
