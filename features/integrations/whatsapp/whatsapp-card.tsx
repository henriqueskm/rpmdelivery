"use client";
import { useCallback, useEffect, useState } from "react";
import { shownPhone, whatsAppCardState, type StoreWhatsApp } from "@/lib/whatsapp/store-whatsapp";
import { disconnectWhatsApp, loadStoreWhatsApp, readWhatsAppNow, setWhatsAppPaused } from "@/services/store-whatsapp";
import { ServiceActions, ServiceCard } from "../service-card";
import { WhatsAppConnect } from "./whatsapp-connect";
import "./whatsapp.css";

/**
 * "WhatsApp da loja": the automatic messages leave from the store's own number, linked by QR code.
 * Shows nothing while the database does not have it yet. A linked number is looked at on opening, so
 * the badge never says "Ligado" for one that dropped.
 */
export function WhatsAppCard({ restaurantId }: { restaurantId: string }) {
  const [data, setData] = useState<StoreWhatsApp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    const loaded = await loadStoreWhatsApp(restaurantId);
    setData(loaded);
    return loaded;
  }, [restaurantId]);

  useEffect(() => {
    let active = true;
    loadStoreWhatsApp(restaurantId).then(async loaded => {
      if (!active) return;
      setData(loaded);
      if (!loaded?.link?.connectedAt) return;
      await readWhatsAppNow(restaurantId).catch(() => null);
      const fresh = await loadStoreWhatsApp(restaurantId);
      if (active) setData(fresh);
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar o WhatsApp da loja."); });
    return () => { active = false; };
  }, [restaurantId]);

  const connected = useCallback(() => { void load().catch(() => undefined); }, [load]);

  async function run(change: () => Promise<void>) {
    setPending(true); setError(null);
    try { await change(); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível mudar o WhatsApp da loja."); }
    finally { setPending(false); }
  }

  if (!data) return error ? <p className="notice error" role="alert">{error}</p> : null;
  const { link, canManage } = data;
  const state = whatsAppCardState(data);
  const linked = !!link?.connectedAt;
  const phone = shownPhone(link?.phone ?? null);

  const dropped = linked && link.status === "DISCONNECTED";

  return <><h2 className="group-title">Avisos aos clientes</h2><div className="setting-list"><ServiceCard id="integration-whatsapp" name="WhatsApp da loja" mark={<ChatIcon />} state={state} busy={pending} needsAction={dropped && canManage}>
    <p>O cliente recebe dois avisos do número da loja: quando o pedido sai para entrega, com o link de acompanhamento, e quando o motoboy está chegando.</p>
    {linked && phone && <p className="service-fact">Número: <strong>{phone}{link.profileName ? ` · ${link.profileName}` : ""}</strong></p>}
    {/* The store agrees to this before linking: it stays in sight, above the button. */}
    {!linked && canManage && <p className="service-warning">A ligação não é a oficial da Meta: existe o risco de o WhatsApp bloquear o número. Para diminuir esse risco, só saem esses dois avisos. Quem faz a ligação é a Orkesio, que passa a receber as conversas do número como um aparelho conectado. O WhatsApp continua funcionando normal no celular.</p>}
    {canManage && (!linked || dropped) && <WhatsAppConnect restaurantId={restaurantId} again={linked} onConnected={connected} />}
    {linked && canManage && <ServiceActions name="o WhatsApp da loja" paused={link.paused} canPause={!dropped} pending={pending}
      warning="Os clientes param de receber os avisos, e o RpmDelivery sai dos aparelhos conectados do celular."
      onPause={() => void run(() => setWhatsAppPaused(restaurantId, !link.paused))}
      onDisconnect={() => void run(() => disconnectWhatsApp(restaurantId))} />}
    {error && <p className="notice error" role="alert">{error}</p>}
  </ServiceCard></div></>;
}

function ChatIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
    strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4zM8 9h8M8 12.2h5" /></svg>;
}
