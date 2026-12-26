"use client";
import { useCallback, useEffect, useState } from "react";
import { shownPhone, whatsAppCardState, type StoreWhatsApp } from "@/lib/whatsapp/store-whatsapp";
import { disconnectWhatsApp, loadStoreWhatsApp, readWhatsAppNow, setWhatsAppPaused } from "@/services/store-whatsapp";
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
  const [confirming, setConfirming] = useState(false);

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
    try { await change(); setConfirming(false); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível mudar o WhatsApp da loja."); }
    finally { setPending(false); }
  }

  if (!data) return error ? <p className="notice error" role="alert">{error}</p> : null;
  const { link, canManage } = data;
  const state = whatsAppCardState(data);
  const linked = !!link?.connectedAt;
  const phone = shownPhone(link?.phone ?? null);

  return <section className="invite-card integration-card" aria-labelledby="integration-whatsapp" aria-busy={pending}>
    <div className="integration-head">
      <h2 id="integration-whatsapp">WhatsApp da loja</h2>
      <span className="integration-badge" data-tone={state.tone}>{state.label}</span>
    </div>
    <p>O cliente recebe dois avisos do número da loja: quando o pedido sai para entrega, com o link de acompanhamento, e quando o motoboy está chegando.</p>
    {linked && phone && <p className="integration-account">Número: {phone}{link.profileName ? ` · ${link.profileName}` : ""}</p>}
    {state.detail && <p className="integration-detail" role="status">{state.detail}</p>}
    {canManage && (!linked || link.status === "DISCONNECTED") && !confirming &&
      <WhatsAppConnect restaurantId={restaurantId} again={linked} onConnected={connected} />}
    {!linked && canManage && <p className="integration-detail">O WhatsApp continua funcionando normal no celular. A ligação não é a oficial da Meta: existe o risco de o WhatsApp bloquear o número. Para diminuir esse risco, só saem esses dois avisos, para quem acabou de pedir. Quem faz a ligação é a Orkesio, que passa a receber as conversas do número como um aparelho conectado.</p>}
    {!linked && !canManage && <p className="notice" role="note">Somente o dono ou um gerente da loja liga o WhatsApp.</p>}
    {linked && canManage && !confirming && <div className="invite-actions">
      {link.status !== "DISCONNECTED" && <button type="button" className="button invite-secondary" disabled={pending}
        onClick={() => run(() => setWhatsAppPaused(restaurantId, !link.paused))}>{link.paused ? "Ligar de novo" : "Pausar"}</button>}
      <button type="button" className="text-button" disabled={pending} onClick={() => setConfirming(true)}>Desligar</button>
    </div>}
    {linked && canManage && confirming && <div className="integration-confirm" role="group" aria-label="Desligar o WhatsApp da loja">
      <p>Desligar o WhatsApp da loja? Os clientes param de receber os avisos, e o RpmDelivery sai dos aparelhos conectados do celular.</p>
      <div className="invite-actions">
        <button type="button" className="button invite-secondary" disabled={pending} onClick={() => setConfirming(false)}>Cancelar</button>
        <button type="button" className="button integration-danger" disabled={pending}
          onClick={() => run(() => disconnectWhatsApp(restaurantId))}>{pending ? "Desligando…" : "Sim, desligar"}</button>
      </div>
    </div>}
    {error && <p className="notice error invite-message" role="alert">{error}</p>}
  </section>;
}
