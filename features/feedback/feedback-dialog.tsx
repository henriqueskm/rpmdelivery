"use client";

import { useRef, useState, type FormEvent, type RefObject } from "react";
import { FEEDBACK_MAX, sendStoreFeedback, type FeedbackKind } from "@/services/feedback";
import { describeBrowser } from "./browser";
import "./feedback.css";

const HINT: Record<FeedbackKind, string> = {
  ERROR: "Conte o que você estava fazendo e o que apareceu na tela.",
  IDEA: "Conte o que você gostaria que o painel fizesse.",
};

/** What helps to find an error. Nothing about the person. */
const panelContext = () => `Painel · ${describeBrowser(navigator.userAgent)} · tela ${window.innerWidth}×${window.innerHeight}`;

/** "Relatar erro ou sugestão": a message from the store's panel straight to the RPM's own panel. */
export function FeedbackDialog({ dialog, restaurantId }: { dialog: RefObject<HTMLDialogElement | null>; restaurantId: string }) {
  const [kind, setKind] = useState<FeedbackKind>("ERROR");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  // Kept until it is saved: a retry after a lost answer is not a second message.
  const requestId = useRef<string | null>(null);
  const close = () => dialog.current?.close();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (message.trim().length < 3) { setError("Escreva o que aconteceu, com pelo menos 3 letras."); return; }
    setPending(true); setError("");
    requestId.current ??= crypto.randomUUID();
    try {
      await sendStoreFeedback(requestId.current, restaurantId, kind, message, panelContext());
      requestId.current = null;
      setMessage(""); setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível enviar.");
    } finally { setPending(false); }
  }

  return <dialog ref={dialog} className="ops-dialog feedback-dialog" aria-labelledby="feedback-title"
    onClose={() => { setSent(false); setError(""); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    {sent ? <>
      <h2 id="feedback-title">Mensagem enviada</h2>
      <p role="status">A RPM recebeu e vai olhar. Se precisar de mais detalhes, a gente chama no WhatsApp da loja.</p>
      <div className="feedback-actions"><button type="button" className="feedback-send" autoFocus onClick={close}>Fechar</button></div>
    </> : <form onSubmit={submit} noValidate aria-busy={pending}>
      <h2 id="feedback-title">Relatar erro ou sugestão</h2>
      <fieldset disabled={pending}>
        <div className="feedback-kinds" role="radiogroup" aria-label="Tipo da mensagem">
          {([["ERROR", "Erro"], ["IDEA", "Sugestão"]] as const).map(([value, label]) => <label key={value}>
            <input type="radio" name="feedback-kind" checked={kind === value} onChange={() => setKind(value)} />{label}
          </label>)}
        </div>
        <label htmlFor="feedback-message">{HINT[kind]}</label>
        <textarea id="feedback-message" rows={5} maxLength={FEEDBACK_MAX} value={message}
          aria-invalid={!!error} aria-describedby={error ? "feedback-error" : undefined}
          onChange={event => { setMessage(event.target.value); requestId.current = null; }} />
      </fieldset>
      {error && <p id="feedback-error" className="feedback-error" role="alert">{error}</p>}
      <div className="feedback-actions">
        <button type="button" onClick={close}>Cancelar</button>
        <button type="submit" className="feedback-send" disabled={pending}>{pending ? "Enviando…" : "Enviar para a RPM"}</button>
      </div>
    </form>}
  </dialog>;
}
