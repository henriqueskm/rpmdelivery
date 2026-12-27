"use client";
import { createContext, useContext } from "react";

export const PANEL_PATH = "/dashboard";

export type Shell = {
  /** Where the panel draws the store's side menu; null until the shell is on screen. */
  slot: HTMLElement | null;
  /** The page on screen: PANEL_PATH, or the one open over the panel. */
  path: string;
  openMenu: () => void;
  /** Closes the menu and any page open over the panel, then runs [then] (a dialog of the panel). */
  backToPanel: (then?: () => void) => void;
  /** Runs [go] now, or after the store agrees to lose what was typed on the open page. */
  leavePage: (go: () => void) => void;
  /** Goes up each time the store comes back to the panel: what was read once is read again. */
  returns: number;
};

export const ShellContext = createContext<Shell>({
  slot: null, path: PANEL_PATH, openMenu: () => {}, backToPanel: then => then?.(), leavePage: go => go(), returns: 0,
});

export const useShell = () => useContext(ShellContext);
