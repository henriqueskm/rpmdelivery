"use client";
import { useState, type InputHTMLAttributes } from "react";
import "./switch.css";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role" | "className">;

/** Turns something on or off at once. A checkbox underneath: keyboard and screen readers get the real control. */
export function Switch(props: Props) {
  return <input {...props} type="checkbox" role="switch" className="switch" />;
}

/** A switch saved on the server: it moves right away, and goes back by itself if `checked` did not follow. */
export function SavedSwitch({ checked, save, ...props }: Omit<Props, "checked" | "onChange"> & {
  checked: boolean; save: (next: boolean) => Promise<unknown>;
}) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  return <Switch {...props} checked={wanted ?? checked} aria-busy={wanted !== null || undefined}
    onChange={event => {
      if (wanted !== null) return;
      setWanted(event.currentTarget.checked);
      void save(event.currentTarget.checked).finally(() => setWanted(null));
    }} />;
}
