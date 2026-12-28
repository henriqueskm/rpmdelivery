import type { DemoOrder } from "./model";

/** This many order numbers in the strip; the rest is a count. */
const SHOWN = 6;

/**
 * Real data, "Despacho automático" on: the orders of routes the store cancelled, or that it took out of
 * a route. They stay in the list below, out of the automatic dispatch, until the store builds their route or gives them back here.
 */
export function HeldOrders({ orders, pending, onReturn }: {
  orders: DemoOrder[]; pending: boolean; onReturn: (ids: string[]) => void;
}) {
  if (!orders.length) return null;
  const references = orders.slice(0, SHOWN).map(order => `#${order.reference}`).join(", ");
  const more = orders.length - SHOWN;
  return <section className="ops-held" aria-label="Fora do despacho automático">
    <p>
      <strong>{orders.length === 1 ? "1 pedido fora do automático" : `${orders.length} pedidos fora do automático`}</strong>
      <span dir="auto">Você tirou da rota: {references}{more > 0 && ` e mais ${more}`}. Monte a rota ou devolva.</span>
    </p>
    <button type="button" disabled={pending} onClick={() => onReturn(orders.map(order => order.id))}>
      Devolver ao automático</button>
  </section>;
}
