"use client";
import { useCallback, useState } from "react";

/** "columns" is the panel as it always was; "map" puts the map over the whole screen. */
export type PanelLayout = "columns" | "map";
const KEY = "rpm:panel-layout";

// Per computer, like the sound and the printer. Shown only with real data, which loads in the browser:
// no server render to match.
export function readPanelLayout(): PanelLayout {
  if (typeof window === "undefined") return "columns";
  try { return window.localStorage.getItem(KEY) === "map" ? "map" : "columns"; } catch { return "columns"; }
}

export function usePanelLayout() {
  const [layout, setLayoutState] = useState(readPanelLayout);
  const setLayout = useCallback((next: PanelLayout) => {
    try { window.localStorage.setItem(KEY, next); } catch { /* private mode: this visit only */ }
    setLayoutState(next);
  }, []);
  return [layout, setLayout] as const;
}
