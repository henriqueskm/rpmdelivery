import { useId, useState } from "react";
import { OrderActions } from "./order-actions";
import { SendTrackingWhatsApp } from "./send-tracking-whatsapp";
import { editableOrders, normalized, plural, type DemoState } from "./model";
import { Badge, Empty, Icon } from "./ui";
import { DeadlineText } from "./deadline-view";
import { deadlineInfo } from "./deadlines";
import { originLabel, originTitle } from "./order-origin";
import { formatMoney, paymentText } from "./payment";
import { OrderCardDialog, OrderHoverCard } from "./order-card";
import { useOrderHover } from "./use-order-hover";

export function OrdersPanel({
  state,
  selected,
  editingId,
  onSelect,
  onDeadline,
  onCancelOrder,
  onEditOrder,
  onRequeue,
  onDefaultPromise,
  pending = false,
  now,
  restaurantName,
  onPeek,
}: {
  state: DemoState;
  selected: string[];
  editingId?: string;
  onSelect: (ids: string[]) => void;
  /** Absent with real data: promises are set when the order is created. */
  onDeadline?: (id: string) => void;
  /** Real data: drop a waiting order (asks first). */
  onCancelOrder?: (id: string) => void;
  /** Real data: fix a waiting order (opens the edit form). */
  onEditOrder?: (id: string) => void;
  /** Real data: a stop the courier brought back goes to the queue again. */
  onRequeue?: (id: string) => void;
  /** Real data: change the store's default promise ("Padrão 60 min"). */
  onDefaultPromise?: () => void;
  pending?: boolean;
  now: number;
  /** Real data: the store's name, for the tracking link sent from its own WhatsApp. */
  restaurantName?: string;
  /** "Mapa inteiro": the row under the mouse, so its pin stands out on the map. */
  onPeek?: (id: string | null) => void;
}) {
  // Brought back to the store: they wait for the store's choice, out of the dispatch list.
  const returned = state.orders.filter(o => o.delivery === "RETURN_TO_STORE" && o.status !== "CANCELLED");
  const inTransit = (id: string) => state.routes.some(r => r.orderIds.includes(id) && (r.status === "ON_ROUTE" || r.status === "RETURNING"));
  const checkboxPrefix = useId();
  const [search, setSearch] = useState("");
  const [notesOnly, setNotesOnly] = useState(false);
  const [page, setPage] = useState(0);
  /** The whole order: resting the mouse on its row (desktop) or "Ver pedido" in its "⋯" menu. */
  const hover = useOrderHover();
  const [viewing, setViewing] = useState<string | null>(null);
  const hovered = hover.preview && state.orders.find(o => o.id === hover.preview!.id);
  const orders = editableOrders(state, editingId);
  const filtered = orders.filter(
    (o) =>
      normalized(`${o.reference} ${o.customer} ${o.neighborhood}`).includes(
        normalized(search),
      ) &&
      (!notesOnly || o.notes),
  );
  const lastPage = Math.max(0, Math.ceil(filtered.length / 20) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = filtered.slice(currentPage * 20, currentPage * 20 + 20);
  const allSelected =
    visible.length > 0 && visible.every((o) => selected.includes(o.id));
  function toggle(id: string) {
    onSelect(
      selected.includes(id)
        ? selected.filter((i) => i !== id)
        : [...selected, id],
    );
  }
  return (
    <>
      <div className="ops-panel-heading">
        <h2 id="ops-orders-title">
          <Icon name="orders" /> Aguardando despacho
        </h2>
        <Badge>
          {filtered.length === orders.length
            ? orders.length
            : `${filtered.length}/${orders.length}`}
        </Badge>
      </div>
      <div className="ops-filters ops-filters-with-default">
        <label className="ops-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Buscar pedidos"
            placeholder="Pedido, cliente ou bairro"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </label>
        {onDeadline || onDefaultPromise ? <button className="ops-default-promise" aria-label={`Padrão ${state.defaultPromiseMinutes} min, mudar prazo padrão`}
          title="Mudar o prazo padrão dos próximos pedidos" onClick={() => onDefaultPromise ? onDefaultPromise() : onDeadline?.("default")}>
          <span>Padrão</span><strong>{state.defaultPromiseMinutes} min</strong>
        </button> : <span className="ops-default-promise"><span>Padrão</span><strong>{state.defaultPromiseMinutes} min</strong></span>}
      </div>
      <div className="ops-list-toolbar">
        <label>
          <input
            type="checkbox"
            checked={allSelected}
            disabled={!visible.length}
            onChange={() =>
              onSelect(
                allSelected
                  ? selected.filter((id) => !visible.some((o) => o.id === id))
                  : [...new Set([...selected, ...visible.map((o) => o.id)])],
              )
            }
          />{" "}
          Selecionar visíveis
        </label>
        <label className="ops-filter-check">
          <input
            type="checkbox"
            checked={notesOnly}
            onChange={(e) => {
              setNotesOnly(e.target.checked);
              setPage(0);
            }}
          />{" "}
          Com observação
        </label>
        <span>{selected.length} selecionados</span>
      </div>
      {editingId && <p className="ops-editing-hint">Inclui a rota em edição</p>}
      <div
        className="ops-panel-scroll"
        tabIndex={0}
        aria-label="Lista de pedidos"
      >
        {!visible.length ? (
          <Empty
            title={
              orders.length ? "Nenhum resultado" : "Nenhum pedido aguardando"
            }
          >
            {orders.length
              ? "Ajuste a busca ou o filtro para encontrar o pedido."
              : onDeadline ? "Cadastre um pedido fictício para experimentar o despacho."
                : "Cadastre um pedido para montar a primeira rota."}
          </Empty>
        ) : (
          visible.map((o) => (
            <div
              className={`ops-order ${selected.includes(o.id) ? "is-selected" : ""} ${restaurantName ? "has-whatsapp" : ""}`}
              // Late or about to be: a red edge on the row, so it stands out in a long list (not only its text).
              data-urgency={urgency(deadlineInfo(o, now))}
              key={o.id}
              onPointerEnter={event => { hover.enter(o.id, event); onPeek?.(o.id); }}
              onPointerLeave={() => { hover.leave(); onPeek?.(null); }}
            >
              <input
                id={`${checkboxPrefix}-${o.id}`}
                type="checkbox"
                aria-label={`Selecionar pedido ${o.reference}`}
                checked={selected.includes(o.id)}
                onChange={() => toggle(o.id)}
              />
              <label htmlFor={`${checkboxPrefix}-${o.id}`} className="ops-order-content">
                <span className="ops-order-top">
                  <span className="ops-order-identity">
                    <strong className="ops-order-ref">#{o.reference}</strong>
                    {/* Printed orders show only the printer symbol; delivery apps show their name. */}
                    {o.origin && (o.origin.source === "PRINTER" ? (
                      <span className="ops-order-origin is-icon" title={originTitle(o.origin)}>
                        <Icon name="printer" />
                        <span className="ops-visually-hidden">{originTitle(o.origin)}</span>
                      </span>
                    ) : (
                      <span className="ops-order-origin" title={originTitle(o.origin)}>
                        <span className="ops-visually-hidden">Origem: </span>{originLabel(o.origin)}
                      </span>
                    ))}
                    <span className="ops-destination">{o.neighborhood}</span>
                    <span className="ops-customer" dir="auto">
                      {o.customer}
                    </span>
                    {o.payment && (
                      <span className={`ops-order-payment ${o.payment.method === "PAID" ? "is-paid" : ""}`}
                        title={paymentText(o.payment)}>
                        <span className="ops-visually-hidden">{paymentText(o.payment)}</span>
                        <span aria-hidden="true">{o.payment.method === "PAID" ? "Pago"
                          : `Cobrar ${formatMoney(o.payment.amountDueCents ?? 0)} · ${o.payment.method === "CASH" ? "dinheiro" : o.payment.method === "CARD" ? "cartão" : "Pix"}`}</span>
                      </span>
                    )}
                  </span>
                </span>
              </label>
              {onDeadline && <button className="ops-order-edit-promise" aria-label={`Editar prazo do pedido ${o.reference}`} title="Editar horário original e prazo prometido" onClick={() => onDeadline(o.id)}><Icon name="clock" /></button>}
              {/* Real data: see the whole order, edit, the customer's tracking link, cancel. The demo keeps
                  "Prazo" in this place (its card still opens with the mouse). */}
              {/* Real data: the tracking link from the store's own WhatsApp, one tap, always in sight. */}
              {restaurantName && <SendTrackingWhatsApp order={o} restaurantName={restaurantName} />}
              {(onCancelOrder || onEditOrder || o.trackingToken) &&
                <OrderActions order={o} pending={pending} onView={setViewing} onEdit={onEditOrder} onCancel={onCancelOrder} />}
              {o.notes && (
                  <label htmlFor={`${checkboxPrefix}-${o.id}`} className="ops-order-note">
                    <span aria-hidden="true">!</span>
                    {o.notes}
                  </label>
                )}
              <div className="ops-order-deadline"><DeadlineText order={o} now={now} /></div>
            </div>
          ))
        )}
      </div>
      {hovered && !viewing && <OrderHoverCard order={hovered} anchor={hover.preview!.anchor} instant={hover.preview!.instant}
        onEnter={hover.keep} onLeave={hover.leave} />}
      <OrderCardDialog order={viewing ? state.orders.find(o => o.id === viewing) : undefined}
        onClose={() => setViewing(null)} />
      {onRequeue && returned.length > 0 && (
        <section className="ops-returned" aria-labelledby="ops-returned-title">
          <h3 id="ops-returned-title">Voltaram para a loja · {returned.length}</h3>
          {returned.map(o => (
            <div className="ops-returned-row" key={o.id}>
              <span dir="auto"><strong>#{o.reference}</strong> {o.customer}</span>
              {inTransit(o.id)
                ? <small>Volta com o motoboy</small>
                : <button disabled={pending} aria-label={`Devolver pedido ${o.reference} à fila`} onClick={() => onRequeue(o.id)}>
                    Devolver à fila</button>}
            </div>
          ))}
        </section>
      )}
      {lastPage > 0 && (
        <div className="ops-panel-footer">
          <span>{plural(filtered.length, "pedido", "pedidos")}</span>
          <div className="ops-pagination">
            <button
              aria-label="Página anterior"
              disabled={!currentPage}
              onClick={() => setPage(currentPage - 1)}
            >
              ←
            </button>
            <span>
              {currentPage + 1}/{lastPage + 1}
            </span>
            <button
              aria-label="Próxima página"
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              →
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** "late" past the deadline, "critical" in its last minutes; nothing otherwise. */
function urgency(info: ReturnType<typeof deadlineInfo>) {
  return info.status === "overdue" ? "late" : info.tone === "red" ? "critical" : undefined;
}
