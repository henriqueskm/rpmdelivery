import { useId, useState } from "react";
import { HeldOrders } from "./held-orders";
import { OrderActions } from "./order-actions";
import { SendTrackingWhatsApp } from "./send-tracking-whatsapp";
import { editableOrders, normalized, type DemoState } from "./model";
import { Badge, Empty, Icon } from "./ui";
import { OrderCardDialog, OrderHoverCard } from "./order-card";
import { cutGroups, groupOrders, toggleGroup, type OrderArrangement } from "./order-groups";
import { OrderGroupHeading } from "./order-group-heading";
import { OrderRow } from "./order-row";
import { useOrderArrangement } from "./use-order-arrangement";
import { useOrderHover } from "./use-order-hover";

/** Rows drawn at first; the rest comes with "Mostrar mais". A store at its peak has fewer than this. */
const ROWS = 60;
const ARRANGEMENTS: [OrderArrangement, string][] = [["deadline", "Por prazo"], ["neighborhood", "Por bairro"]];

export function OrdersPanel({
  state,
  selected,
  editingId,
  onSelect,
  onDeadline,
  onCancelOrder,
  onEditOrder,
  onRequeue,
  onReturnToAuto,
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
  /** Real data: drop a waiting or returned order (asks first). */
  onCancelOrder?: (id: string) => void;
  /** Real data: fix a waiting or returned order (opens the edit form). */
  onEditOrder?: (id: string) => void;
  /** Real data: a stop the courier brought back goes to the queue again. */
  onRequeue?: (id: string) => void;
  /** Real data, "Despacho automático" on: orders the store took out of a route go back to it. */
  onReturnToAuto?: (ids: string[]) => void;
  /** Real data: change the store's default promise ("Padrão 60 min"). */
  onDefaultPromise?: () => void;
  pending?: boolean;
  now: number;
  /** Real data: the store's name, for the tracking link sent from its own WhatsApp. */
  restaurantName?: string;
  /** Real data: the orders of the row or group under the mouse, so their pins stand out on the map. */
  onPeek?: (ids: string[]) => void;
}) {
  // Brought back to the store: they wait for the store's choice, out of the dispatch list.
  const returned = state.orders.filter(o => o.delivery === "RETURN_TO_STORE" && o.status !== "CANCELLED");
  const inTransit = (id: string) => state.routes.some(r => r.orderIds.includes(id) && (r.status === "ON_ROUTE" || r.status === "RETURNING"));
  const checkboxPrefix = useId();
  const [search, setSearch] = useState("");
  const [notesOnly, setNotesOnly] = useState(false);
  const [arrangement, setArrangement] = useOrderArrangement();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(ROWS);
  /** The whole order: resting the mouse on its row (desktop) or "Ver pedido" in its "⋯" menu. */
  const hover = useOrderHover();
  const [viewing, setViewing] = useState<string | null>(null);
  const hovered = hover.preview && state.orders.find(o => o.id === hover.preview!.id);
  const orders = editableOrders(state, editingId);
  /** Chosen for the route being built: the store is already placing it. */
  const held = onReturnToAuto ? state.orders.filter(o => o.heldFromAuto && !selected.includes(o.id)) : [];
  const filtered = orders.filter(
    (o) =>
      normalized(`${o.reference} ${o.customer} ${o.neighborhood}`).includes(
        normalized(search),
      ) &&
      (!notesOnly || o.notes),
  );
  const filteredAs = search.trim() ? "Encontrados" : notesOnly ? "Com observação" : undefined;
  const { shown, hidden } = cutGroups(groupOrders(filtered, { arrangement, now, filteredAs }), limit, folded);
  function fold(id: string) {
    const next = new Set(folded);
    if (!next.delete(id)) next.add(id);
    setFolded(next);
  }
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
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {onDeadline || onDefaultPromise ? <button className="ops-default-promise" aria-label={`Padrão ${state.defaultPromiseMinutes} min, mudar prazo padrão`}
          title="Mudar o prazo padrão dos próximos pedidos" onClick={() => onDefaultPromise ? onDefaultPromise() : onDeadline?.("default")}>
          <span>Padrão</span><strong>{state.defaultPromiseMinutes} min</strong>
        </button> : <span className="ops-default-promise"><span>Padrão</span><strong>{state.defaultPromiseMinutes} min</strong></span>}
      </div>
      <div className="ops-list-toolbar">
        <div className="ops-arrange" role="group" aria-label="Organizar a lista">
          {ARRANGEMENTS.map(([value, label]) => <button key={value} type="button" aria-pressed={arrangement === value}
            onClick={() => setArrangement(value)}>{label}</button>)}
        </div>
        <label className="ops-filter-check">
          <input
            type="checkbox"
            checked={notesOnly}
            onChange={(e) => setNotesOnly(e.target.checked)}
          />{" "}
          Com observação
        </label>
        <span>{selected.length} {selected.length === 1 ? "selecionado" : "selecionados"}</span>
      </div>
      {onReturnToAuto && <HeldOrders orders={held} pending={pending} onReturn={onReturnToAuto} />}
      {editingId && <p className="ops-editing-hint">Inclui a rota em edição</p>}
      <div
        className="ops-panel-scroll"
        tabIndex={0}
        aria-label="Lista de pedidos"
      >
        {!filtered.length ? (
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
          <div className="ops-order-list">
            {shown.map(({ group, rows }) => (
              <section key={group.id} aria-label={group.name}>
                <OrderGroupHeading group={group} now={now} selected={selected} folded={folded.has(group.id)}
                  onToggle={() => onSelect(toggleGroup(group, selected, orders, state.restaurantLocation))}
                  onFold={() => fold(group.id)}
                  onPeek={onPeek && (on => onPeek(on ? group.orders.map(o => o.id) : []))} />
                {rows.map(o => (
                  <OrderRow key={o.id} order={o} now={now} inputId={`${checkboxPrefix}-${o.id}`} position={selected.indexOf(o.id)}
                    showStreet={!!group.sameNeighborhood} held={!!onReturnToAuto && o.heldFromAuto} onToggle={() => toggle(o.id)}
                    onEnter={event => { hover.enter(o.id, event); if (event.pointerType === "mouse") onPeek?.([o.id]); }}
                    onLeave={() => { hover.leave(); onPeek?.([]); }}>
                    {onDeadline && <button className="ops-order-edit-promise" aria-label={`Editar prazo do pedido ${o.reference}`} title="Editar horário original e prazo prometido" onClick={() => onDeadline(o.id)}><Icon name="clock" /></button>}
                    {/* Real data: the tracking link from the store's own WhatsApp, one tap, always in sight. */}
                    {restaurantName && <SendTrackingWhatsApp order={o} restaurantName={restaurantName} />}
                    {/* Real data: see the whole order, edit, the customer's tracking link, cancel. The demo keeps
                        "Prazo" in this place (its card still opens with the mouse). */}
                    {(onCancelOrder || onEditOrder || o.trackingToken) &&
                      <OrderActions order={o} pending={pending} onView={setViewing} onEdit={onEditOrder}
                        onReturnToAuto={onReturnToAuto && o.heldFromAuto ? id => onReturnToAuto([id]) : undefined} onCancel={onCancelOrder} />}
                  </OrderRow>
                ))}
              </section>
            ))}
            {hidden > 0 && <button type="button" className="ops-order-more" onClick={() => setLimit(limit + ROWS)}>
              Mostrar mais ({hidden})</button>}
          </div>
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
                : <div className="ops-returned-actions">
                    <button type="button" disabled={pending} aria-label={`Devolver pedido ${o.reference} à fila`}
                      onClick={() => onRequeue(o.id)}>Devolver à fila</button>
                    {onEditOrder && <button type="button" disabled={pending} aria-label={`Editar pedido ${o.reference}`}
                      onClick={() => onEditOrder(o.id)}>Editar</button>}
                    {onCancelOrder && <button type="button" className="is-danger" disabled={pending}
                      aria-label={`Cancelar pedido ${o.reference}`} onClick={() => onCancelOrder(o.id)}>Cancelar</button>}
                  </div>}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
