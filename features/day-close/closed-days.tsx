"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { HelpTitle } from "@/components/help";
import { formatMoney } from "@/features/operations/payment";
import { getSupabase } from "@/lib/supabase/client";
import { parseClosedDays, type ClosedDay } from "./day-close";
import { storeTime } from "./schedule";
import { counted, dayTitle } from "./summary-text";
import "./closed-days.css";

const DaySummaryDialog = dynamic(() => import("./day-summary-dialog"), { ssr: false });
const FIRST = 3;

/** "Dias fechados", in Relatórios: the last 60, each opening its summary. */
export function ClosedDays({ restaurantId }: { restaurantId: string }) {
  const [days, setDays] = useState<ClosedDay[] | "loading" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_closed_days", { p_restaurant_id: restaurantId }).then(({ data, error }) => {
      if (!active) return;
      try { if (error) throw error; setDays(parseClosedDays(data)); } catch { setDays("error"); }
    });
    return () => { active = false; };
  }, [restaurantId, attempt]);

  return <section className="closed-days-section" aria-labelledby="closed-days" aria-busy={days === "loading"}>
    <HelpTitle id="closed-days" title="Dias fechados"
      help="O valor é o que os motoboys cobraram na porta. Ficam aqui os últimos 60 fechamentos, os automáticos e os feitos à mão." />
    <div className="setting-list">
      {days === "loading" ? <p className="setting-empty">Carregando os dias fechados…</p>
        : days === "error" ? <p className="setting-empty" role="alert">Não foi possível carregar os dias fechados.{" "}
          <button type="button" className="text-button" onClick={() => { setDays("loading"); setAttempt(n => n + 1); }}>Tentar de novo</button></p>
          : days.length === 0 ? <p className="setting-empty">Nenhum dia fechado ainda. O resumo de cada dia fica guardado aqui.</p>
            : <ul className="closed-days">{(all ? days : days.slice(0, FIRST)).map(day => <li key={day.id}>
              <button type="button" onClick={() => setOpen(day.id)}>
                <strong>{dayTitle(day.closedAt)}</strong><b>{formatMoney(day.collectedCents)}</b>
                <span>Fechado {day.automatic ? "sozinho" : `por ${day.closedBy}`} às {storeTime(day.closedAt)}{day.corrected && " · corrigido"}</span>
                <span>{counted(day.deliveries, "entrega", "entregas")}</span>
                <i aria-hidden="true">›</i>
              </button></li>)}</ul>}
    </div>
    {Array.isArray(days) && days.length > FIRST && <button type="button" className="text-button closed-days-all" aria-expanded={all}
      onClick={() => setAll(!all)}>{all ? "Mostrar só os últimos" : `Ver todos os ${days.length}`}</button>}
    {open && <DaySummaryDialog key={open} restaurantId={restaurantId} closeId={open} onClose={() => setOpen(null)} onCorrected={() => setAttempt(n => n + 1)} />}
  </section>;
}
