import { useState } from "react";
import { clockTime } from "./deadlines";
import { itemLine, itemsLine, paidOnline, parseRefund, refundMoney, resolutionText,
  type MissingItemsReport, type MissingResolution } from "./live/missing-items";

export type MissingActions = {
  resolve: (report: MissingItemsReport, resolution: MissingResolution, refundCents?: number) => Promise<boolean>;
  /** The conversation with the courier of that route, while his shift is open. */
  chat?: (report: MissingItemsReport) => void;
};

const orderLabel = (report: MissingItemsReport) => report.reference ? `#${report.reference}` : report.customer;

/**
 * "Faltou item" in the Central de ocorrências. The courier already delivered the rest and went on; the
 * store chooses: send what was missing (a new order, nothing to collect), record a refund it makes
 * outside the app, or close it.
 */
export function MissingItemsCard({ report, actions }: { report: MissingItemsReport; actions: MissingActions }) {
  const [refunding, setRefunding] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const open = report.resolution === null;
  async function resolve(resolution: MissingResolution, refundCents?: number) {
    setSaving(true);
    const saved = await actions.resolve(report, resolution, refundCents);
    setSaving(false);
    if (saved) { setRefunding(false); setValue(""); }
  }
  function refund() {
    const cents = parseRefund(value);
    if (cents === null) { setError("Digite o valor, por exemplo 12,50."); return; }
    setError("");
    void resolve("REFUND", cents);
  }
  const payment = paidOnline(report) ? "Pedido pago antes da entrega: o reembolso é pelo app do pedido ou por Pix."
    : report.amountDueCents ? `Pagamento na entrega: ${refundMoney(report.amountDueCents)}. Para acertar o valor, converse com o motoboy.`
    : null;
  return <article className="ops-issue-card ops-missing-card" data-tone={open ? undefined : "neutral"}
    aria-label={`Faltou item no pedido ${orderLabel(report)}`}>
    <div className="ops-issue-card-top"><strong>{orderLabel(report)}{report.reference ? ` · ${report.customer}` : ""}</strong>
      <span>{open ? "Faltou item" : resolutionText(report)}</span></div>
    <p className="ops-issue-who">{report.courierName} avisou às {clockTime(Date.parse(report.reportedAt))}</p>
    <h3>Faltou {report.items.length === 1 ? itemLine(report.items[0]) : `${report.items.length} itens`}</h3>
    {report.items.length > 1 && <ul className="ops-missing-items">{report.items.map((item, index) =>
      <li key={index}>{itemLine(item)}</li>)}</ul>}
    <div className="ops-issue-context">
      <p>O motoboy entregou o resto e seguiu a rota.</p>
      {payment && <p>{payment}</p>}
    </div>
    {open && !refunding && <div className="ops-issue-decisions">
      <button className="ops-primary" disabled={saving} onClick={() => void resolve("SEND")}>Enviar o que faltou</button>
      <button disabled={saving} onClick={() => setRefunding(true)}>Reembolsar o cliente</button>
      <button disabled={saving} onClick={() => void resolve("DONE")}>Já resolvido</button>
      {actions.chat && <button className="ops-link-button" onClick={() => actions.chat?.(report)}>Conversar com o motoboy</button>}
    </div>}
    {open && refunding && <form className="ops-missing-refund" onSubmit={event => { event.preventDefault(); refund(); }}>
      <label>Valor do reembolso de {itemsLine(report.items)}
        <input inputMode="decimal" autoComplete="off" placeholder="R$ 0,00" value={value} autoFocus
          onChange={event => setValue(event.target.value)} aria-invalid={!!error} aria-describedby={`refund-help-${report.id}`} />
      </label>
      <p id={`refund-help-${report.id}`}>O app só registra. Devolva ao cliente pelo Pix ou pelo app do pedido.</p>
      {error && <p role="alert" className="ops-missing-error">{error}</p>}
      <div className="ops-issue-decisions">
        <button type="submit" className="ops-primary" disabled={saving}>Registrar reembolso</button>
        <button type="button" disabled={saving} onClick={() => { setRefunding(false); setError(""); }}>Voltar</button>
      </div>
    </form>}
    {!open && report.resolvedAt && <p className="ops-issue-time">Resolvida às {clockTime(Date.parse(report.resolvedAt))}</p>}
  </article>;
}

/** A new "Faltou item" on top of the screen, until the store opens the Central or closes the notice. */
export function MissingItemsBanner({ reports, onOpen, onDismiss }: {
  reports: MissingItemsReport[]; onOpen: () => void; onDismiss: (ids: string[]) => void;
}) {
  if (!reports.length) return null;
  const report = reports[0];
  return <aside className="ops-new-issue ops-missing-banner" aria-labelledby="ops-missing-banner-title">
    <div className="ops-new-issue-top"><span className="ops-new-issue-icon" aria-hidden="true">!</span>
      <div><h2 id="ops-missing-banner-title">{reports.length === 1 ? `Faltou item no pedido ${orderLabel(report)}`
        : `Faltou item em ${reports.length} pedidos`}</h2>
        <p role="alert" aria-atomic="true">{report.courierName}: faltou {itemsLine(report.items)}. Ele entregou o resto e seguiu.</p>
      </div><button aria-label="Fechar aviso sem resolver" onClick={() => onDismiss(reports.map(r => r.id))}>×</button>
    </div>
    <div className="ops-new-issue-bottom"><p>Envie o que faltou ou registre o reembolso.</p>
      <div><button className="ops-primary" onClick={onOpen}>Resolver na Central</button></div>
    </div>
  </aside>;
}
