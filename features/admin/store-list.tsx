"use client";
import { useState } from "react";
import { DayBars } from "./day-bars";
import { FILTERS, dropPercent, lastUse, money, orderSources, searchStores, shortDay, statusLabel, storePlace, whole,
  type AdminStore, type StoreFilter } from "./stores";

export function StatusPill({ store, today }: { store: AdminStore; today: string }) {
  const tone = store.status === "ACTIVE" ? (store.trialEndsOn ? "trial" : "active") : store.status.toLowerCase();
  return <span className={`adm-pill ${tone}`}>{statusLabel(store, today)}</span>;
}

export function Fee({ store, today }: { store: AdminStore; today: string }) {
  if (store.feeCents === null || !store.dueOn) return <>{store.trialEndsOn ? "Grátis no teste" : "Sem cobrança"}</>;
  const late = store.dueOn < today;
  return <>{money(store.feeCents)}<small className={late ? "bad" : ""}>{late ? "Venceu" : "Vence"} em {shortDay(store.dueOn)}</small></>;
}

/** Every store already reviewed, with how much it uses the panel. A row opens the store's sheet. */
export function StoreList({ stores, today, now, onOpen }: { stores: AdminStore[]; today: string; now: string; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState<StoreFilter>("all");
  const [query, setQuery] = useState("");
  const rows = searchStores(stores, filter, query);
  return <section className="adm-box adm-stores" aria-labelledby="adm-stores">
    <div className="adm-box-head">
      <h2 id="adm-stores">Lojas</h2><span className="adm-count">{rows.length}</span>
      <div className="adm-filters" role="group" aria-label="Filtrar lojas">
        {FILTERS.map(({ key, label }) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
          {label} {searchStores(stores, key, "").length}</button>)}
      </div>
      <input type="search" placeholder="Procurar loja" aria-label="Procurar loja, endereço ou responsável" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    <div className="adm-row adm-columns-head" aria-hidden="true">
      <span>Loja</span><span>Situação</span><span>Último uso</span><span>Entregas 30 dias (barras: 14)</span><span>Motoboys</span><span>Pedidos entram por</span><span>Mensalidade</span>
    </div>
    {rows.length === 0 ? <p className="adm-empty">Nenhuma loja encontrada.</p> : <ul>
      {rows.map(store => <li key={store.id}><button type="button" className="adm-row" onClick={() => onOpen(store.id)}>
        <span className="adm-name"><strong>{store.name}</strong><small>{storePlace(store.address)}</small></span>
        <span className="adm-status"><StatusPill store={store} today={today} /></span>
        <span className="adm-last">{lastUse(store, now)}</span>
        <span className="adm-use"><strong>{whole(store.last30)}</strong><span className="adm-sr"> entregas em 30 dias</span><DayBars days={store.days} low={dropPercent(store) > 0} /></span>
        <span className="adm-couriers">{store.couriers}<span className="adm-sr"> motoboys</span></span>
        <span className="adm-sources">{orderSources(store).join(", ") || "Nenhum ainda"}{store.integrations.some(link => link.errorAt) && <small className="bad">Com erro</small>}</span>
        <span className="adm-fee"><Fee store={store} today={today} /></span>
      </button></li>)}
    </ul>}
  </section>;
}
