"use client";
import { useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { ANOTA_AI_PAGE_ID, ANOTA_AI_PAGE_TOKEN } from "@/lib/integrations/anota-ai";
import { connectAnotaAi } from "@/services/anota-ai";
import type { ProviderCardProps } from "../providers/types";
import "./anota-ai.css";

/**
 * Not linked: the store's "ID da loja" and "Chave de integração" from its Anota AI admin. Anota AI
 * then sends the store's orders here. The key is hidden while typed and never shown again.
 */
export function AnotaAiConnect({ restaurantId, link, reload }: ProviderCardProps) {
  const [pageId, setPageId] = useState(link?.externalAccountId ?? "");
  const [pageToken, setPageToken] = useState("");
  const [finalize, setFinalize] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idValid = ANOTA_AI_PAGE_ID.test(pageId.trim());
  const keyValid = ANOTA_AI_PAGE_TOKEN.test(pageToken.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!idValid || !keyValid || pending) return;
    setPending(true); setError(null);
    try { await connectAnotaAi(restaurantId, { pageId, pageToken, finalize }); setPageToken(""); reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível ligar o Anota AI."); }
    finally { setPending(false); }
  }

  return <form className="anota-connect" onSubmit={submit} aria-busy={pending} aria-label="Ligar o Anota AI">
    <ol className="anota-steps">
      <li>No painel do Anota AI, abra Configuração Geral → Integrações.</li>
      <li>Copie o ID da loja e a Chave de integração e cole abaixo.</li>
    </ol>
    <FormField label="ID da loja" id="anota-ai-page-id" name="pageId" autoComplete="off" spellCheck={false}
      value={pageId} maxLength={64} disabled={pending} aria-invalid={pageId !== "" && !idValid}
      onChange={event => { setPageId(event.target.value); setError(null); }} />
    <FormField label="Chave de integração" id="anota-ai-page-token" name="pageToken" type="password" autoComplete="off"
      spellCheck={false} value={pageToken} maxLength={4096} disabled={pending} aria-invalid={pageToken !== "" && !keyValid}
      hint="Ela vai só para o Anota AI e não fica guardada aqui."
      onChange={event => { setPageToken(event.target.value); setError(null); }} />
    <label className="anota-check">
      <input type="checkbox" checked={finalize} disabled={pending} aria-describedby="anota-ai-finalize-help"
        onChange={event => setFinalize(event.currentTarget.checked)} />
      Marcar como finalizado no Anota AI quando o motoboy entregar
    </label>
    <p id="anota-ai-finalize-help" className="integration-detail">Desmarque se outro sistema da loja (um PDV ligado ao Anota AI) já finaliza os pedidos.</p>
    <div className="invite-actions">
      <button className="button primary" type="submit" disabled={!idValid || !keyValid || pending}>{pending ? "Ligando…" : "Ligar o Anota AI"}</button>
    </div>
    {error && <p className="notice error invite-message" role="alert">{error}</p>}
  </form>;
}

/** Linked: the store's id there and what goes back. To change either, Desligar and link again. */
export function AnotaAiDetails({ link }: ProviderCardProps) {
  const finalize = link?.settings?.statusSync !== false;
  return <div className="integration-details">
    <p className="integration-detail">ID da loja no Anota AI: <code className="anota-code">{link?.externalAccountId}</code></p>
    <p className="integration-detail">Os pedidos de entrega entram aqui quando a loja aceita no Anota AI. {finalize
      ? "Quando o motoboy entrega, o pedido vira Finalizado no Anota AI."
      : "O RpmDelivery não finaliza os pedidos no Anota AI: o sistema da loja faz isso."} Não lance à mão os cupons do Anota AI que a impressora capturar.</p>
  </div>;
}
