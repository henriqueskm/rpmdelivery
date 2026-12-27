"use client";
import { useCallback, useState } from "react";
import { cardState, type IntegrationProvider, type StoreIntegration } from "@/lib/integrations/store-integrations";
import { disconnectIntegration, setIntegrationPaused } from "@/services/integrations";
import type { ProviderDefinition } from "./providers/types";
import { ServiceActions, ServiceCard } from "./service-card";

/**
 * One system's card: closed, its name and how it is; open, what it does, the system's own piece (connect
 * or details) and, for an owner or manager of a connected store, Pausar / Ligar de novo and Desligar.
 */
export function IntegrationCard({ definition, link, restaurantId, canManage, reload }: {
  definition: ProviderDefinition;
  link: StoreIntegration | null;
  restaurantId: string;
  canManage: boolean;
  reload: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [attention, setAttention] = useState(false);
  const callAttention = useCallback(() => setAttention(true), []);
  const state = cardState(link, definition.available);
  const connected = link?.status === "ACTIVE" || link?.status === "PAUSED";
  const { Connect, Details } = definition;
  const props = { restaurantId, link, canManage, reload, callAttention };

  async function run(change: (provider: IntegrationProvider) => Promise<void>) {
    setPending(true); setMessage(null);
    try { await change(definition.provider); reload(); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : "Não foi possível mudar a integração."); }
    finally { setPending(false); }
  }

  return <ServiceCard id={`integration-${definition.provider.toLowerCase()}`} name={definition.name} mark={definition.mark} state={state}
    busy={pending} needsAction={attention || (canManage && link?.status === "PENDING")}>
    {(definition.available || link) && <>
      <p>{definition.summary}</p>
      {link?.externalAccountName && connected && <p className="service-fact">Conta: <strong>{link.externalAccountName}</strong></p>}
      {connected && Details && <Details {...props} />}
      {!connected && definition.available && canManage && Connect && <Connect {...props} />}
      {connected && canManage && <ServiceActions name={definition.name} paused={link.status === "PAUSED"} pending={pending}
        warning="Os pedidos param de entrar e o acesso salvo é apagado. Os pedidos que já entraram continuam."
        onPause={() => void run(provider => setIntegrationPaused(restaurantId, provider, link.status === "ACTIVE"))}
        onDisconnect={() => void run(provider => disconnectIntegration(restaurantId, provider))} />}
      {message && <p className="notice error" role="alert">{message}</p>}
    </>}
  </ServiceCard>;
}
