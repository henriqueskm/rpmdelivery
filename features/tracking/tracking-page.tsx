"use client";
import { useSyncExternalStore } from "react";
import { Brand } from "@/components/brand";
import {
  TRACKING_STEPS, arrivalMinutes, clockTime, refreshSeconds, stopsBeforeText, trackingTime, trackingView, type Tracking,
} from "@/lib/tracking/view";
import { TrackingChat } from "./tracking-chat";
import { TrackingMap } from "./tracking-map";
import { TrackingMascot } from "./tracking-mascot";
import { useTracking } from "./use-tracking";
import "./tracking.css";

export function TrackingPage({ token }: { token: string }) {
  const { state, retry } = useTracking(token);
  return (
    <main className="tracking-page">
      <header className="tracking-header"><Brand /></header>
      {state.phase === "loading" && (
        <p className="tracking-loading" role="status"><span className="spinner dark" />Carregando seu pedido…</p>
      )}
      {state.phase === "not-found" && (
        <section className="tracking-card">
          <h1>Link não encontrado</h1>
          <p>O link pode ter expirado ou estar incompleto. Confira a mensagem que você recebeu ou fale com a loja.</p>
        </section>
      )}
      {state.phase === "error" && (
        <section className="tracking-card" role="alert">
          <h1>Não foi possível carregar</h1>
          <p>Confira sua conexão e tente de novo.</p>
          <button type="button" className="button primary tracking-retry" onClick={retry}>Tentar novamente</button>
        </section>
      )}
      {state.phase === "ready" && <TrackingDetails token={token} tracking={state.tracking} offline={state.offline} />}
    </main>
  );
}

function TrackingDetails({ token, tracking, offline }: { token: string; tracking: Tracking; offline: boolean }) {
  const view = trackingView(tracking);
  const stops = tracking.status === "ON_ROUTE" ? stopsBeforeText(tracking.stopsBefore) : null;
  const live = refreshSeconds(tracking.status) !== null;
  return (
    <>
      <section className={`tracking-card tone-${view.tone}`} aria-live="polite">
        <span className="eyebrow tracking-store">Pedido de {tracking.restaurantName}</span>
        <h1>{view.title}</h1>
        {view.step !== null && <TrackingSteps tracking={tracking} current={view.step} />}
        <TrackingTimeLine tracking={tracking} offline={offline} />
        {/* The count says it shorter than the sentence: one or the other, not both. */}
        {stops ? <p className="tracking-chip">{stops}</p> : <p>{view.detail}</p>}
        {tracking.deliveryCode && <DeliveryCode digits={tracking.deliveryCodeDigits} />}
      </section>
      {view.showMap && <TrackingMap courier={tracking.courier} courierArea={tracking.courierArea} courierWay={tracking.courierWay}
        destination={tracking.destination} store={tracking.store}
        distanceMeters={tracking.arrivedAt ? null : tracking.distanceMeters} />}
      {tracking.chat && <TrackingChat token={token} summary={tracking.chat} />}
      <TrackingMascot token={token} tracking={tracking} live={live} />
      {offline && <p className="notice error tracking-offline" role="status">Sem conexão. Tentando atualizar…</p>}
      <footer className="tracking-footer">
        {live ? "Esta página se atualiza sozinha." : "Acompanhamento encerrado."}
      </footer>
    </>
  );
}

/** What the customer says at the door. Without the digits (an older database), where to find them. */
function DeliveryCode({ digits }: { digits: string | null }) {
  if (!digits) return (
    <p className="tracking-code">
      <strong>Código de entrega:</strong> os 4 últimos números do seu telefone. Diga ao entregador na porta.
    </p>
  );
  return (
    <div className="tracking-code has-digits">
      <p><strong>Código de entrega</strong><span>Diga ao entregador só quando ele chegar.</span></p>
      <strong className="tracking-code-digits">{digits}</strong>
    </div>
  );
}

/** The steps as pictures, the current one larger (the title above already says it in words). */
function TrackingSteps({ tracking, current }: { tracking: Tracking; current: number }) {
  const delivered = tracking.status === "DELIVERED";
  return (
    <ol className="tracking-steps" aria-label="Etapas da entrega">
      {TRACKING_STEPS.map((label, index) => {
        const state = index < current || delivered ? "done" : index === current ? "current" : "pending";
        return (
          <li key={label} data-state={state} aria-current={state === "current" ? "step" : undefined}>
            {index > 0 && <span className="step-bar" aria-hidden="true" />}
            <span className="step-icon" title={label} aria-hidden="true">{STEP_ICONS[index]}</span>
            <span className="tracking-sr-only">
              {label}{state === "done" ? " (concluído)" : state === "current" ? " (agora)" : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// The promise moves on its own (it becomes "passou da previsão"): the clock, read every 30 s.
function subscribeClock(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  return () => window.clearInterval(timer);
}
const readClock = () => Math.floor(Date.now() / 30_000) * 30_000;

function TrackingTimeLine({ tracking, offline }: { tracking: Tracking; offline: boolean }) {
  const now = useSyncExternalStore(subscribeClock, readClock, () => 0);
  const time = now ? trackingTime(tracking, now) : null;
  const left = tracking.status !== "PREPARING" && tracking.status !== "DELIVERED" ? clockTime(tracking.startedAt) : null;
  // Without a connection a count of minutes would stand still.
  const minutes = offline ? null : arrivalMinutes(tracking);
  if (!time && !left && !minutes) return null;
  return (
    <div className="tracking-time">
      {minutes && <p className="tracking-time-main is-arrival"><span>Chega em cerca de</span> <strong>{minutes}</strong></p>}
      {/* With the courier on the way here, the store's promise steps back. */}
      {time && !minutes && <p className={time.late ? "tracking-time-main is-late" : "tracking-time-main"}>
        <span>{time.label}</span> <strong>{time.time}</strong>
      </p>}
      {(left || (time && minutes)) && <p className="tracking-time-left">
        {time && minutes && <><span className={time.late ? "is-late" : undefined}>{time.label} {time.time}</span>{left && " · "}</>}
        {left && <span>Saiu da loja às {left}</span>}
      </p>}
    </div>
  );
}

const ICON = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9,
  strokeLinecap: "round", strokeLinejoin: "round" } as const;

const STEP_ICONS = [
  // A pot with steam: in the kitchen.
  <svg key="preparo" {...ICON}><path d="M5 11h14v3.5a5.5 5.5 0 0 1-5.5 5.5h-3A5.5 5.5 0 0 1 5 14.5z" /><path d="M3 11h18" /><path d="M9.5 7.5c0-1.2 1-1.6 1-3M14 7.5c0-1.2 1-1.6 1-3" /></svg>,
  // The same rider as on the map and in the speech bubble.
  // eslint-disable-next-line @next/next/no-img-element -- a small static picture, no optimizer needed
  <img key="caminho" className="step-rider" src="/courier/rider-96.webp" alt="" width={40} height={41} decoding="async" />,
  // The customer's house.
  <svg key="proximo" {...ICON}><path d="M4 11.5 12 4.5l8 7" /><path d="M6 10v9.5h12V10" /><path d="M10 19.5V15h4v4.5" /></svg>,
  // The bag, checked.
  <svg key="entregue" {...ICON}><path d="M5 8.5h14l-1.2 11H6.2z" /><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" /><path d="m9.3 14 2 2 3.6-4" /></svg>,
];
