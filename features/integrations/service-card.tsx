"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { AskFirst } from "@/components/ask-first";

/** Two letters or a drawing: no brand's logo is used without its permission. */
export type ServiceMark = ReactNode;

/**
 * One system on the Integrações page, closed to a line: its mark, its name, what is happening and whether it
 * is on. Opening the line shows how to link it, or what is set once linked.
 */
export function ServiceCard({ id, name, mark, state, busy, needsAction = false, children }: {
  id: string;
  name: string;
  mark: ServiceMark;
  state: { label: string; tone: "off" | "on" | "warning" | "paused" | "pending" | "soon"; detail: string | null };
  busy?: boolean;
  /** Something waits for the store here: open until the store closes it. */
  needsAction?: boolean;
  /** Nothing to open when missing. */
  children?: ReactNode;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const card = useRef<HTMLElement>(null);
  const body = useId();
  const open = chosen ?? needsAction;
  const line = <>
    <span className="service-mark" data-tone={state.tone} aria-hidden="true">{mark}</span>
    <span className="service-text">
      <span id={id} className="service-name">{name}</span>
      {state.detail && <span className="service-detail">{state.detail}</span>}
    </span>
    <span className="service-state" data-tone={state.tone}>{state.label}</span>
  </>;

  return <section ref={card} className="service" aria-labelledby={id} aria-busy={busy} data-open={(open && !!children) || undefined}>
    <h3>{children ? <button type="button" className="service-line" aria-expanded={open} aria-controls={body}
      onClick={() => {
        setChosen(!open);
        requestAnimationFrame(() => card.current?.scrollIntoView({ block: "nearest" }));
      }}>{line}<Chevron /></button> : <span className="service-line">{line}</span>}</h3>
    {/* Kept while closed: what was typed, or a credential shown only once, must survive. */}
    {children && <div id={body} className="service-body" hidden={!open}>{children}</div>}
  </section>;
}

function Chevron() {
  return <svg className="service-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>;
}

/** What to do, in order. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="service-steps">{children}</ol>;
}

/** Pausar / Ligar de novo and Desligar, which asks first. */
export function ServiceActions({ name, paused, canPause = true, pending, warning, onPause, onDisconnect }: {
  name: string; paused: boolean; canPause?: boolean; pending: boolean;
  /** What stops when it is turned off. */
  warning: string;
  onPause: () => void; onDisconnect: () => void;
}) {
  // null: not asked yet; false: asked and given up, so the focus goes back to "Desligar".
  const [confirming, setConfirming] = useState<boolean | null>(null);
  if (confirming) return <AskFirst label={`Desligar ${name}`} question={`Desligar ${name}?`} yes="Sim, desligar" pending={pending}
    onYes={onDisconnect} onCancel={() => setConfirming(false)}>{warning}</AskFirst>;
  return <div className="service-actions">
    {canPause && <button type="button" className="button invite-secondary" disabled={pending} onClick={onPause}>{paused ? "Ligar de novo" : "Pausar"}</button>}
    <button type="button" className="text-button" autoFocus={confirming === false} disabled={pending}
      onClick={() => setConfirming(true)}>Desligar</button>
  </div>;
}
