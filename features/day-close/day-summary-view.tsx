"use client";
import { useId, useState, type CSSProperties } from "react";
import { HelpTitle } from "@/components/help";
import { formatMoney } from "@/features/operations/payment";
import type { DayDelivery, DayReport, DayReportCourier } from "./day-close";
import { PaymentForm, type CorrectPayment } from "./payment-form";
import { storeTime } from "./schedule";
import { counted, dayPaymentText, dayTotals, methodName, nameList, occurrenceText } from "./summary-text";

/** Up to this many deliveries without a payment are named one by one. */
const MISSING_NAMED = 3;

/**
 * The day in numbers: what was collected at the door, what each courier is paid and what went wrong. Cash is
 * handed to the store at the end of each route, so it is never taken from what the courier is paid.
 * [correct]: absent while the day is still open.
 */
export function DaySummaryView({ report, editing = null, onEdit = () => {}, correct }: {
  report: DayReport;
  /** The delivery whose payment is being corrected. */
  editing?: string | null;
  onEdit?: (deliveryId: string | null) => void;
  correct?: CorrectPayment;
}) {
  const id = useId();
  const totals = dayTotals(report);
  const { orders } = report;
  const most = Math.max(...totals.methods.map(m => m.cents), 1);
  const paid = report.payments.paid, unsaid = report.payments.notInformed;
  const courierName = (id: string) => report.couriers.find(c => c.courierId === id)?.name ?? "O motoboy";
  const waiting = report.waitingOrders ?? [];
  return <div className="day-summary-body">
    <dl className="day-numbers">
      <div><dt>Entregas</dt><dd>{totals.deliveries}</dd>
        <dd>{orders.cancelled ? counted(orders.cancelled, "cancelado", "cancelados") : "nenhum cancelado"}</dd></div>
      <div><dt>Cobrado na porta</dt><dd>{formatMoney(totals.collectedCents)}</dd><dd>dinheiro, cartão e Pix</dd></div>
      <div><dt>A pagar aos motoboys</dt><dd>{formatMoney(totals.toPayCents)}</dd><dd>encosta e entregas</dd></div>
    </dl>

    {(waiting.length > 0 || !!report.stillOut?.length || (correct && unsaid > 0)) && <ul className="day-pending">
      {waiting.length > 0 && <li><p><strong>{waiting.length === 1 ? "1 pedido ficou sem rota:" : `${waiting.length} pedidos ficaram sem rota:`}</strong>{" "}
        {waiting.slice(0, 5).map(o => `#${o.reference}${o.neighborhood ? `, ${o.neighborhood}` : ""}`).join("; ")}
        {waiting.length > 5 && ` e mais ${waiting.length - 5}`}. {waiting.length === 1 ? "Ele continua" : "Eles continuam"} no painel.</p></li>}
      {!!report.stillOut?.length && <li><p><strong>Ainda na rua: {nameList(report.stillOut)}.</strong> O turno continua até a volta, e o que
        ainda for entregue entra no próximo resumo.</p></li>}
      {correct && (totals.missing.length > 0 && totals.missing.length <= MISSING_NAMED ? totals.missing.map(d => <li key={d.deliveryId}>
        <p><strong>#{d.reference} sem forma de pagamento.</strong> {courierName(d.courierId)} pode ter recebido na porta.</p>
        <button type="button" className="day-button" aria-label={`Informar o pagamento do pedido ${d.reference}`}
          onClick={() => onEdit(d.deliveryId)}>Informar</button></li>)
        : unsaid > 0 && <li><p><strong>{counted(unsaid, "entrega", "entregas")} sem forma de pagamento.</strong>
          {report.deliveries && " Abra o motoboy para informar."}</p></li>)}
    </ul>}

    <section aria-labelledby={`${id}-payments`}>
      <h3 id={`${id}-payments`}>Pagamentos</h3>
      <ul className="day-methods">
        {totals.methods.map(({ method, cents, orders: n }) => <li key={method}>
          <span>{methodName(method)}</span>
          <i aria-hidden="true" style={{ "--share": `${cents / most * 100}%` } as CSSProperties} />
          <small>{n === null ? "" : counted(n, "pedido", "pedidos")}</small><b>{formatMoney(cents)}</b>
        </li>)}
        <li data-paid><span>Já pago no app ou no balcão</span><small>{counted(paid, "pedido", "pedidos")}</small><em>sem valor</em></li>
      </ul>
    </section>

    <section aria-labelledby={`${id}-couriers`}>
      <HelpTitle level="h3" id={`${id}-couriers`} title="A pagar aos motoboys"
        help="Encosta mais o valor por entrega. O dinheiro que o motoboy cobra na porta não entra nesta conta, porque ele entrega à loja na volta de cada rota." />
      {report.couriers.length === 0 ? <p className="day-none">Nenhum motoboy trabalhou neste período.</p> : <>
        <div className="day-couriers-head" aria-hidden="true"><span>Motoboy</span><span>Entregas</span><span>Encosta</span><span>Por entrega</span><span>Total</span></div>
        {report.couriers.map((courier, index) => <Courier key={courier.courierId ?? index} courier={courier} editing={editing}
          deliveries={report.deliveries?.filter(d => d.courierId === courier.courierId)} onEdit={onEdit} correct={correct} />)}
      </>}
    </section>

    {report.occurrences && <section aria-labelledby={`${id}-occurrences`}>
      <h3 id={`${id}-occurrences`}>Ocorrências</h3>
      {report.occurrences.length === 0 ? <p className="day-none">Nenhuma neste dia.</p> : <ul className="day-occurrences">
        {report.occurrences.map((item, index) => {
          const { what, end, open } = occurrenceText(item);
          return <li key={index}><span>#{item.reference} · {what} <small>· {item.courier}</small></span><span data-open={open || undefined}>{end}</span></li>;
        })}
      </ul>}
    </section>}
  </div>;
}

