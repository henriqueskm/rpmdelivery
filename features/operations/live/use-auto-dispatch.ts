"use client";
// Despacho automático in the panel: reads the store's choice, then on each change of the board:
// 1. a waiting order that rides along with a route still at the store (not released yet) joins it,
//    by the same rules as "Sugerir rotas" (detour, stops per route, never making a stop late);
// 2. when a route is due (auto-dispatch.ts), the first suggestion goes to the courier first in line.
// Two panels open at once may both try: the database gives the courier and the orders to one of them
// (and a route changed meanwhile is refused as stale); the other one is refused quietly.

import { useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import type { DemoState } from "../model";
import { autoDispatchStatus, growKey, pinnedWaiting, readAutoDispatchSettings, routesToGrow, withoutHeld,
  type AutoDispatchSettings } from "./auto-dispatch";
import { extendNow, suggestNow } from "../suggestions/suggestions-data";

/** The store's choice is read again this often, so a change in Dados da loja reaches an open panel. */
const SETTINGS_MS = 60_000;
/** After a try that built nothing (refused, or nothing to group), wait before trying again. */
const RETRY_MS = 30_000;

export function useAutoDispatch({ restaurantId, state: board, now, blocked, assign, grow, returns }: {
  restaurantId: string | null; state: DemoState; now: number;
  /** The store is building or changing a route by hand, or another action is being saved. */
  blocked: boolean;
  /** Goes up when the store comes back from another page: the choice may have changed there. */
  returns: number;
  /** Creates the route; true when it was created. */
  assign: (ids: string[], courierId: string) => Promise<boolean>;
  /** Saves the route's new sequence with the orders that joined it; true when saved. */
  grow: (routeId: string, ids: string[], added: string[]) => Promise<boolean>;
}) {
  const state = useMemo(() => withoutHeld(board), [board]);
  const [settings, setSettings] = useState<AutoDispatchSettings | null>(null);
  const [building, setBuilding] = useState(false);
  const busy = useRef(false);
  const retryAt = useRef(0);
  /** Route + its orders + the waiting orders already checked: nothing new to look at. */
  const checked = useRef(new Set<string>());

  useEffect(() => {
    if (!restaurantId) return;
    let active = true;
    const read = async () => {
      try {
        const { data, error } = await getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId });
        if (active) setSettings(error ? null : readAutoDispatchSettings(data));
      } catch { if (active) setSettings(null); }
    };
    void read();
    const timer = window.setInterval(() => void read(), SETTINGS_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [restaurantId, returns]);

  const status = restaurantId ? autoDispatchStatus(state, now, settings) : { kind: "off" as const };
  const due = status.kind === "due" ? status.courierId : null;
  const waiting = settings?.on && state.restaurantLocation ? pinnedWaiting(state) : [];
  /** Each route that new orders might join, as it is now (a new order or a changed route makes a new key). */
  const growKeys = waiting.length ? routesToGrow(state).map(route => growKey(route, waiting)).join("\n") : "";

  useEffect(() => {
    if (!restaurantId || blocked || busy.current || Date.now() < retryAt.current) return;
    const toGrow = growKeys ? routesToGrow(state).find(route => !checked.current.has(growKey(route, pinnedWaiting(state)))) : undefined;
    if (!toGrow && !due) return;
    // "Montando a rota automática…" only for a new route; joining a route goes unseen until its notice.
    busy.current = true; setBuilding(!toGrow);
    void (async () => {
      try {
        if (toGrow) {
          // First the routes already built: a new order that fits rides along instead of waiting for another courier.
          const key = growKey(toGrow, pinnedWaiting(state));
          const grown = await extendNow(restaurantId, state, now, toGrow);
          checked.current.add(key);
          if (grown && !(await grow(toGrow.id, grown.stops.map(stop => stop.id), grown.added))) retryAt.current = Date.now() + RETRY_MS;
        } else if (due) {
          const first = (await suggestNow(restaurantId, state, now))?.suggestions[0];
          if (!first || !(await assign(first.stops.map(stop => stop.id), due))) retryAt.current = Date.now() + RETRY_MS;
        }
      } catch { retryAt.current = Date.now() + RETRY_MS; }
      busy.current = false; setBuilding(false);
    })();
    // The board and the clock come in with each render; a route to check or a courier due is what starts a try.
  }, [restaurantId, growKeys, due, blocked, state, now, assign, grow]);

  return { status, building, on: settings?.on === true };
}
