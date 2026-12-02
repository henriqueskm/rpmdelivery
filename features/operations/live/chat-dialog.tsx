"use client";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { MAX_CHAT_LENGTH, STORE_QUICK_REPLIES, TICK_LABEL, chatTime, type Conversation, type Tick } from "./chat";
import type { ShiftChats } from "./use-shift-chats";

function TickMark({ tick }: { tick: Tick }) {
  if (tick === "pending") return <span className="ops-chat-tick is-pending" role="img" aria-label={TICK_LABEL.pending}>
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 4.6V8l2.3 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
  </span>;
  if (tick === "failed") return <span className="ops-chat-tick is-failed" role="img" aria-label={TICK_LABEL.failed}>!</span>;
  return <span className={`ops-chat-tick ${tick === "read" ? "is-read" : ""}`} role="img" aria-label={TICK_LABEL[tick]}>
    {tick === "read" ? "✓✓" : "✓"}
  </span>;
}

/** The quick replies and the message box. Enter sends; Shift+Enter breaks the line. */
function Compose({ name, onSend }: { name: string; onSend: (text: string) => void }) {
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
  return <form className="ops-chat-form" onSubmit={submit} aria-label={`Escrever para ${name}`}>
    <div className="ops-chat-quick" role="group" aria-label="Respostas rápidas">
      {STORE_QUICK_REPLIES.map(reply => <button key={reply} type="button" onClick={() => onSend(reply)}>{reply}</button>)}
    </div>
    <div className="ops-chat-compose">
      <textarea aria-label="Mensagem" rows={2} maxLength={MAX_CHAT_LENGTH} value={draft} placeholder="Escreva uma mensagem"
        onChange={event => setDraft(event.target.value)} onKeyDown={onKey} />
      <button type="submit" className="ops-primary" disabled={!draft.trim()}>Enviar</button>
    </div>
  </form>;
}

/**
 * "Conversas": the side panel with the day's conversations and, inside one, the messages with the
 * courier. Opened from the top bar or from "Conversar" on a courier.
 */
export function ChatDialog({ chat, list }: { chat: ShiftChats; list: Conversation[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const messages = useRef<HTMLOListElement>(null);
  const { screen } = chat;
  const shiftId = screen?.kind === "chat" ? screen.shiftId : null;
  const entry = list.find(item => item.shiftId === shiftId);
  const name = chat.view?.courierName ?? entry?.name ?? "Motoboy";
  const open = chat.view ? chat.view.open : entry?.open ?? true;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (screen && !node.open) node.showModal();
    if (!screen && node.open) node.close();
  }, [screen]);

  // New messages scroll into view.
  useEffect(() => {
    const node = messages.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chat.lines.length, shiftId]);

  const outside = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) chat.close(); };

  return <dialog ref={dialog} className="ops-chat" aria-labelledby="ops-chat-title" onClose={chat.close} onClick={outside}>
    <div className="ops-chat-panel">
      {screen?.kind === "chat" ? <>
        <header className="ops-chat-head">
          <button type="button" className="ops-chat-back" onClick={chat.openList} aria-label="Voltar para as conversas">‹</button>
          <h2 id="ops-chat-title" dir="auto">{name}</h2>
          <button type="button" className="ops-chat-close" onClick={chat.close} aria-label="Fechar conversas">×</button>
        </header>
        {!open && <p className="ops-chat-ended" role="note">Turno encerrado. A conversa fica para leitura até o Fechar o dia.</p>}
        {chat.loadFailed && <p className="ops-chat-ended" role="alert">Sem conexão agora. A conversa atualiza sozinha quando voltar.</p>}
        <ol ref={messages} className="ops-chat-messages" aria-label={`Mensagens com ${name}`} aria-live="polite" tabIndex={0}>
          {!chat.lines.length && <li className="ops-chat-empty">{chat.view || chat.loadFailed ? "Nenhuma mensagem ainda." : "Carregando…"}</li>}
          {chat.lines.map(line => <li key={line.key} className={`ops-chat-message ${line.mine ? "is-mine" : ""}`}>
            <span className="ops-visually-hidden">{line.mine ? "Você:" : `${name}:`}</span>
            <p dir="auto">{line.body}</p>
            <span className="ops-chat-meta"><time>{chatTime(line.at)}</time>{line.tick && <TickMark tick={line.tick} />}</span>
            {line.failed && <span className="ops-chat-failed" role="alert">
              {line.failed}{" "}
              <button type="button" onClick={() => chat.retry(line.key)}>Tentar de novo</button>
              <button type="button" onClick={() => chat.discard(line.key)}>Descartar</button>
            </span>}
          </li>)}
        </ol>
        {/* A new conversation starts with an empty box. */}
        {open && <Compose key={shiftId} name={name} onSend={chat.send} />}
      </> : <>
        <header className="ops-chat-head">
          <h2 id="ops-chat-title">Conversas</h2>
          <button type="button" className="ops-chat-close" onClick={chat.close} aria-label="Fechar conversas">×</button>
        </header>
        <p className="ops-chat-hint">Com os motoboys do turno. As conversas são apagadas no Fechar o dia.</p>
        {!list.length
          ? <p className="ops-chat-empty">Nenhum motoboy no turno e nenhuma conversa hoje.</p>
          : <ul className="ops-chat-list">
            {list.map(item => <li key={item.shiftId}>
              <button type="button" onClick={() => chat.open(item.shiftId)}
                aria-label={`${item.name}${item.unread ? `, ${item.unread === 1 ? "1 mensagem nova" : `${item.unread} mensagens novas`}` : ""}${item.open ? "" : ", turno encerrado"}`}>
                <span className="ops-chat-list-top">
                  <strong dir="auto">{item.name}</strong>
                  {item.last && <time>{chatTime(item.last.at)}</time>}
                </span>
                <span className="ops-chat-list-bottom">
                  <span className="ops-chat-preview" dir="auto">
                    {item.last ? `${item.last.from === "STORE" ? "Você: " : ""}${item.last.body}` : "Começar conversa"}
                  </span>
                  {!item.open && <span className="ops-chat-tag">Turno encerrado</span>}
                  {item.unread > 0 && <span className="ops-chat-badge" aria-hidden="true">{item.unread}</span>}
                </span>
              </button>
            </li>)}
          </ul>}
        {chat.waiting > 0 && <p className="ops-chat-hint" role="status">
          {chat.waiting === 1 ? "1 mensagem esperando a internet." : `${chat.waiting} mensagens esperando a internet.`}
        </p>}
      </>}
    </div>
  </dialog>;
}
