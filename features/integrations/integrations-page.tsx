"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { HelpTitle } from "@/components/help";
import { CardsSkeleton, WorkspaceStatus } from "@/components/workspace-status";
import { useWorkspace } from "@/hooks/use-workspace";
import { attentionText, linkOf, type StoreIntegrations } from "@/lib/integrations/store-integrations";
import { loadStoreIntegrations } from "@/services/integrations";
import { IfoodCard } from "./ifood-card";
import { IntegrationCard } from "./integration-card";
import { PROVIDERS } from "./providers";
import { WhatsAppCard } from "./whatsapp/whatsapp-card";
import "@/features/invitations/invitations.css";
import "@/components/settings-list.css";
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

  return <main className="invite-page store-screen">
    <header className="invite-header"><Brand href="/dashboard" /><nav><Link href="/dashboard">Voltar à operação</Link><span>{state.restaurant.name}</span></nav></header>
    <HelpTitle level="h1" title="Integrações"
      help="Ligue os sistemas onde a loja recebe pedidos: eles entram sozinhos em Aguardando despacho, e o andamento da entrega volta para o sistema. A impressora continua funcionando para o que não estiver ligado aqui." />
    {error && <div className="notice error" role="alert">
      {error} <button type="button" className="text-button" onClick={reload}>Tentar de novo</button>
    </div>}
    {data && data.attention.length > 0 && <div className="notice error integration-attention" role="alert">
      <ul>{data.attention.map(item => <li key={item.id}>{attentionText(item)}</li>)}</ul>
    </div>}
    {data && !data.canManage && <p className="notice store-read-only" role="note">Somente o dono ou um gerente da loja liga, pausa ou desliga integrações.</p>}
    {!data && !error && <CardsSkeleton label="Carregando as integrações…" />}
    {data && <><h2 className="group-title">Pedidos</h2><div className="setting-list">
      <IfoodCard ifood={data.ifood} />
      {PROVIDERS.map(definition => <IntegrationCard key={definition.provider} definition={definition}
        link={linkOf(data, definition.provider)} restaurantId={state.restaurant!.id} canManage={data.canManage} reload={reload} />)}
    </div></>}
    <WhatsAppCard restaurantId={state.restaurant.id} />
  </main>;
}
