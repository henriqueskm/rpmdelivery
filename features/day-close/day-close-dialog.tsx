"use client";

import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { errorMessage } from "@/features/operations/live/commands";
import { closeQuestion, dayTime, ordersLine, parseDayClose, shiftLine, type DayClose as DayCloseData } from "./day-close";
import { DaySummaryView } from "./day-summary-view";
import "./day-summary.css";

export type DayCloseHandle = { open: () => void };

/**
 * "Fechar o dia": ends every courier's shift (those out on a route go on until they come back) and
 * saves the report of the period since the last close. What the period has so far is shown before
 * closing; a closed day opens in the summary.
 */
export function DayCloseDialog({ restaurantId, ref, onClosed, onSummary }: {
  restaurantId: string;
  ref?: Ref<DayCloseHandle>;
  /** The board changed (shifts ended): refresh it. */
  onClosed: () => void;
  /** Opens a closed day. */
  onSummary: (closeId: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<DayCloseData | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    const { data: answer, error: failure } = await getSupabase().rpc("get_day_close", { p_restaurant_id: restaurantId });
    if (failure) { setError(errorMessage(failure)); return; }
    try { setData(parseDayClose(answer)); }
    catch { setError("O painel recebeu uma resposta inesperada. Tente de novo."); }
  }, [restaurantId]);

  function open() {
    setConfirming(false); setError(""); requestId.current = null;
    dialogRef.current?.showModal();
    void load();
  }
  useImperativeHandle(ref, () => ({ open }));

  async function close() {
    if (busy) return;
    setBusy(true); setError("");
    // The same id if the answer is lost and the store presses again: one close, never two.
    requestId.current ??= crypto.randomUUID();
    const { data: answer, error: failure } = await getSupabase().rpc("close_store_day",
      { p_restaurant_id: restaurantId, p_request_id: requestId.current });
    setBusy(false);
    if (failure) { setError(errorMessage(failure)); return; }
    setConfirming(false); requestId.current = null;
    dialogRef.current?.close();
    onClosed();
    onSummary((answer as { closeId: string }).closeId);
  }

  const last = data?.closes[0];
  return (
    <dialog ref={dialogRef} className="ops-dialog ops-pay-dialog ops-day-dialog" aria-labelledby="ops-day-title"
      onClose={() => { setConfirming(false); setError(""); }}>
      <div className="ops-dialog-heading">
        <div>
          <span className="ops-kicker">FECHAMENTO</span>
          <h2 id="ops-day-title">Fechar o dia</h2>
        </div>
        <button type="button" aria-label="Fechar o fechamento do dia" onClick={() => dialogRef.current?.close()}>×</button>
      </div>

      {error && <p className="ops-pay-error" role="alert">{error}</p>}

      {data && (data.closes.length > 0) && (
        <div className="ops-pay-day">
          <label>Rever um dia fechado
            <select value="" onChange={event => onSummary(event.target.value)}>
              <option value="">Escolha o dia</option>
              {data.closes.map(entry => (
                <option key={entry.id} value={entry.id}>Fechado em {dayTime(entry.closedAt)} por {entry.closedBy}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {data && (
        <>
          <section className="ops-day-shifts" aria-labelledby="ops-day-shifts-title">
            <h3 id="ops-day-shifts-title">Turnos abertos</h3>
            {data.openShifts.length === 0 ? <p className="ops-pay-empty">Nenhum motoboy em turno.</p> : (
              <ul>
                {data.openShifts.map(shift => (
                  <li key={shift.shiftId} className={shift.onRoute ? "is-out" : ""}>
                    <strong dir="auto">{shift.name}</strong> <span>{shiftLine(shift)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="ops-day-period">
            {last ? `Desde o último fechamento, em ${dayTime(last.closedAt)}.` : "Últimas 24 horas (primeiro fechamento da loja)."}
          </p>
          <p className="ops-day-summary">{ordersLine(data.preview.orders)}</p>
          <DaySummaryView report={data.preview} />
          <div className="ops-day-actions">
            {confirming ? (
              <div className="ops-day-confirm" role="group" aria-label="Confirmar o fechamento do dia">
                <p>{closeQuestion(data.openShifts)}</p>
                <button type="button" className="ops-primary" disabled={busy} onClick={() => void close()}>
                  {busy ? "Fechando…" : "Sim, fechar o dia"}
                </button>
                <button type="button" className="ops-link-button" disabled={busy} onClick={() => setConfirming(false)}>Voltar</button>
              </div>
            ) : (
              <button type="button" className="ops-primary" onClick={() => setConfirming(true)}>
                Encerrar turnos e fechar o dia
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
