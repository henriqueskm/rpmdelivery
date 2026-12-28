"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import type { Board } from "@/features/operations/live/board";
import { errorMessage } from "@/features/operations/live/commands";
import type { Confirmation } from "@/features/operations/live/confirm-dialog";
import type { DemoState } from "@/features/operations/model";
import { getSupabase } from "@/lib/supabase/client";
import { DayCloseDialog, type DayCloseHandle } from "./day-close-dialog";
import { DayNoticeCard, type DayOnPanel } from "./day-notice";
import { dayNotice } from "./schedule";
import { counted, shortNames } from "./summary-text";

const DaySummaryDialog = dynamic(() => import("./day-summary-dialog"), { ssr: false });

type Live = { restaurantId: string; board: Board; receivedAt: number; refresh: () => Promise<void> };

/**
 * The end of the day in the panel: "Fechar o dia" by hand, what the automatic close announces, and the
 * summary, which opens by itself after an automatic close until someone at the store closes it.
 */
export function DayCloseCenter({ live, state, now, quiet, ref, ask, ring, onShowOrder }: {
  live: Live; state: DemoState; now: number;
  /** Something more urgent is in the notice's place. */
  quiet: boolean;
  ref?: Ref<DayCloseHandle>;
  ask: (question: Confirmation) => void;
  /** The panel's sound, when the store turned it on. */
  ring: () => void;
  onShowOrder: (deliveryId: string) => void;
}) {
  const { restaurantId, board, receivedAt, refresh } = live;
  const [summary, setSummary] = useState<string | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);

  // The summary waits while the store has something else open; the next read of the board tries again.
  const unseen = board.daySummary && board.daySummary !== seen ? board.daySummary : null;
  useEffect(() => {
    if (!unseen) return;
    const timer = setTimeout(() => { if (!document.querySelector("dialog[open]")) setSummary(unseen); });
    return () => clearTimeout(timer);
  }, [unseen, receivedAt]);

  const schedule = board.dayClose;
  const serverNow = now + Date.parse(board.serverNow) - receivedAt;
  const notice = dayNotice(schedule, serverNow);
  const key = notice && `${notice}:${schedule?.dueAt}`;
  const rung = useRef<string | null>(null);
  useEffect(() => {
    if (!key || key === rung.current) return;
    rung.current = key;
    if (notice === "soon" || notice === "orders") ring();
  }, [key, notice, ring]);

  const panel = useMemo((): DayOnPanel => {
    const out = new Set(state.routes.filter(r => r.status !== "COMPLETED").map(r => r.courierId));
    // Every courier of the board has an open shift.
    const names = (onRoute: boolean) => state.couriers.filter(c => out.has(c.id) === onRoute).map(c => c.name);
    return {
      inLine: names(false), onRoute: names(true),
      waiting: state.orders.filter(o => o.delivery === "WAITING").sort((a, b) => a.orderedAt - b.orderedAt)
        .map(o => ({ id: o.id, reference: o.reference, neighborhood: o.neighborhood, customer: o.customer, minutes: Math.max(0, Math.floor((now - o.orderedAt) / 60_000)) })),
    };
  }, [state, now]);

  async function run(command: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>, done?: (answer: unknown) => void) {
    if (pending) return;
    setPending(true); setError("");
    const { data, error: failure } = await command();
    if (failure) setError(errorMessage(failure));
    else { done?.(data); await refresh(); }
    setPending(false);
  }
  function closeDay() {
    // The same id if the answer is lost and the store presses again: one close, never two.
    const id = requestId.current ??= crypto.randomUUID();
    void run(() => getSupabase().rpc("close_store_day", { p_restaurant_id: restaurantId, p_request_id: id }), answer => {
      requestId.current = null;
      setSummary((answer as { closeId: string }).closeId);
    });
  }
  /** Closing ends shifts and cannot be undone: it always asks. */
  function askToClose(consequence: string) {
    const { inLine, onRoute } = panel;
    ask({ title: "Fechar o dia agora?", action: "Fechar o dia", run: closeDay, body: [
      inLine.length > 0 && `${counted(inLine.length, "turno termina", "turnos terminam")} agora.`,
      onRoute.length > 0 && `${shortNames(onRoute)} continua${onRoute.length > 1 ? "m" : ""} em turno até voltar.`,
      consequence].filter(Boolean).join(" ") });
  }
  function leaveSummary() {
    if (summary && summary === board.daySummary) {
      setSeen(summary);
      // Not saved: it opens again the next time the panel is opened.
      void getSupabase().rpc("mark_day_close_seen", { p_restaurant_id: restaurantId, p_close_id: summary }).then(() => {});
    }
    setSummary(null);
  }

  return <>
    {schedule && notice && key !== dismissed && !quiet && !summary && <DayNoticeCard notice={notice} schedule={schedule} panel={panel}
      now={serverNow} pending={pending} error={error} actions={{
        postpone: () => void run(() => getSupabase().rpc("postpone_day_close", { p_restaurant_id: restaurantId, p_due_at: schedule.dueAt })),
        restore: () => void run(() => getSupabase().rpc("restore_day_close", { p_restaurant_id: restaurantId })),
        closeNow: () => askToClose("O que ainda for entregue entra no próximo resumo."),
        closeAnyway: () => askToClose(`${counted(panel.waiting.length, "pedido fica", "pedidos ficam")} sem rota e ${panel.waiting.length === 1 ? "continua" : "continuam"} no painel.`),
        showOrder: id => { setDismissed(key); onShowOrder(id); },
        dismiss: () => {
          setError(""); setDismissed(key);
          // The button pressed is gone: the keyboard goes on from the top line, as with the occurrences.
          requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".ops-alert-count")?.focus());
        },
      }} />}
    <DayCloseDialog restaurantId={restaurantId} ref={ref} onClosed={() => void refresh()} onSummary={setSummary} />
    {summary && <DaySummaryDialog key={summary} restaurantId={restaurantId} closeId={summary} onClose={leaveSummary} />}
  </>;
}
