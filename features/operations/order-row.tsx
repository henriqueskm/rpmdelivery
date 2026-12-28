import type { PointerEvent, ReactNode } from "react";
import { calendarTime, deadlineInfo } from "./deadlines";
import type { DemoOrder } from "./model";
import { originLabel, originTitle } from "./order-origin";
import { formatMoney, paymentText } from "./payment";
import { Icon } from "./ui";

const duration = (minutes: number) => minutes < 60 ? `${minutes} min`
  : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

/** "Atrasado 12 min", "Vence em 3 min" or "28 min". In a narrow list the words go and "!" tells late. */
export function DueTag({ order, now }: { order: DemoOrder; now: number }) {
  const { status, minutes, tone, dueAt } = deadlineInfo(order, now);
  const time = status === "overdue" && !minutes ? "agora" : duration(minutes);
  return <span className="ops-due" data-tone={status === "overdue" ? "late" : tone} title={`Entregar até ${calendarTime(dueAt)}`}>
    {status === "overdue" && <span className="ops-due-mark" aria-hidden="true">! </span>}
    {status !== "normal" && <span className="ops-due-words">{status === "overdue" ? "Atrasado" : "Vence em"} </span>}
    {time}
  </span>;
}

const METHODS = { CASH: "dinheiro", CARD: "cartão", PIX: "Pix" } as const;

function Payment({ order }: { order: DemoOrder }) {
  const { payment } = order;
  if (!payment) return null;
  return <span className={`ops-order-payment ${payment.method === "PAID" ? "is-paid" : ""}`} title={paymentText(payment)}>
    <span className="ops-visually-hidden">{paymentText(payment)}</span>
    <span aria-hidden="true">{payment.method === "PAID" ? "Pago"
      : <><span className="ops-order-payment-words">Cobrar </span>{formatMoney(payment.amountDueCents ?? 0)}
        <span className="ops-order-payment-method"> · {METHODS[payment.method]}</span></>}</span>
  </span>;
}

/** An order waiting, in two lines: who and how much, then where and the note. The whole row picks it. */
export function OrderRow({ order, now, inputId, position, showStreet, held = false, onToggle, onEnter, onLeave, children }: {
  order: DemoOrder; now: number; inputId: string;
  /** Its place in the route being built, from 0; -1 when it is not in it. */
  position: number;
  /** The group's name already says the bairro. */
  showStreet: boolean;
  /** The store took it out of a route: the automatic dispatch leaves it alone. */
  held?: boolean;
  onToggle: () => void; onEnter: (event: PointerEvent<HTMLElement>) => void; onLeave: () => void;
  /** The buttons at the end of the row. */
  children: ReactNode;
}) {
  const info = deadlineInfo(order, now);
  const late = info.status === "overdue";
  return (
    <div className={`ops-order ${position >= 0 ? "is-selected" : ""}`} data-tone={late ? "late" : info.tone}
      onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <input id={inputId} type="checkbox" className="ops-pick" data-mark={position >= 0 ? position + 1 : undefined}
        aria-label={`Selecionar pedido ${order.reference}`} checked={position >= 0} onChange={onToggle} />
      <label htmlFor={inputId} className="ops-order-content">
        <span className="ops-order-line">
          <strong className="ops-order-ref" title={`#${order.reference}`}>#{order.reference}</strong>
          {/* Printed orders show only the printer symbol; delivery apps show their name. */}
          {order.origin && (order.origin.source === "PRINTER" ? (
            <span className="ops-order-origin is-icon" title={originTitle(order.origin)}>
              <Icon name="printer" />
              <span className="ops-visually-hidden">{originTitle(order.origin)}</span>
            </span>
          ) : (
            <span className="ops-order-origin" title={originTitle(order.origin)}>
              <span className="ops-visually-hidden">Origem: </span>{originLabel(order.origin)}
            </span>
          ))}
          <span className="ops-customer" dir="auto">{order.customer}</span>
        </span>
        <Payment order={order} />
        <span className="ops-order-deadline"><DueTag order={order} now={now} /></span>
        <span className="ops-order-line is-second">
          {held && <span className="ops-order-held" title="Fora do despacho automático">Fora do automático</span>}
          <span className="ops-destination" dir="auto">{showStreet ? order.address : order.neighborhood}</span>
          {/* One line here; whole in the card (mouse) and in "Ver pedido". */}
          {order.notes && <span className="ops-order-note" title={order.notes}><b aria-hidden="true">! </b>{order.notes}</span>}
        </span>
      </label>
      {children}
      <span className="ops-order-track" role="progressbar" aria-label={`Tempo restante do pedido ${order.reference}`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(info.remaining * 100)}
        aria-valuetext={`${info.label}; limite ${calendarTime(info.dueAt)}`}>
        <span style={{ width: `${late ? 100 : info.remaining * 100}%` }} />
      </span>
    </div>
  );
}
