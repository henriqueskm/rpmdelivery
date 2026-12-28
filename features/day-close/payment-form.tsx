"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_CENTS, METHOD_LABEL, PAYMENT_METHODS, formatMoney, moneyField, parseMoney, type PaymentMethod } from "@/features/operations/payment";
import type { DayDelivery } from "./day-close";
import { methodName } from "./summary-text";

/** Saves it; answers what to show when it was refused. */
export type CorrectPayment = (deliveryId: string, method: PaymentMethod, amountCents: number | null) => Promise<string | null>;

/** How the customer really paid, in the delivery's own line. */
export function PaymentForm({ delivery, correct, onDone }: { delivery: DayDelivery; correct: CorrectPayment; onDone: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState(delivery.method);
  const [amount, setAmount] = useState(moneyField(delivery.amountCents ?? undefined));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    form.current?.scrollIntoView({ block: "center" });
    form.current?.querySelector<HTMLInputElement>("input:checked, input")?.focus({ preventScroll: true });
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!method) { setError("Escolha como o cliente pagou."); return; }
    const cents = method === "PAID" ? null : parseMoney(amount);
    if (method !== "PAID" && !cents) { setError("Informe o valor cobrado, como 52,90."); return; }
    if (cents && cents > MAX_CENTS) { setError(`O valor vai até ${formatMoney(MAX_CENTS)}.`); return; }
    setPending(true); setError("");
    const refused = await correct(delivery.deliveryId, method, cents);
    if (!refused) { onDone(); return; }
    setPending(false); setError(refused);
  }
  return <form ref={form} className="day-correct" onSubmit={submit} aria-label={`Pagamento do pedido ${delivery.reference}`} aria-busy={pending}>
    <fieldset disabled={pending}><legend>Como o cliente pagou</legend>
      {PAYMENT_METHODS.map(option => <label key={option}>
        <input type="radio" name="method" value={option} checked={method === option} onChange={() => { setMethod(option); setError(""); }} />
        {option === "PAID" ? METHOD_LABEL.PAID : methodName(option)}</label>)}
    </fieldset>
    {method && method !== "PAID" && <label className="day-amount">Valor cobrado
      <input inputMode="decimal" autoComplete="off" placeholder="0,00" maxLength={12} disabled={pending} value={amount}
        onChange={event => { setAmount(event.target.value); setError(""); }} /></label>}
    <button type="submit" className="day-button is-main" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</button>
    <button type="button" className="day-button is-text" disabled={pending} onClick={onDone}>Cancelar</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
