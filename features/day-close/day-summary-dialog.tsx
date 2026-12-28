"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "@/features/operations/live/commands";
import { getSupabase } from "@/lib/supabase/client";
import { parseDayReport, type DayReport } from "./day-close";
import { DaySummaryView } from "./day-summary-view";
import type { CorrectPayment } from "./payment-form";
import { closedLine, dayTitle } from "./summary-text";
import "./day-summary.css";

const UNEXPECTED = "Resposta inesperada. Tente de novo.";

/**
 * "Resumo do dia": a closed day, in the panel and in Relatórios. It stands directly in the body, outside the
 * page that opened it, so printing prints only the summary.
 */
export default function DaySummaryDialog({ restaurantId, closeId, onClose, onCorrected }: {
  restaurantId: string; closeId: string; onClose: () => void; onCorrected?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [report, setReport] = useState<DayReport | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_day_close_report", { p_restaurant_id: restaurantId, p_close_id: closeId }).then(({ data, error: failure }) => {
      if (!active) return;
      if (failure) { setError(errorMessage(failure)); return; }
      try { setReport(parseDayReport(data)); setError(""); } catch { setError(UNEXPECTED); }
    });
    return () => { active = false; };
  }, [restaurantId, closeId, attempt]);

  const edit = useCallback((id: string | null) => {
    setEditing(id);
    if (id) setNotice("");
    // The form leaves: the keyboard goes back to the delivery's line.
    else setTimeout(() => document.getElementById(`day-correct-${editing}`)?.focus({ preventScroll: true }));
  }, [editing]);

  const correct: CorrectPayment = async (deliveryId, method, amountCents) => {
    const { data, error: failure } = await getSupabase().rpc("correct_day_payment", {
      p_restaurant_id: restaurantId, p_close_id: closeId, p_delivery_id: deliveryId, p_method: method, p_amount_cents: amountCents });
    if (failure) return errorMessage(failure);
    try { setReport(parseDayReport(data)); } catch { return UNEXPECTED; }
    setNotice("Pagamento corrigido. Os totais já mudaram.");
    onCorrected?.();
    return null;
  };

  return createPortal(<dialog ref={dialog} className="day-summary" aria-labelledby="day-summary-title"
    // Typing here is not typing on the page behind (React events cross the portal).
    onInput={event => event.stopPropagation()}
    onCancel={event => { event.stopPropagation(); if (editing) { event.preventDefault(); edit(null); } }}
    onClose={event => { event.stopPropagation(); onClose(); }}>
    <header className="day-summary-top">
      <h2 id="day-summary-title">{report ? `Resumo de ${dayTitle(report.periodEnd)}` : "Resumo do dia"}</h2>
      <button type="button" className="day-close" aria-label="Fechar o resumo" onClick={() => dialog.current?.close()}>×</button>
    </header>
    <div className="day-summary-scroll">
      {report ? <>
        <p className="day-closed-line">{closedLine(report)}</p>
        <DaySummaryView report={report} editing={editing} onEdit={edit} correct={report.deliveries && correct} />
      </> : error ? <div className="day-summary-body" role="alert"><p>{error}</p>
        <div><button type="button" className="day-button" onClick={() => { setError(""); setAttempt(n => n + 1); }}>Tentar de novo</button></div></div>
        : <p role="status">Abrindo o resumo…</p>}
    </div>
    {report && <footer className="day-summary-end">
      <p role="status">{notice}</p>
      <button type="button" className="day-button" onClick={() => window.print()}>Imprimir</button>
      <button type="button" className="day-button is-main" onClick={() => dialog.current?.close()}>Concluir</button>
    </footer>}
  </dialog>, document.body);
}
