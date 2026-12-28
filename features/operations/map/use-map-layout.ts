import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { editableOrders, type DemoState } from "../model";
import { mapRoutes } from "./map-routes";
import { useMapHover } from "./use-map-hover";
import { focusRoute, frameAgain, initialView, openDrawer, showFilter, toggleFilter, type MapDrawer, type MapFilter } from "./view-state";

const NO_PEEK: string[] = [];

/** The screen state of the "Mapa inteiro" layout, kept while the store goes from one tab to another. */
export function useMapLayout({ active, state, selected, editingId, onSelect, standIn }: {
  active: boolean; state: DemoState; selected: string[]; editingId?: string; onSelect: (ids: string[]) => void;
  /** What may be in the place of the open tab ("Sugestões de rota"): any other tab closes it. [back]: Escape had something to close in it. */
  standIn: { back: () => boolean; close: () => void };
}) {
  const [view, setView] = useState(initialView);
  const [peek, setPeek] = useState<string[]>(NO_PEEK);
  const [hover, onHover] = useMapHover();
  const [tapped, setTapped] = useState<string | null>(null);
  const orders = useMemo(() => editableOrders(state, editingId), [state, editingId]);
  const routes = useMemo(() => mapRoutes(state), [state]);
  // The route finished while it was alone on the map: back to all of them.
  const shown = view.routeId && !routes.some(route => route.id === view.routeId) ? { ...view, routeId: null } : view;

  const open = (drawer: MapDrawer | null) => { standIn.close(); setTapped(null); onHover(null); setPeek(NO_PEEK); setView(current => openDrawer(current, drawer)); };
  function select(ids: string[]) {
    if (ids.length > selected.length) setView(current => showFilter(current, "builder"));
    onSelect(ids);
  }
  const toggleOrder = (id: string) => {
    setTapped(null);
    select(selected.includes(id) ? selected.filter(other => other !== id) : [...selected, id]);
  };
  const focus = (id: string | null) => {
    if (id) standIn.close();
    setTapped(null);
    setView(current => focusRoute(current, id));
    // Two frames: the tab may be opening with this same click.
    if (id) window.requestAnimationFrame(() => window.requestAnimationFrame(() =>
      document.getElementById(`ops-route-${id}`)?.scrollIntoView({ block: "nearest" })));
  };

  // Escape walks back one step: the tapped order, the route alone, the open tab. Dialogs on top close first.
  const { drawer, routeId } = view;
  const backInside = useEffectEvent(() => standIn.back());
  const closeInside = useEffectEvent(() => standIn.close());
  useEffect(() => {
    if (!active) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (tapped) setTapped(null);
      else if (backInside()) return;
      else if (routeId) setView(current => focusRoute(current, null));
      else if (drawer) {
        document.getElementById(`ops-map-tab-${drawer}`)?.focus();
        setView(current => openDrawer(current, null));
        closeInside();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, tapped, routeId, drawer]);

  return {
    view: shown, orders, routes, peek, setPeek, hover, tapped, setTapped, open, select, toggleOrder, focus,
    toggleFilter: (filter: MapFilter) => setView(current => toggleFilter(current, filter)),
    show: (filter: MapFilter) => setView(current => showFilter(current, filter)),
    showAll: () => setView(frameAgain),
    onHover, onBackground: () => { onHover(null); setTapped(null); },
  };
}
export type MapLayout = ReturnType<typeof useMapLayout>;
