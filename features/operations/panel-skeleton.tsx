"use client";
import { useSyncExternalStore } from "react";
import { Brand } from "@/components/brand";
import { InlineScript } from "@/components/inline-script";
import { PANEL_LAYOUT_KEY, readPanelLayout } from "./map/use-panel-layout";
import "@/components/skeleton.css";
import "./panel-skeleton.css";

const never = () => () => {};
const columns = [5, 3, 4];
// The server doesn't know the layout chosen on this computer and sends the columns: corrected before the first paint.
const markMap = `try{if(localStorage.getItem("${PANEL_LAYOUT_KEY}")==="map")document.currentScript.parentElement.classList.add("is-map")}catch(e){}`;

/** The page's class for the layout chosen on this computer. It decides which outline is seen (panel-skeleton.css). */
export function usePanelSkeletonClass() {
  const layout = useSyncExternalStore(never, readPanelLayout, () => "columns" as const);
  return layout === "map" ? "operations is-map" : "operations";
}

/** "Mapa inteiro" only: the buttons and filters that float on the top line. */
export function PanelHeaderSkeleton() {
  return <>
    <span className="panel-skeleton-float is-action" aria-hidden="true"><span className="skeleton" /></span>
    <span className="ops-map-filters" aria-hidden="true">
      {[0, 1, 2].map(filter => <span key={filter} className="panel-skeleton-float is-filter"><span className="skeleton" /></span>)}
    </span>
    <span className="panel-skeleton-tools" aria-hidden="true">
      {[0, 1, 2].map(tool => <span key={tool} className="panel-skeleton-float is-tool"><span className="skeleton" /></span>)}
    </span>
  </>;
}

/** The outline of the panel while the first board is on its way: the columns, or the map with its side tabs. */
export function PanelSkeleton() {
  return <>
    <div className="panel-skeleton-map" aria-hidden="true" />
    <div className="ops-map-tabs" aria-hidden="true">
      {[0, 1, 2, 3].map(tab => <span key={tab} className="panel-skeleton-tab"><span className="skeleton" /><span className="skeleton" /></span>)}
    </div>
    <div className="ops-body panel-skeleton">
      <p className="skeleton-status" role="status">Carregando a operação da loja…</p>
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
    </div>
  </>;
}

/** Before the store is known: the same outline under a header still without a name. */
export function PanelPageSkeleton() {
  return (
    <main className={usePanelSkeletonClass()} suppressHydrationWarning>
      <InlineScript html={markMap} />
      <header className="ops-header">
        <Brand href="/dashboard" />
        <PanelHeaderSkeleton />
        <div className="ops-account" aria-hidden="true"><span className="panel-skeleton-float is-account"><span className="skeleton" /></span></div>
      </header>
      <PanelSkeleton />
    </main>
  );
}
