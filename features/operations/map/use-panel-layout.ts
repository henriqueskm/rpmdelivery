"use client";
import { useCallback, useState } from "react";

/** "columns" is the panel as it always was; "map" puts the map over the whole screen. */
export type PanelLayout = "columns" | "map";
export const PANEL_LAYOUT_KEY = "rpm:panel-layout";

// Per computer, like the sound and the printer. The panel shows it only with real data, which loads in the
// browser; the outline that comes before it is corrected on its own (panel-skeleton.tsx).
export function readPanelLayout(): PanelLayout {
  if (typeof window === "undefined") return "columns";
  try { return window.localStorage.getItem(PANEL_LAYOUT_KEY) === "map" ? "map" : "columns"; } catch { return "columns"; }
}

export function usePanelLayout() {
  const [layout, setLayoutState] = useState(readPanelLayout);
  const setLayout = useCallback((next: PanelLayout) => {
    try { window.localStorage.setItem(PANEL_LAYOUT_KEY, next); } catch { /* private mode: this visit only */ }
    setLayoutState(next);
  }, []);
  return [layout, setLayout] as const;
}
