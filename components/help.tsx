"use client";
import { useId, useState, type ReactNode } from "react";
import "./help.css";

/**
 * An explanation shown only when asked for: the "?" beside a name, and the text it opens. The caller places
 * both (`button` next to the name, `explanation` under the line).
 */
export function useHelp(name: string, help: ReactNode): { button: ReactNode; explanation: ReactNode } {
  const [open, setOpen] = useState(false);
  const id = useId();
  function toggle() {
    setOpen(!open);
    // Low on a small screen the explanation may open below the edge.
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "nearest" }));
  }
  return {
    button: <button type="button" className="help-button" aria-expanded={open} aria-controls={id} aria-label={`O que é: ${name}`}
      onClick={toggle}><span aria-hidden="true">?</span></button>,
    explanation: <p id={id} className="help-text" hidden={!open}>{help}</p>,
  };
}

/** A page's or a section's title. `aside`: what sits at the end of the line, such as a small action. */
export function HelpTitle({ level: Heading = "h2", title, id, help, aside }: {
  level?: "h1" | "h2" | "h3"; title: string; id?: string; help?: ReactNode; aside?: ReactNode;
}) {
  const { button, explanation } = useHelp(title, help);
  return <div className="help-title" data-level={Heading}>
    <Heading id={id}>{title}</Heading>{help && button}{aside && <div className="help-title-aside">{aside}</div>}
    {help && explanation}
  </div>;
}
