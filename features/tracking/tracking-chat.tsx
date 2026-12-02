"use client";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import {
  CUSTOMER_QUICK_REPLIES, MAX_CHAT_LENGTH, TICK_LABEL, chatButtonLabel, chatTime, type Tick, type TrackingChatSummary,
} from "@/lib/tracking/chat";
import { useTrackingChat } from "./use-tracking-chat";

function TickMark({ tick }: { tick: Tick }) {
  if (tick === "pending") return <span className="tchat-tick is-pending" role="img" aria-label={TICK_LABEL.pending}>
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 4.6V8l2.3 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
  </span>;
  if (tick === "failed") return <span className="tchat-tick is-failed" role="img" aria-label={TICK_LABEL.failed}>!</span>;
  return <span className={`tchat-tick ${tick === "read" ? "is-read" : ""}`} role="img" aria-label={TICK_LABEL[tick]}>
    {tick === "read" ? "✓✓" : "✓"}
  </span>;
}

function Balloon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>;
}

/** The quick replies and the message box. Enter sends; Shift+Enter breaks the line. */
function Compose({ onSend }: { onSend: (text: string) => void }) {
  const [draft, setDraft] = useState("");
  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!draft.trim()) return;
    onSend(draft.slice(0, MAX_CHAT_LENGTH));
    setDraft("");
  }
  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
  }
  return <form className="tchat-form" onSubmit={submit} aria-label="Escrever para o entregador">
    <div className="tchat-quick" role="group" aria-label="Respostas rápidas">
      {CUSTOMER_QUICK_REPLIES.map(reply => <button key={reply} type="button" onClick={() => onSend(reply)}>{reply}</button>)}
    </div>
    <div className="tchat-compose">
      <textarea aria-label="Mensagem" rows={1} maxLength={MAX_CHAT_LENGTH} value={draft} placeholder="Escreva para o entregador"
        enterKeyHint="send" onChange={event => setDraft(event.target.value)} onKeyDown={onKey} />
      <button type="submit" className="button primary" disabled={!draft.trim()}>Enviar</button>
    </div>
  </form>;
}

/**
 * "Conversar com o entregador" on the tracking page: the button with what is new and, on tap, the
 * conversation in a full-screen window.
 */
export function TrackingChat({ token, summary }: { token: string; summary: TrackingChatSummary }) {
  // A page opened with something new (the notification was tapped) shows the conversation at once.
  const [open, setOpen] = useState(() => summary.unread > 0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const chat = useTrackingChat(token, open);
  const name = chat.chat?.courierName ?? summary.courierName;
  const writable = chat.chat ? chat.chat.open : summary.open;
  const unread = open ? 0 : summary.unread;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  // New messages scroll into view.
  useEffect(() => {
    const node = list.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chat.lines.length, open]);

  const outside = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) setOpen(false); };
  const who = name === "Entregador" ? "o entregador" : name;

  return <>
    <button type="button" className="tracking-chat-open" data-unread={unread > 0} onClick={() => setOpen(true)}
      aria-label={chatButtonLabel(name, unread)}>
      <Balloon />
      <span className="tracking-chat-open-text">
        <strong>{summary.open ? `Conversar com ${who}` : `Conversa com ${who}`}</strong>
        <span>{summary.open ? "Combine a entrega por mensagem" : "A entrega terminou. Só leitura."}</span>
      </span>
      {unread > 0 && <span className="tracking-chat-badge" aria-hidden="true">{unread}</span>}
    </button>
    <dialog ref={dialog} className="tchat" aria-labelledby="tchat-title" onClose={() => setOpen(false)} onClick={outside}>
      <div className="tchat-panel">
        <header className="tchat-head">
          <div>
            <h2 id="tchat-title" dir="auto" tabIndex={-1} autoFocus>{name}</h2>
            <span className="tchat-sub">Entregador{chat.chat?.storeName ? ` de ${chat.chat.storeName}` : ""}</span>
          </div>
          <button type="button" className="tchat-close" onClick={() => setOpen(false)} aria-label="Fechar conversa">×</button>
        </header>
        {writable
          ? <p className="tchat-note">O entregador responde quando puder parar com segurança.</p>
          : <p className="tchat-note" role="note">A entrega terminou. A conversa fica aqui só para leitura.</p>}
        {chat.loadFailed && <p className="tchat-note is-alert" role="alert">Sem conexão agora. A conversa atualiza sozinha quando voltar.</p>}
        <ol ref={list} className="tchat-messages" aria-label={`Mensagens com ${name}`} aria-live="polite" tabIndex={0}>
          {!chat.lines.length && <li className="tchat-empty">{chat.chat || chat.loadFailed ? "Nenhuma mensagem ainda." : "Carregando…"}</li>}
          {chat.lines.map(line => <li key={line.key} className={`tchat-message ${line.mine ? "is-mine" : ""}`}>
            <span className="tracking-sr-only">{line.mine ? "Você:" : `${name}:`}</span>
            <p dir="auto">{line.body}</p>
            <span className="tchat-meta"><time>{chatTime(line.at)}</time>{line.tick && <TickMark tick={line.tick} />}</span>
            {line.failed && <span className="tchat-failed" role="alert">
              {line.failed}{" "}
              <button type="button" onClick={() => chat.retry(line.key)}>Tentar de novo</button>
              <button type="button" onClick={() => chat.discard(line.key)}>Descartar</button>
            </span>}
          </li>)}
        </ol>
        {writable && <Compose onSend={chat.send} />}
      </div>
    </dialog>
  </>;
}
