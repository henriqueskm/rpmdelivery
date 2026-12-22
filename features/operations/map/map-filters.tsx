import type { MapFilter, MapFilters as Filters } from "./view-state";

const FILTERS: { id: MapFilter; label: string; short: string }[] = [
  { id: "waiting", label: "Aguardando despacho", short: "Aguardando" },
  { id: "builder", label: "Montagem de rota", short: "Montagem" },
  { id: "routes", label: "Acompanhar rotas", short: "Rotas" },
];

/** The three big switches over the map: what it shows, any combination. Always on the top line. */
export function MapFilters({ filters, counts, onToggle }: {
  filters: Filters; counts: Record<MapFilter, number>; onToggle: (filter: MapFilter) => void;
}) {
  return <div className="ops-map-filters" role="group" aria-label="O que aparece no mapa">
    {FILTERS.map(({ id, label, short }) => <button key={id} type="button" data-filter={id} aria-pressed={filters[id]}
      aria-label={`${label} no mapa, ${counts[id]}`} onClick={() => onToggle(id)}>
      <span className="is-long">{label}</span><span className="is-short">{short}</span><b>{counts[id]}</b>
    </button>)}
  </div>;
}
