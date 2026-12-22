import type { StoreAction } from "./store-dialog";
import { formatPhone, moment, whatsappLink, type AdminStore } from "./stores";

/** The stores waiting, the oldest first, with what helps to tell a real one. */
export function StoreQueue({ stores, onAction }: { stores: AdminStore[]; onAction: (action: StoreAction) => void }) {
  const waiting = stores.filter(store => store.status === "PENDING").reverse();
  return <section className={waiting.length ? "adm-box adm-waiting" : "adm-box"} aria-labelledby="adm-queue">
    <div className="adm-box-head"><h2 id="adm-queue" tabIndex={-1}>Esperando sua aprovação</h2><span className="adm-count">{waiting.length}</span></div>
    {waiting.length === 0 && <p className="adm-empty">Nenhuma loja esperando.</p>}
    {waiting.map(store => {
      const chat = whatsappLink(store.phone);
      return <article key={store.id} className="adm-request" aria-label={store.name}>
        <div>
          <h3>{store.name}</h3>
          <p>{store.address}</p>
          <p>{[store.ownerName, formatPhone(store.phone) ?? "sem celular", store.ownerEmail].filter(Boolean).join(", ")}</p>
          <ul>
            <li>Cadastrou em {moment(store.createdAt)}</li>
            <li className={store.emailConfirmed ? "good" : "bad"}>{store.emailConfirmed ? "E-mail confirmado" : "E-mail não confirmado"}</li>
            {store.samePhone && <li className="bad">Mesmo celular da loja {store.samePhone}</li>}
          </ul>
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-button go" onClick={() => onAction({ kind: "approve", storeId: store.id })}>Aprovar</button>
          {chat && <a className="adm-button" href={chat} target="_blank" rel="noreferrer">WhatsApp</a>}
          <button type="button" className="adm-button danger" onClick={() => onAction({ kind: "refuse", storeId: store.id })}>Recusar</button>
        </div>
      </article>;
    })}
  </section>;
}
