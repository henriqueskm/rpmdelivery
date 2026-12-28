"use client";
import type { ReactNode } from "react";
import { minutesTo, storeTime, type DayNotice, type DaySchedule } from "./schedule";
import { shortNames } from "./summary-text";
import "./day-notice.css";

/** What of the panel the notice talks about. */
export type DayOnPanel = {
  /** In line at the store: their shift ends with the day. */
  inLine: string[];
  onRoute: string[];
  /** Without a route, the oldest first. */
  waiting: { id: string; reference: string; neighborhood: string; customer: string; minutes: number }[];
};
type Actions = { postpone: () => void; restore: () => void; closeNow: () => void; closeAnyway: () => void; showOrder: (id: string) => void; dismiss: () => void };

const ago = (minutes: number) => minutes < 60 ? `há ${minutes} min` : `há ${Math.floor(minutes / 60)} h ${minutes % 60} min`;

/** The automatic close, announced over the panel: about to happen, or held by an order or by a courier. */
export function DayNoticeCard({ notice, schedule, panel, now, pending, error, actions }: {
  notice: DayNotice; schedule: DaySchedule; panel: DayOnPanel; now: number; pending: boolean; error: string; actions: Actions;
}) {
  const { title, body, buttons, small } = content(notice, schedule, panel, now, pending, actions);
  return <aside className="ops-day-notice" data-warning={notice === "orders" || undefined} aria-labelledby="ops-day-notice-title">
    <button type="button" className="ops-day-notice-close" aria-label="Fechar este aviso" onClick={actions.dismiss}>×</button>
    <div className="ops-day-notice-text">
      <h2 id="ops-day-notice-title" role="status">{title}</h2>
      {body}
      {small && <small>{small}</small>}
      {error && <p className="ops-day-notice-error" role="alert">{error}</p>}
    </div>
    <div className="ops-day-notice-actions">{buttons}</div>
  </aside>;
}

function content(notice: DayNotice, schedule: DaySchedule, panel: DayOnPanel, now: number, pending: boolean, actions: Actions):
  { title: string; body: ReactNode; buttons: ReactNode; small?: string } {
  const button = (text: string, run: () => void, main = false) =>
    <button type="button" className={main ? "ops-primary" : undefined} disabled={pending} onClick={run}>{text}</button>;
  const { inLine, onRoute, waiting } = panel;
  switch (notice) {
    case "soon": {
      const minutes = minutesTo(schedule.dueAt, now);
      return {
        title: `O dia fecha às ${storeTime(schedule.dueAt)}`,
        body: <p>{minutes === 1 ? "Falta 1 minuto." : `Faltam ${minutes} minutos.`}
          {inLine.length > 0 && ` ${inLine.length === 1 ? `O turno de ${inLine[0]} termina` : `Os turnos de ${shortNames(inLine)} terminam`} junto.`}
          {onRoute.length > 0 && ` Antes de fechar, espera ${shortNames(onRoute)} voltar${onRoute.length > 1 ? "em" : ""} da rua.`}</p>,
        buttons: <>{button("Adiar 30 min", actions.postpone, true)}{button("Tudo bem", actions.dismiss)}</>,
      };
    }
    case "postponed": {
      const planned = storeTime(schedule.plannedAt);
      return {
        title: `Fechamento adiado para ${storeTime(schedule.dueAt)}`,
        body: <p>Só por hoje. No próximo dia volta para {planned}.</p>,
        buttons: button(`Voltar para ${planned}`, actions.restore),
      };
    }
    case "routes":
      return {
        title: onRoute.length ? `Esperando ${shortNames(onRoute)} para fechar o dia` : "Esperando a volta da rua para fechar o dia",
        body: <p>O dia fecha sozinho depois das entregas e da volta para a loja.</p>,
        buttons: <>{button("Fechar agora", actions.closeNow)}{button("Adiar 30 min", actions.postpone)}</>,
        small: "Fechando agora, o turno na rua continua e o que ainda for entregue entra no próximo resumo.",
      };
    case "orders": {
      const first = waiting[0];
      return {
        title: waiting.length > 1 ? `O dia não fechou: ${waiting.length} pedidos sem rota` : "O dia não fechou: 1 pedido sem rota",
        body: first && <div className="ops-day-notice-order"><p dir="auto"><strong>#{first.reference}{first.neighborhood && ` · ${first.neighborhood}`}</strong>
          {first.customer}</p><em>{ago(first.minutes)}</em></div>,
        buttons: <>{first && button("Ver pedido", () => actions.showOrder(first.id), true)}{button("Fechar assim mesmo", actions.closeAnyway)}{button("Adiar 30 min", actions.postpone)}</>,
        small: `Quando ${waiting.length > 1 ? "saírem ou forem cancelados" : "ele sair ou for cancelado"}, o dia fecha sozinho. Sem resposta até ${storeTime(schedule.limitAt)}, fecha e ${waiting.length > 1 ? "os pedidos aparecem" : "o pedido aparece"} no resumo.`,
      };
    }
  }
}
