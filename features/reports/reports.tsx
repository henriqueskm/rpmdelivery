"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { HelpTitle } from "@/components/help";
import { CardsSkeleton, WorkspaceStatus } from "@/components/workspace-status";
import { ClosedDays } from "@/features/day-close/closed-days";
import { useWorkspace } from "@/hooks/use-workspace";
import { getSupabase } from "@/lib/supabase/client";
import {
  NEIGHBORHOOD_LIMIT, PERIODS, lateShare, minutesText, parseReport, periodText, withoutPin, type DeliveryReport,
} from "./report";
import "@/features/invitations/invitations.css";
import "@/components/settings-list.css";
import "./reports.css";

// Mapbox only loads in the browser, and only when there is something to show.
const HeatMap = dynamic(() => import("./heat-map").then(m => m.HeatMap), {
  ssr: false, loading: () => <div className="reports-map-canvas" aria-hidden="true" />,
});

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; report: DeliveryReport };

const number = (n: number) => n.toLocaleString("pt-BR");
const deliveries = (n: number) => n === 1 ? "1 entrega" : `${number(n)} entregas`;
/** Kept on one line. */
const notDelivered = (n: number) => (n === 1 ? "1 não entregue" : `${number(n)} não entregues`).replaceAll(" ", "\u00a0");

/**
 * "Relatórios": how long the deliveries take, how many were late, by courier and by bairro, and a
 * heat map of where the store delivers. Any member of the store reads it.
 */
