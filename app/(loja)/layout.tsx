import type { ReactNode } from "react";
import { StoreShell } from "@/features/shell/store-shell";

/** The store's pages share one shell, so the dispatch panel (and its map) stays open behind them. */
export default function StoreLayout({ children }: { children: ReactNode }) {
  return <StoreShell>{children}</StoreShell>;
}
