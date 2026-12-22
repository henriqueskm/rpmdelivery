import type { ReactNode } from "react";
import { Icon } from "../ui";
import type { MapDrawer } from "./view-state";

const TABS: { id: MapDrawer; label: string; icon: "orders" | "route" | "map" | "courier" }[] = [
  { id: "orders", label: "Pedidos", icon: "orders" }, { id: "builder", label: "Montagem", icon: "route" },
  { id: "routes", label: "Rotas", icon: "map" }, { id: "couriers", label: "Motoboys", icon: "courier" },
];

/** The side tabs (at the bottom on phones) and the one that is open. [badges]: number and what it counts. */
export function MapTabs({ open, badges, onToggle, children }: {
  open: MapDrawer | null; badges: Partial<Record<MapDrawer, { count: number; label: string }>>;
  onToggle: (tab: MapDrawer | null) => void; children: ReactNode;
}) {
  const label = TABS.find(tab => tab.id === open)?.label;
  function close() {
    onToggle(null);
    document.getElementById(`ops-map-tab-${open}`)?.focus();
  }
  return <>
    <nav className="ops-map-tabs" aria-label="Abas da operação">
      {TABS.map(tab => {
        const badge = badges[tab.id];
        return <button key={tab.id} id={`ops-map-tab-${tab.id}`} type="button" aria-expanded={open === tab.id}
          aria-controls={open === tab.id ? "ops-map-drawer" : undefined}
          onClick={() => onToggle(open === tab.id ? null : tab.id)}>
          <Icon name={tab.icon} />{tab.label}
          {!!badge?.count && <span className="ops-tab-count" data-tab={tab.id}>{badge.count}<span className="ops-visually-hidden"> {badge.label}</span></span>}
        </button>;
      })}
    </nav>
    {open && <section key={open} id="ops-map-drawer" className="ops-panel is-active ops-map-drawer" data-tab={open} aria-label={label}>
      {children}
      <button type="button" className="ops-map-close" aria-label={`Fechar ${label}`} onClick={close}>×</button>
    </section>}
  </>;
}
