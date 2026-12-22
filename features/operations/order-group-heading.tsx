import { deadlineInfo } from "./deadlines";
import { plural } from "./model";
import type { OrderGroup } from "./order-groups";
import { DueTag } from "./order-row";

/** The name of a group and one click for all of it; the arrow folds it. */
export function OrderGroupHeading({ group, now, selected, folded, onToggle, onFold, onPeek }: {
  group: OrderGroup; now: number; selected: string[]; folded: boolean;
  onToggle: () => void; onFold: () => void;
  onPeek?: (on: boolean) => void;
}) {
  const total = group.orders.length;
  const chosen = group.orders.filter(order => selected.includes(order.id)).length;
  const mixed = chosen > 0 && chosen < total;
  // By deadline the band says it; in a bairro, the worst order does.
  const worst = !group.tone && deadlineInfo(group.orders[0], now).status !== "normal";
  return (
    <div className="ops-order-group" data-tone={group.tone} onPointerEnter={event => { if (event.pointerType === "mouse") onPeek?.(true); }}
      onPointerLeave={() => onPeek?.(false)}>
      <label>
        <input type="checkbox" className="ops-pick" data-mark={mixed ? "–" : chosen ? "✓" : undefined} checked={chosen === total}
          ref={input => { if (input) input.indeterminate = mixed; }}
          aria-label={`Selecionar ${plural(total, "pedido", "pedidos")}: ${group.name}`} onChange={onToggle} />
        <strong dir="auto">{group.name}</strong>
        <small>{chosen ? `${chosen} de ${total}` : plural(total, "pedido", "pedidos")}</small>
        {worst && <DueTag order={group.orders[0]} now={now} />}
      </label>
      <button type="button" aria-expanded={!folded} aria-label={`Pedidos de ${group.name}`} onClick={onFold}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
    </div>
  );
}
