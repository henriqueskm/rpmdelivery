"use client";
import type { ReactNode } from "react";
import "./settings-list.css";

/**
 * Asks before something that cannot be undone, in the place of the button that was pressed. The safe answer
 * gets the focus; the button that opened it should take the focus back on "Cancelar".
 */
export function AskFirst({ label, question, children, yes, pending = false, onYes, onCancel }: {
  label: string; question: string;
  /** What stops working. */
  children: ReactNode;
  yes: string; pending?: boolean; onYes: () => void; onCancel: () => void;
}) {
  return <div className="ask-first" role="group" aria-label={label}>
    <p><strong>{question}</strong> {children}</p>
    <div className="ask-first-answers">
      <button type="button" className="button invite-secondary" autoFocus disabled={pending} onClick={onCancel}>Cancelar</button>
      <button type="button" className="button ask-first-yes" disabled={pending} onClick={onYes}>{pending ? "Aguarde…" : yes}</button>
    </div>
  </div>;
}
