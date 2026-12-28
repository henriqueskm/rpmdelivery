import { useId } from "react";
import { availableCouriers, plural, type DemoOrder, type DemoState } from "../model";
import { OrderDetails } from "../order-card";

/** The route being built, one click from leaving, without opening "Montagem". */
export function SelectionBar({ state, count, estimate, courierId, pending, nextBack, onCourier, onAssign, onClear }: {
  state: DemoState; count: number; estimate: string | null; courierId: string; pending: boolean;
  /** Nobody free: "Diego volta em ~4 min." */
  nextBack: string | null;
  onCourier: (id: string) => void; onAssign: () => void; onClear: () => void;
}) {
  const selectId = useId();
  const couriers = availableCouriers(state);
  const chosen = couriers.some(c => c.id === courierId) ? courierId : (couriers[0]?.id ?? "");
  return <div className="ops-map-bar" role="region" aria-label="Rota em montagem">
    <p><strong>{plural(count, "pedido na rota", "pedidos na rota")}</strong>{estimate && <span>{estimate}, ida e volta</span>}
      {nextBack && <span>Ninguém livre. {nextBack}</span>}</p>
    <label htmlFor={selectId} className="ops-visually-hidden">Motoboy disponível</label>
    <select id={selectId} value={chosen} disabled={!couriers.length} onChange={event => onCourier(event.target.value)}>
      {!couriers.length && <option value="">Nenhum disponível</option>}
      {couriers.map((courier, index) => <option key={courier.id} value={courier.id}>
        {courier.name}{index === 0 ? " · próximo da fila" : ""}</option>)}
    </select>
    <button type="button" className="ops-primary" disabled={!chosen || pending} onClick={onAssign}>Atribuir rota</button>
    <button type="button" className="ops-link-button" onClick={onClear}>Limpar</button>
  </div>;
}

/** A route being changed with its tab closed: the way back to it. */
export function EditingBar({ reference, count, onOpen }: { reference: string; count: number; onOpen: () => void }) {
  return <div className="ops-map-bar" role="region" aria-label="Rota em edição">
    <strong>Editando {reference} · {plural(count, "pedido", "pedidos")}</strong>
    <button type="button" className="ops-primary" onClick={onOpen}>Voltar à montagem</button>
  </div>;
}

/** Touch: the order tapped on the map, with the button a mouse does not need (there a click is enough). */
export function TappedOrder({ order, why, action, selected, onToggle, onClose }: {
  order: DemoOrder; selected: boolean; onToggle: () => void; onClose: () => void;
  /** In a suggestion: what the order is doing there, and what the button does. */
  why?: string; action?: string;
}) {
  return <div className="ops-map-tapped" role="region" aria-label={`Pedido ${order.reference}`}>
    <button type="button" className="ops-map-close" aria-label="Fechar pedido" onClick={onClose}>×</button>
    <OrderDetails order={order} />
    {why && <p className="ops-order-card-why">{why}</p>}
    <button type="button" className={selected ? "" : "ops-primary"} onClick={onToggle}>{action ?? (selected ? "Tirar da rota" : "Pôr na rota")}</button>
  </div>;
}
