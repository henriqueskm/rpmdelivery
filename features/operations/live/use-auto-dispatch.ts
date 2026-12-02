"use client";
// Despacho automático in the panel: reads the store's choice, and when a route is due (auto-dispatch.ts)
// builds the first "Sugerir rotas" suggestion for the courier first in line. Two panels open at once
// may both try: the database gives the courier and the orders to one of them, the other one is refused
// quietly and reads the board again.

import { useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import type { DemoState } from "../model";
import { autoDispatchStatus, readAutoDispatchSettings, type AutoDispatchSettings } from "./auto-dispatch";
import { suggestNow } from "./route-suggestions";

/** The store's choice is read again this often, so a change in Dados da loja reaches an open panel. */
const SETTINGS_MS = 60_000;
/** After a try that built nothing (refused, or nothing to group), wait before trying again. */
const RETRY_MS = 30_000;

export function useAutoDispatch({ restaurantId, state, now, blocked, assign }: {
  restaurantId: string | null; state: DemoState; now: number;
  /** The store is building or changing a route by hand, or another action is being saved. */
  blocked: boolean;
  /** Creates the route; true when it was created. */
  assign: (ids: string[], courierId: string) => Promise<boolean>;
}) {
  const [settings, setSettings] = useState<AutoDispatchSettings | null>(null);
  const [building, setBuilding] = useState(false);
  const busy = useRef(false);
  const retryAt = useRef(0);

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
  }, [restaurantId]);

  const status = restaurantId ? autoDispatchStatus(state, now, settings) : { kind: "off" as const };

  const due = status.kind === "due" ? status.courierId : null;
  useEffect(() => {
    if (!restaurantId || !due || blocked || busy.current || Date.now() < retryAt.current) return;
    busy.current = true; setBuilding(true);
    void (async () => {
      let built = false;
      try {
        const first = (await suggestNow(restaurantId, state, now))?.suggestions[0];
        if (first) built = await assign(first.stops.map(stop => stop.id), due);
      } catch { /* network: the next tick tries again */ }
      if (!built) retryAt.current = Date.now() + RETRY_MS;
      busy.current = false; setBuilding(false);
    })();
    // The board and the clock come in with each render; [due] changing is what starts a try.
  }, [restaurantId, due, blocked, state, now, assign]);

  return { status, building, on: settings?.on === true };
}
