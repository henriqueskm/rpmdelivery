"use client";
import { useState } from "react";
import { cardState, type IntegrationProvider, type StoreIntegration } from "@/lib/integrations/store-integrations";
import { disconnectIntegration, setIntegrationPaused } from "@/services/integrations";
import type { ProviderDefinition } from "./providers/types";

/**
 * One system's card: name, status badge, what it does, the system's own piece (connect or details)
 * and, for an owner or manager of a connected store, Pausar / Ligar de novo and Desligar (asked first).
 */
export function IntegrationCard({ definition, link, restaurantId, canManage, reload }: {
  definition: ProviderDefinition;
  link: StoreIntegration | null;
  restaurantId: string;
  canManage: boolean;
  reload: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const state = cardState(link, definition.available);
  const titleId = `integration-${definition.provider.toLowerCase()}`;
  const connected = link?.status === "ACTIVE" || link?.status === "PAUSED";
  const { Connect, Details } = definition;
  const props = { restaurantId, link, canManage, reload };

  async function run(change: (provider: IntegrationProvider) => Promise<void>) {
    setPending(true); setMessage(null);
    try { await change(definition.provider); setConfirming(false); reload(); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : "Não foi possível mudar a integração."); }
    finally { setPending(false); }
  }

  return <section className="invite-card integration-card" aria-labelledby={titleId} aria-busy={pending}>
    <div className="integration-head">
      <h2 id={titleId}>{definition.name}</h2>
      <span className="integration-badge" data-tone={state.tone}>{state.label}</span>
    </div>
    <p>{definition.summary}</p>
    {link?.externalAccountName && connected && <p className="integration-account">Conta: {link.externalAccountName}</p>}
    {state.detail && <p className="integration-detail" role="status">{state.detail}</p>}
    {connected && Details && <Details {...props} />}
    {!connected && definition.available && canManage && Connect && <Connect {...props} />}
    {!connected && definition.available && !canManage && <p className="notice" role="note">Somente o dono ou um gerente da loja liga integrações.</p>}
    {connected && canManage && !confirming && <div className="invite-actions">
      <button type="button" className="button invite-secondary" disabled={pending}
        onClick={() => run(provider => setIntegrationPaused(restaurantId, provider, link?.status === "ACTIVE"))}>
        {link?.status === "ACTIVE" ? "Pausar" : "Ligar de novo"}
      </button>
      <button type="button" className="text-button" disabled={pending} onClick={() => setConfirming(true)}>Desligar</button>
    </div>}
    {connected && canManage && confirming && <div className="integration-confirm" role="group" aria-label={`Desligar ${definition.name}`}>
      <p>Desligar o {definition.name}? Os pedidos param de entrar e o acesso salvo é apagado. Os pedidos que já entraram continuam.</p>
      <div className="invite-actions">
        <button type="button" className="button invite-secondary" disabled={pending} onClick={() => setConfirming(false)}>Cancelar</button>
        <button type="button" className="button integration-danger" disabled={pending}
          onClick={() => run(provider => disconnectIntegration(restaurantId, provider))}>Sim, desligar</button>
      </div>
    </div>}
    {message && <p className="notice error invite-message" role="alert">{message}</p>}
  </section>;
}
