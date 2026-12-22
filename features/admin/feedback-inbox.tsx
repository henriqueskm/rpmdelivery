"use client";
import { useState } from "react";
import { resolveFeedback } from "@/services/admin";
import type { Notice } from "./admin-page";
import { formatPhone, moment, whatsappLink, type Feedback } from "./stores";

/** "Relatar erro ou sugestão": what the stores and the couriers sent, the open ones first. */
export function FeedbackInbox({ feedback, onDone }: { feedback: Feedback[]; onDone: (notice: Notice) => void }) {
  const [showResolved, setShowResolved] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const open = feedback.filter(item => !item.resolvedAt);
  const shown = showResolved ? feedback.filter(item => item.resolvedAt) : open;

  async function toggle(item: Pick<Feedback, "id" | "resolvedAt">, undoing = false) {
    setPending(item.id); setError("");
    try {
      await resolveFeedback(item.id, !item.resolvedAt);
      // Two messages can look alike under the finger: one tap brings it back.
      onDone({ text: item.resolvedAt ? "Mensagem reaberta." : "Mensagem marcada como resolvida.",
        undo: undoing ? undefined : () => void toggle({ id: item.id, resolvedAt: item.resolvedAt ? null : "agora" }, true) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
    } finally { setPending(null); }
  }

  return <section className="adm-box adm-inbox" aria-labelledby="adm-inbox">
    <div className="adm-box-head">
      <h2 id="adm-inbox" tabIndex={-1}>Erros e sugestões</h2><span className="adm-count">{open.length}</span>
      <button type="button" className="adm-link" aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)}>
        {showResolved ? "Ver abertas" : "Ver resolvidas"}
      </button>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {shown.length === 0 && <p className="adm-empty">{showResolved ? "Nenhuma mensagem resolvida." : "Nenhuma mensagem aberta das lojas ou dos motoboys."}</p>}
    {shown.map(item => {
      const chat = whatsappLink(item.phone);
      const courier = item.origin === "COURIER";
      const from = courier ? `${item.senderName ?? "Motoboy"}, motoboy${item.restaurantName ? ` em ${item.restaurantName}` : ""}`
        : [item.restaurantName ?? "Loja", item.senderName].filter(Boolean).join(", ");
      return <article key={item.id} className="adm-message" aria-label={`${item.kind === "ERROR" ? "Erro" : "Sugestão"} de ${from}`}>
        <div><p className="adm-from"><span className={item.kind === "ERROR" ? "adm-tag error-tag" : "adm-tag"}>{item.kind === "ERROR" ? "Erro" : "Sugestão"}</span>
          <strong>{from}</strong> <time dateTime={item.createdAt}>{moment(item.createdAt)}</time></p>
        <p className="adm-text">{item.message}</p>
        <small>{[formatPhone(item.phone), item.context].filter(Boolean).join(" · ")}</small></div>
        <div className="adm-actions">
          {chat && <a className="adm-button" href={chat} target="_blank" rel="noreferrer" aria-label="Responder no WhatsApp">Responder</a>}
          <button type="button" className="adm-button" disabled={pending === item.id} onClick={() => void toggle(item)}>
            {item.resolvedAt ? "Reabrir" : "Marcar como resolvida"}</button>
        </div>
      </article>;
    })}
  </section>;
}
