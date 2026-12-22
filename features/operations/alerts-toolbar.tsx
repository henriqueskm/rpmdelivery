import { plural } from "./model";
import { Icon } from "./ui";

export function AlertsToolbar({count,onOpen,onFollow,toRelease=0,enabled,activating,onSound,message,chats,compact=false}:{
  count: number; onOpen: () => void; onFollow: () => void;
  /** Routes waiting for the store to release their pickup. */
  toRelease?: number;
  enabled: boolean; activating: boolean; onSound: () => void; message: string;
  /** Real data: "Conversas" with the couriers, and the messages the store has not read. */
  chats?: { unread: number; onOpen: () => void };
  /** "Mapa inteiro": small buttons, symbol and number only, and no "Acompanhar rotas" (it is a tab there). */
  compact?: boolean;
}) {
  if (compact) return <div className="ops-alert-toolbar" aria-label="Alertas da operação">
    <button className="ops-alert-count" data-pending={count>0} onClick={onOpen} title="Central de ocorrências"
      aria-label={count ? `${plural(count,"ocorrência","ocorrências")} para decidir` : "Sem ocorrências"}>
      <span aria-hidden="true">!</span>{count>0&&<b aria-hidden="true">{count}</b>}
    </button>
    {chats && <button className="ops-chat-open" data-unread={chats.unread>0} onClick={chats.onOpen} title="Conversas"
      aria-label={chats.unread ? `Conversas · ${plural(chats.unread,"mensagem nova","mensagens novas")}` : "Conversas"}>
      <Icon name="chat" />{chats.unread>0&&<span className="ops-tab-count" aria-hidden="true">{chats.unread}</span>}
    </button>}
    <button className="ops-alert-sound" aria-pressed={enabled} disabled={activating} title={enabled ? "Silenciar som" : "Ativar som"}
      aria-label={enabled ? "Silenciar alertas" : "Ativar som de alertas"} onClick={onSound}>
      <span aria-hidden="true">{enabled ? "♪" : "♩"}</span>
    </button>
    {message && <small role="status">{message}</small>}
  </div>;
  return <div className="ops-alert-toolbar" aria-label="Alertas da operação">
    {/* "Ocorrência", not "pendência": a route waiting for release has its own banner and badge. */}
    <button className="ops-alert-count" data-pending={count>0} onClick={onOpen}
      aria-label={count ? `${plural(count,"ocorrência","ocorrências")} para decidir` : undefined}>
      <span aria-hidden="true">!</span> {count ? plural(count,"ocorrência","ocorrências") : "Sem ocorrências"}
    </button>
    <button className="ops-follow-routes" data-release={toRelease>0} onClick={onFollow}
      aria-label={toRelease ? `Acompanhar rotas · ${plural(toRelease,"rota para liberar","rotas para liberar")}` : undefined}>
      {/* Phones: "Rotas", so the four buttons fit on one line. */}
      <span className="ops-label-long">Acompanhar rotas</span><span className="ops-label-short" aria-hidden="true">Rotas</span>
      {toRelease>0&&<span className="ops-tab-count" aria-hidden="true">{toRelease}</span>}
    </button>
    {chats && <button className="ops-chat-open" data-unread={chats.unread>0} onClick={chats.onOpen}
      aria-label={chats.unread ? `Conversas · ${plural(chats.unread,"mensagem nova","mensagens novas")}` : undefined}>
      Conversas{chats.unread>0&&<span className="ops-tab-count" aria-hidden="true">{chats.unread}</span>}
    </button>}
    <button className="ops-alert-sound" aria-pressed={enabled} disabled={activating}
      aria-label={enabled ? "Silenciar alertas" : "Ativar som de alertas"} onClick={onSound}>
      <span aria-hidden="true">{enabled ? "♪" : "♩"}</span> {activating ? "Ativando…" : <>
        <span className="ops-label-long">{enabled ? "Silenciar som" : "Ativar som"}</span>
        <span className="ops-label-short" aria-hidden="true">Som</span></>}
    </button>
    {message && <small role="status">{message}</small>}
  </div>;
}