/** What one courier is paid; opened, each delivery with its payment. */
function Courier({ courier, deliveries, editing, onEdit, correct }: {
  courier: DayReportCourier; deliveries: DayDelivery[] | undefined;
  editing: string | null; onEdit: (id: string | null) => void; correct?: CorrectPayment;
}) {
  const [open, setOpen] = useState(false);
  const holdsEdit = !!deliveries?.some(d => d.deliveryId === editing);
  // "Informar" opens the courier; it stays open after the correction.
  if (holdsEdit && !open) setOpen(true);
  const missing = correct ? deliveries?.filter(d => !d.method).length : 0;
  const line = <>
    <strong dir="auto">{courier.name}{!!missing && <small>{missing} sem pagamento</small>}</strong>
    <span data-label="Entregas:">{courier.deliveries}</span>
    <span data-label="Encosta:">{formatMoney(courier.shiftFeeCents)}</span>
    <span data-label="Por entrega:">{formatMoney(courier.deliveryFeesCents)}</span>
    <b>{formatMoney(courier.totalCents)}</b>
  </>;
  const cash = courier.cashCents ? `Cobrou ${formatMoney(courier.cashCents)} em dinheiro, entregue à loja na volta das rotas.` : "Não cobrou nada em dinheiro.";
  if (!deliveries) return <div className="day-courier"><div className="day-courier-line">{line}</div><p className="day-cash">{cash}</p></div>;
  return <details className="day-courier" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="day-courier-line">{line}</summary>
    <p className="day-cash">{cash}</p>
    {deliveries.length > 0 && <ul className="day-deliveries">{deliveries.map(delivery => <li key={delivery.deliveryId}>
      <time dateTime={delivery.at}>{storeTime(delivery.at)}</time>
      <span className="day-who" dir="auto">#{delivery.reference}{delivery.customer && ` · ${delivery.customer}`}
        {delivery.neighborhood && <small>{delivery.neighborhood}</small>}</span>
      <span className="day-paid" data-missing={!delivery.method || undefined}>{dayPaymentText(delivery)}
        {delivery.was && <small>corrigido{delivery.correctedBy && ` por ${delivery.correctedBy}`}, era: {dayPaymentText(delivery.was)}</small>}</span>
      {correct && editing !== delivery.deliveryId && <button type="button" className="day-button is-text" id={`day-correct-${delivery.deliveryId}`}
        aria-label={`Corrigir o pagamento do pedido ${delivery.reference}`} onClick={() => onEdit(delivery.deliveryId)}>Corrigir</button>}
      {correct && editing === delivery.deliveryId && <PaymentForm delivery={delivery} correct={correct} onDone={() => onEdit(null)} />}
    </li>)}</ul>}
  </details>;
}
