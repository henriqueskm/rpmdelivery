"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { WorkspaceStatus } from "@/components/workspace-status";
import { useWorkspace } from "@/hooks/use-workspace";
import { attentionText, linkOf, type StoreIntegrations } from "@/lib/integrations/store-integrations";
import { loadStoreIntegrations } from "@/services/integrations";
import { IfoodCard } from "./ifood-card";
import { IntegrationCard } from "./integration-card";
import { PROVIDERS } from "./providers";
import { WhatsAppCard } from "./whatsapp/whatsapp-card";
import "@/features/invitations/invitations.css";
import "./integrations.css";

/** "Integrações": the systems the store's orders come from, one card each. */
export function IntegrationsPage() {
  const { state, retry } = useWorkspace("dashboard");
  const restaurantId = state.status === "ready" ? state.restaurant?.id : undefined;
  const [data, setData] = useState<StoreIntegrations | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion(current => current + 1), []);

  useEffect(() => {
    if (!restaurantId) return;
    let active = true;
    loadStoreIntegrations(restaurantId).then(
      loaded => { if (active) { setData(loaded); setError(""); } },
      cause => { if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as integrações."); });
    return () => { active = false; };
  }, [restaurantId, version]);

  if (state.status !== "ready" || !state.restaurant)
    return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} />;

  return <main className="invite-page integrations-page">
    <header className="invite-header"><Brand href="/dashboard" /><nav><Link href="/dashboard">Voltar à operação</Link><span>{state.restaurant.name}</span></nav></header>
    <h1>Integrações</h1>
    <p>Ligue os sistemas onde a loja recebe pedidos: eles entram sozinhos em Aguardando despacho, e o andamento da entrega volta para o sistema. A impressora continua funcionando para o que não estiver ligado aqui.</p>
    {error && <div className="notice error invite-section" role="alert">
      {error} <button type="button" className="text-button" onClick={reload}>Tentar de novo</button>
    </div>}
    {!data && !error && <p role="status">Carregando as integrações…</p>}
    {data && data.attention.length > 0 && <div className="notice integration-attention" role="alert">
      <ul>{data.attention.map(item => <li key={item.id}>{attentionText(item)}</li>)}</ul>
    </div>}
    {data && !data.canManage && <p className="notice" role="note">Somente o dono ou um gerente da loja liga, pausa ou desliga integrações.</p>}
    <div className="integrations-list"><WhatsAppCard restaurantId={state.restaurant.id} /></div>
    {data && <div className="integrations-list">
      <IfoodCard ifood={data.ifood} />
      {PROVIDERS.map(definition => <IntegrationCard key={definition.provider} definition={definition}
        link={linkOf(data, definition.provider)} restaurantId={state.restaurant!.id} canManage={data.canManage} reload={reload} />)}
    </div>}
  </main>;
}
