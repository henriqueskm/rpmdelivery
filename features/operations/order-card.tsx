"use client";
import { useEffect, useRef } from "react";
import type { DemoOrder } from "./model";
import { deadlineAt } from "./deadlines";
import { originLabel, originTitle } from "./order-origin";
import { paymentText } from "./payment";
import { ifoodProgressView, type IfoodProgress } from "./ifood-progress";

const time = (at: number) => new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * An iFood order once its route left: how far iFood accepted the progress ("iFood ✓ Saiu para
 * entrega"), or which step it refused, so the store knows which order to check in iFood's manager.
 */
export function IfoodProgressLine({ progress }: { progress: IfoodProgress | undefined }) {
  const view = ifoodProgressView(progress);
  if (!view) return null;
  return <span className={`ops-ifood-progress is-${view.tone}`} title={view.title}>
    {view.tone === "refused" && <span aria-hidden="true">! </span>}{view.text}
    {view.tone === "refused" && <span className="ops-visually-hidden"> · Confira o pedido no gestor do iFood.</span>}
  </span>;
}

/** The whole order, as the store needs it at a glance: who, where, how it is paid and by when. */
/** "Pedido #1049" and where it came from. */
function OrderTitle({ order, as: Tag = "strong", id }: { order: DemoOrder; as?: "strong" | "h2"; id?: string }) {
  return <div className="ops-order-card-head">
    <Tag id={id} className="ops-order-card-ref">Pedido #{order.reference}</Tag>
    {order.origin && <span className="ops-order-origin" title={originTitle(order.origin)}>{originLabel(order.origin)}</span>}
  </div>;
}

export function OrderDetails({ order, title = true }: { order: DemoOrder; title?: boolean }) {
  const contact = order.phone || order.contact;
  return <div className="ops-order-card-body">
    {title && <OrderTitle order={order} />}
    <dl className="ops-order-card-list">
      <div><dt>Cliente</dt><dd dir="auto">{order.customer}</dd></div>
      {contact && <div><dt>{order.phone ? "WhatsApp" : "Contato do app"}</dt><dd>{contact}</dd></div>}
      <div><dt>Endereço</dt><dd dir="auto">
        {order.address}
        {order.complement && <><br />{order.complement}</>}
        {order.neighborhood && <><br /><span className="ops-order-card-muted">{order.neighborhood}</span></>}
      </dd></div>
      {order.notes && <div><dt>Observações</dt><dd dir="auto" className="ops-order-card-notes">{order.notes}</dd></div>}
      <div><dt>Pagamento</dt><dd>{paymentText(order.payment)}</dd></div>
      <div><dt>Horário</dt><dd>Pedido às {time(order.orderedAt)} · entregar até {time(deadlineAt(order))}</dd></div>
      {ifoodProgressView(order.ifood) && <div><dt>Andamento</dt><dd><IfoodProgressLine progress={order.ifood} />
        {order.ifood?.failedStep != null && <><br /><span className="ops-order-card-muted">Confira o pedido no gestor do iFood.</span></>}
      </dd></div>}
    </dl>
  </div>;
}

/**
 * Mouse only (desktop): the order's card next to its row after a short wait. Purely visual: the same
 * content is in "Ver pedido" of the row's "⋯" menu, for the keyboard, screen readers and phones.
 */
export function OrderHoverCard({ order, note, anchor, instant, onEnter, onLeave }: {
  order: DemoOrder;
  /** In a suggested route: what the order is doing there, and what a click does. */
  note?: { why: string; action: string };
  /** The row's box, in viewport coordinates. */
  anchor: DOMRect;
  /** Moving from one row to the next while a card is open: no animation. */
  instant: boolean;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  // Beside the row: to its right when it fits, else to its left; kept inside the window.
  useEffect(() => {
    const element = card.current;
    if (!element) return;
    const gap = 10, margin = 12;
    const { width, height } = element.getBoundingClientRect();
    const right = anchor.right + gap + width <= window.innerWidth - margin;
    const left = right ? anchor.right + gap : Math.max(margin, anchor.left - gap - width);
    const top = Math.min(Math.max(margin, anchor.top), window.innerHeight - margin - height);
    element.style.left = `${left}px`;
    element.style.top = `${Math.max(margin, top)}px`;
    element.style.setProperty("--card-origin", right ? "left top" : "right top");
    element.dataset.placed = "true";
  }, [anchor, order.id]);
  return <div ref={card} className="ops-order-card" aria-hidden="true" data-instant={instant || undefined}
    onPointerEnter={onEnter} onPointerLeave={onLeave}>
    <OrderDetails order={order} />
    {note && <p className="ops-order-card-why">{note.why}<span>Clique: {note.action.toLowerCase()}</span></p>}
  </div>;
}

/** "Ver pedido": the same card in a dialog (keyboard, screen readers and phones). */
export function OrderCardDialog({ order, onClose }: { order: DemoOrder | undefined; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (order && element && !element.open) element.showModal();
    if (!order && element?.open) element.close();
  }, [order]);
  return <dialog ref={dialog} className="ops-dialog ops-order-card-dialog" aria-labelledby="ops-order-card-title"
    onClose={onClose} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
    {order && <>
      <div className="ops-dialog-heading">
        <OrderTitle order={order} as="h2" id="ops-order-card-title" />
        <button type="button" aria-label="Fechar detalhes do pedido" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <OrderDetails order={order} title={false} />
    </>}
  </dialog>;
}
