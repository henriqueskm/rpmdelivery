"use client";
import { useState } from "react";
import { startCardapioWebConnection } from "@/services/cardapio-web";
import type { ProviderCardProps } from "../providers/types";
import { ReturnMessage, useCardapioWebReturn } from "./return-notice";

/**
 * Not connected: "Conectar ao Cardápio Web" takes the owner to Cardápio Web, where the store's
 * owner there authorizes the RpmDelivery app; Cardápio Web sends them back to this page.
 */
export function CardapioWebConnect({ restaurantId, reload }: ProviderCardProps) {
  const notice = useCardapioWebReturn(reload);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function connect() {
    setPending(true); setError("");
    try { window.location.assign(await startCardapioWebConnection(restaurantId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível abrir o Cardápio Web agora."); setPending(false); }
  }

  return <div className="integration-connect">
    <ReturnMessage notice={notice} />
    <p className="integration-detail">Você entra no Cardápio Web com a conta do proprietário da loja e autoriza o RpmDelivery. Depois volta para cá.</p>
    <div className="invite-actions">
      <button type="button" className="button" disabled={pending} onClick={connect}>
        {pending ? "Abrindo o Cardápio Web…" : "Conectar ao Cardápio Web"}
      </button>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
  </div>;
}
