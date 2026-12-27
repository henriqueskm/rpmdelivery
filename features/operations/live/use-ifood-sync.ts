"use client";
// Real data: every 30 s while the panel is visible, asks the Edge Function ifood-sync to bring the
// store's new iFood orders. The function reads iFood at most once per 30 s per store, however many
// panels are open. A store that is not linked to iFood gets "off" on the first answer and the panel
// stops asking until it is opened again, or the store comes back to it from another page (`returns`).

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { changedBoard, readSyncAnswer, syncAlerts, type IfoodStatus } from "@/lib/ifood/sync";

export const IFOOD_SYNC_MS = 30_000;

export function useIfoodSync(restaurantId: string | null, onChange: () => void, returns = 0) {
  const [status, setStatus] = useState<IfoodStatus>("waiting");
  const [alerts, setAlerts] = useState<string[]>([]);
  const [lastAt, setLastAt] = useState<number | null>(null);

  useEffect(() => {
    if (!restaurantId) return;
    let stopped = false;
    /** Not linked: no more asking while this panel is open, visible again or not. */
    let off = false;
    let timer: number | undefined;

    async function sync() {
      let status = 0;
      let body: unknown = null;
      try {
        const { data, error } = await getSupabase().functions.invoke("ifood-sync", { body: { restaurantId } });
        if (!error) { status = 200; body = data; }
        else {
          const response = (error as { context?: unknown }).context;
          if (response instanceof Response) { status = response.status; body = await response.json().catch(() => null); }
        }
      } catch { /* network: try again later */ }
      if (stopped) return false;
      const answer = readSyncAnswer(status, body);
      if (answer.kind === "stop") { off = true; setStatus("off"); return false; }
      if (answer.kind === "error") {
        setStatus("error");
        const fresh = answer.counts ? syncAlerts(answer.counts) : [];
        if (fresh.length) setAlerts(current => [...current, ...fresh]);
        return true;
      }
      setStatus("connected");
      if (answer.counts.polled) setLastAt(Date.now());
      const fresh = syncAlerts(answer.counts);
      if (fresh.length) setAlerts(current => [...current, ...fresh]);
      if (changedBoard(answer.counts)) onChange();
      return true;
    }

    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState === "hidden") return;
      timer = window.setTimeout(async () => { if (await sync()) schedule(); }, IFOOD_SYNC_MS);
    };
    const onVisibility = () => {
      if (off) return;
      if (document.visibilityState === "visible") void sync().then(go => { if (go) schedule(); });
      else window.clearTimeout(timer);
    };
    void sync().then(go => { if (go) schedule(); });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [restaurantId, onChange, returns]);

  const dismiss = useCallback(() => setAlerts([]), []);
  return { status, alerts, lastAt, dismiss };
}