export function Reports() {
  const { state, retry } = useWorkspace("dashboard");
  const restaurantId = state.status === "ready" ? state.restaurant?.id : undefined;
  const [days, setDays] = useState<number>(7);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!restaurantId) return;
    let active = true;
    void getSupabase().rpc("get_delivery_report", { p_restaurant_id: restaurantId, p_days: days }).then(({ data, error }) => {
      if (!active) return;
      const report = error ? null : parseReport(data);
      setLoad(report ? { status: "ready", report } : { status: "error" });
    });
    return () => { active = false; };
  }, [restaurantId, days, attempt]);

  if (state.status !== "ready" || !state.restaurant)
    return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} />;

  const choose = (next: number) => { if (next !== days) { setLoad({ status: "loading" }); setDays(next); } };
  const report = load.status === "ready" ? load.report : null;

  return <main className="invite-page store-screen reports-page">
    <header className="invite-header"><Brand href="/dashboard" /><nav><Link href="/dashboard">Voltar à operação</Link><span>{state.restaurant.name}</span></nav></header>
    <HelpTitle level="h1" title="Relatórios"
      help="Quanto tempo as entregas levam, quantas atrasaram, e onde a loja mais entrega. Conta cada entrega no dia em que o motoboy a confirmou." />

    <ClosedDays restaurantId={state.restaurant.id} />

    <div className="reports-when">
      <div className="segments" role="group" aria-label="Período">
        {PERIODS.map(period => <button key={period.days} type="button" aria-pressed={days === period.days}
          onClick={() => choose(period.days)}>{period.label}</button>)}
      </div>
      {report && <p className="reports-period">{periodText(report)}</p>}
    </div>

    {load.status === "loading" && <CardsSkeleton label="Carregando o relatório…" />}
    {load.status === "error" && <div className="notice error invite-section" role="alert">
      Não foi possível carregar o relatório.{" "}
      <button type="button" className="text-button" onClick={() => { setLoad({ status: "loading" }); setAttempt(n => n + 1); }}>Tentar de novo</button>
    </div>}

    {report && <section aria-label="Resumo" className="reports-section">
      {report.summary.delivered === 0 && report.summary.failed === 0
        ? <p className="reports-empty">Nenhuma entrega neste período.</p>
        : <dl className="reports-tiles">
          <div className="reports-tile">
            <dt>Entregas</dt>
            <dd>{number(report.summary.delivered)}</dd>
            <dd className="reports-tile-note">{report.summary.failed
              ? notDelivered(report.summary.failed)
              : "Todas entregues"}</dd>
          </div>
          <div className="reports-tile">
            <dt>Tempo médio</dt>
            <dd>{minutesText(report.summary.avgMinutes)}</dd>
            <dd className="reports-tile-note">{minutesText(report.summary.avgStoreMinutes)} na loja · {minutesText(report.summary.avgStreetMinutes)} na rua</dd>
          </div>
          <div className={`reports-tile${report.summary.late ? " reports-tile-late" : ""}`}>
            <dt>Atrasadas</dt>
            <dd>{number(report.summary.late)} <small>({lateShare(report.summary.late, report.summary.delivered)})</small></dd>
            <dd className="reports-tile-note">{report.summary.late
              ? `Em média ${minutesText(report.summary.avgLateMinutes)} depois do prazo`
              : "Todas no prazo"}</dd>
          </div>
        </dl>}
    </section>}

    {report && report.couriers.length > 0 && <section className="reports-section" aria-labelledby="reports-couriers">
      <h2 id="reports-couriers" className="group-title">Por motoboy</h2>
      <div className="setting-list reports-table-wrap">
        <table className="reports-table">
          <thead><tr>
            <th scope="col">Motoboy</th><th scope="col">Entregas</th><th scope="col" className="reports-wide">Não entregues</th>
            <th scope="col">Tempo médio</th><th scope="col" className="reports-wide">Na rua</th><th scope="col">Atrasadas</th>
          </tr></thead>
          <tbody>{report.couriers.map((row, index) => <tr key={`${row.name}-${index}`}>
            <th scope="row">{row.name}<span className="reports-narrow">{minutesText(row.avgStreetMinutes)} na rua{row.failed > 0 && ` · ${notDelivered(row.failed)}`}</span></th>
            <td>{number(row.delivered)}</td><td className="reports-wide">{number(row.failed)}</td>
            <td>{minutesText(row.avgMinutes)}</td><td className="reports-wide">{minutesText(row.avgStreetMinutes)}</td>
            <td>{number(row.late)} <small>({lateShare(row.late, row.delivered)})</small></td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>}

    {report && report.neighborhoods.length > 0 && <section className="reports-section" aria-labelledby="reports-bairros">
      <h2 id="reports-bairros" className="group-title">Por bairro</h2>
      <div className="setting-list reports-table-wrap">
        <table className="reports-table">
          <thead><tr>
            <th scope="col">Bairro</th><th scope="col">Entregas</th><th scope="col">Tempo médio</th><th scope="col">Atrasadas</th>
          </tr></thead>
          <tbody>{report.neighborhoods.map((row, index) => <tr key={`${row.name ?? ""}-${index}`}>
            <th scope="row">{row.name ?? <em>Sem bairro</em>}</th><td>{number(row.delivered)}</td>
            <td>{minutesText(row.avgMinutes)}</td><td>{number(row.late)} <small>({lateShare(row.late, row.delivered)})</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      {report.neighborhoods.length >= NEIGHBORHOOD_LIMIT && <p className="reports-more">Mostrando os {NEIGHBORHOOD_LIMIT} bairros com mais entregas.</p>}
    </section>}

    {report && report.summary.delivered > 0 && <section className="reports-section" aria-labelledby="reports-map">
      <HelpTitle id="reports-map" title="Mapa de calor"
        help="Onde a loja mais entrega: quanto mais quente a cor, mais entregas. Os endereços aparecem arredondados a cerca de 100 m." />
      {report.spots.length > 0 ? <HeatMap spots={report.spots} /> : <p className="reports-map-off">Nenhuma entrega com ponto no mapa neste período.</p>}
      <div className="reports-map-legend">
        {report.spots.length > 0 && <>
          <span aria-hidden="true">Poucas</span><span className="reports-map-scale" aria-hidden="true" /><span aria-hidden="true">Muitas entregas</span>
        </>}
        {withoutPin(report) > 0 && <p>{deliveries(withoutPin(report))} sem ponto no mapa {withoutPin(report) === 1 ? "conta" : "contam"} só nos números.</p>}
      </div>
    </section>}
  </main>;
}
