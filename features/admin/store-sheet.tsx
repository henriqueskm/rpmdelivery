"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveNote } from "@/services/admin";
import { DayBars } from "./day-bars";
import type { StoreAction } from "./store-dialog";
import { Fee, StatusPill } from "./store-list";
import { COST_PER_DELIVERY_CENTS, PROVIDERS, dropPercent, formatPhone, lastUse, logText, moment, money, orderSources,
  whatsappLink, whole, type AdminStore } from "./stores";

function compared(store: AdminStore) {
  if (!store.previous30) return "";
  const change = Math.round((store.last30 / store.previous30 - 1) * 100);
  return change === 0 ? ", igual aos 30 anteriores" : `, ${Math.abs(change)}% ${change < 0 ? "menos" : "mais"} que nos 30 anteriores`;
}

/** Everything about one store, over the list. */
export function StoreSheet({ store, today, now, notice, onAction, onClose, onSaved }: {
  store: AdminStore; today: string; now: string; notice: ReactNode; onAction: (action: StoreAction) => void; onClose: () => void; onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState(store.note);
  const [saved, setSaved] = useState(store.note);
  const [noteState, setNoteState] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const act = (kind: StoreAction["kind"]) => onAction({ kind, storeId: store.id });
  const chat = whatsappLink(store.phone);

  async function save() {
    setNoteState({ text: "Salvando…" });
    try { await saveNote(store.id, note); setSaved(note); setNoteState({ text: "Anotação salva." }); onSaved(); return true; }
    catch (cause) { setNoteState({ text: cause instanceof Error ? cause.message : "Não foi possível salvar.", error: true }); return false; }
  }
  // Closing saves the note first; when it cannot be saved, the sheet stays open with the text.
  async function close() { if (note === saved || await save()) dialog.current?.close(); }

  return <dialog ref={dialog} className="adm-sheet" aria-labelledby="adm-sheet-title" onClose={onClose}
    onCancel={event => { if (event.target === event.currentTarget && note !== saved) { event.preventDefault(); void close(); } }}
    onClick={event => { if (event.target === event.currentTarget) void close(); }}>
    <header>
      <div><h2 id="adm-sheet-title" tabIndex={-1}>{store.name}</h2><StatusPill store={store} today={today} /></div>
      <button type="button" aria-label="Fechar" onClick={() => void close()}>×</button>
    </header>
    {notice}
    {store.integrations.filter(link => link.errorAt).map(link => <p key={link.provider} className="adm-sheet-error">
      {PROVIDERS[link.provider] ?? link.provider} com erro desde {moment(link.errorAt!)}</p>)}
    <section>
      <h3>{whole(store.last30)} entregas em 30 dias{compared(store)}</h3>
      <DayBars days={store.days} low={dropPercent(store) > 0} />
      <p className="adm-hint">Últimos 14 dias, hoje à direita. Último uso: {lastUse(store, now)}.</p>
    </section>
    <section>
      <h3>Dinheiro</h3>
      <dl><div><dt>Mensalidade</dt><dd><Fee store={store} today={today} /></dd></div>
        <div><dt>Custo estimado em 30 dias</dt><dd>{money(store.last30 * COST_PER_DELIVERY_CENTS)}</dd></div></dl>
      <div className="adm-actions">
        {store.dueOn && <button type="button" className="adm-button" onClick={() => act("paid")}>Marcar como paga</button>}
        <button type="button" className="adm-button" onClick={() => act("billing")}>Mudar cobrança</button>
      </div>
    </section>
    <section>
      <h3>Contato e uso</h3>
      <dl>
        <div><dt>Responsável</dt><dd>{store.ownerName ?? "Sem dono ativo"}</dd></div>
        <div><dt>Celular</dt><dd>{formatPhone(store.phone) ?? "Não informado"}</dd></div>
        <div><dt>E-mail</dt><dd>{store.ownerEmail ?? "Não informado"}</dd></div>
        <div><dt>Cadastro</dt><dd>{moment(store.createdAt)}</dd></div>
        <div><dt>Motoboys</dt><dd>{store.couriers}</dd></div>
        <div><dt>Pedidos entram por</dt><dd>{orderSources(store).join(", ") || "Nenhum ainda"}</dd></div>
        <div className="wide"><dt>Endereço</dt><dd>{store.address}</dd></div>
      </dl>
    </section>
    <section>
      <h3><label htmlFor="adm-note">Suas anotações, só você vê</label></h3>
      <textarea id="adm-note" rows={3} maxLength={2000} value={note} onChange={event => { setNote(event.target.value); setNoteState(null); }} />
      <div className="adm-actions">
        <button type="button" className="adm-button" disabled={note === saved} onClick={() => void save()}>Salvar anotação</button>
        <span role="status" className={noteState?.error ? "bad" : "adm-hint"}>{noteState?.text}</span>
      </div>
    </section>
    {store.log.length > 0 && <section>
      <h3>Histórico</h3>
      <ul>{store.log.map(entry => <li key={`${entry.at}-${entry.action}`}><time dateTime={entry.at}>{moment(entry.at)}</time><span>{logText(entry)}</span></li>)}</ul>
    </section>}
    <section className="adm-actions">
      {chat && <a className="adm-button" href={chat} target="_blank" rel="noreferrer">Chamar no WhatsApp</a>}
      {store.status === "ACTIVE" && <button type="button" className="adm-button danger" onClick={() => act("suspend")}>Suspender loja</button>}
      {store.status === "SUSPENDED" && <button type="button" className="adm-button go" onClick={() => act("reactivate")}>Reativar loja</button>}
      {store.status === "REFUSED" && <button type="button" className="adm-button go" onClick={() => act("approve")}>Aprovar agora</button>}
    </section>
  </dialog>;
}
