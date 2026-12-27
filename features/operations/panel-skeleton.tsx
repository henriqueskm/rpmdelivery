"use client";
import { useSyncExternalStore } from "react";
import { Brand } from "@/components/brand";
import { readPanelLayout } from "./map/use-panel-layout";
import "@/components/skeleton.css";
import "./panel-skeleton.css";

const never = () => () => {};
const columns = [5, 3, 4];

/** The outline of the panel, in the layout chosen on this computer, while the first board is on its way. */
export function PanelSkeleton() {
  const layout = useSyncExternalStore(never, readPanelLayout, () => "columns" as const);
  return (
    <div className="ops-body panel-skeleton">
      <p className="skeleton-status" role="status">Carregando a operação da loja…</p>
      {layout === "map" ? <span className="skeleton panel-skeleton-map" aria-hidden="true" /> : (
        <div className="ops-workspace" aria-hidden="true">
          {columns.map((rows, index) => (
            <div key={rows} className={`ops-panel ${index === 0 ? "is-active" : ""}`}>
              <div className="ops-panel-heading"><span className="skeleton panel-skeleton-heading" /></div>
              <div className="ops-panel-scroll">
                {Array.from({ length: rows }, (_, row) => <span key={row} className="skeleton panel-skeleton-row" />)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Before the store is known: the same outline under a header still without a name. */
export function PanelPageSkeleton() {
  return (
    <main className="operations">
      <header className="ops-header">
        <Brand href="/dashboard" />
        <span className="skeleton panel-skeleton-account" aria-hidden="true" />
      </header>
      <PanelSkeleton />
    </main>
  );
}
