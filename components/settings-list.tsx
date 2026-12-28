"use client";
import type { InputHTMLAttributes, ReactNode } from "react";
import { useHelp } from "./help";
import "./settings-list.css";

/** One line of a settings list: its name (with a "?" when there is something to explain) and its control. */
export function SettingRow({ name, id, help, sub, note, error, wide, stack, children }: {
  name: string;
  /** The control's id: the name becomes its label. */
  id?: string;
  help?: string;
  /** The line belongs to the one above it. */
  sub?: boolean;
  /** Always in sight, under the name: only what the store must know before using the control. */
  note?: ReactNode;
  /** What is wrong with the value typed. */
  error?: string | false;
  /** The control takes a line of its own. */
  wide?: boolean;
  /** Only on phones does the control take a line of its own. */
  stack?: boolean;
  children: ReactNode;
}) {
  const { button, explanation } = useHelp(name, help);
  return <div className="setting-row" data-sub={sub || undefined} data-wide={wide || undefined} data-stack={stack || undefined}>
    <div className="setting-name">{id ? <label htmlFor={id}>{name}</label> : <span>{name}</span>}{help && button}</div>
    <div className="setting-control">{children}</div>
    {note && <p className="setting-note">{note}</p>}
    {error && <p id={id && `${id}-error`} className="setting-error">{error}</p>}
    {help && explanation}
  </div>;
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { id: string; invalid?: boolean };

/** A short number with its unit beside it. */
export function NumberInput({ unit, invalid, ...props }: InputProps & { unit: string }) {
  return <span className="setting-number">
    <input {...props} aria-invalid={invalid || undefined}
      aria-describedby={`${props.id}-unit${invalid ? ` ${props.id}-error` : ""}`} />
    <span id={`${props.id}-unit`}>{unit}</span>
  </span>;
}

export function TextInput({ invalid, ...props }: InputProps) {
  return <input {...props} className="setting-text" aria-invalid={invalid || undefined}
    aria-describedby={invalid ? `${props.id}-error` : undefined} />;
}
