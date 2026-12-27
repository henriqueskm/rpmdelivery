"use client";
// Real data: the other integrations (Cardápio Web, Saipos/Suitable, Anota AI) seen from the panel.
// Every minute while the panel is visible: asks each active system's outbox function to send the
// progress still waiting (the courier's app sends most of it; this covers what the store does from
// the panel, such as cancelling an order) and reads what needs the store's attention. A store with
// no integration (or a database without them yet) is asked once and then left alone, until it comes back
// to the panel from another page (`returns`), where an integration may have been linked.
// Also right away (1.5 s later) whenever an order brought by an integration changes on the board
// (`changeKey`, integrationOrdersKey): a cancellation reaches the other system without waiting for
// the next minute, or for the panel to be on screen when the minute comes.

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { attentionText, outboxesToPing, parseStoreIntegrations, type AttentionItem } from "@/lib/integrations/store-integrations";

export const INTEGRATIONS_SYNC_MS = 60_000;
/** Wait after a change on the board, so a burst of changes makes one call. */
export const INTEGRATIONS_CHANGE_MS = 1_500;

export function useIntegrationsSync(restaurantId: string | null, changeKey = "", returns = 0) {
  const [attention, setAttention] = useState<AttentionItem[]>([]);
  const [dismissed, setDismissed] = useState<number[]>([]);
  /** The current store's sync, for the change effect below; null while there is none. */
  const syncNow = useRef<(() => Promise<boolean>) | null>(null);
  const lastKey = useRef<string | null>(null);

  useEffect(() => {
    if (!restaurantId) return;
    const storeId = restaurantId;
    let stopped = false;
    let timer: number | undefined;
    /** Outbox functions answering 404 (not deployed yet): not called again while the panel is open. */
    const missing = new Set<string>();

    async function sync(): Promise<boolean> {
      const client = getSupabase();
      const { data, error } = await client.rpc("get_store_integrations", { p_restaurant_id: storeId });
      const parsed = error ? null : parseStoreIntegrations(data);
      if (stopped || !parsed) return false;
      setAttention(parsed.attention);
      const outboxes = outboxesToPing(parsed).filter(name => !missing.has(name));
      await Promise.allSettled(outboxes.map(async (name) => {
        const { error: failed } = await client.functions.invoke(name, { body: { restaurantId: storeId } });
        const response = (failed as { context?: unknown } | null)?.context;
        if (response instanceof Response && response.status === 404) missing.add(name);
      }));
      return parsed.integrations.some(link => link.status !== "DISCONNECTED");
    }

    syncNow.current = sync;

    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState === "hidden") return;
      timer = window.setTimeout(async () => { if (await sync().catch(() => true)) schedule(); }, INTEGRATIONS_SYNC_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") schedule();
      else window.clearTimeout(timer);
    };
    void sync().then(go => {
      if (!go) return;
      schedule();
      document.addEventListener("visibilitychange", onVisibility);
    }, () => undefined);
    return () => {
      stopped = true;
      syncNow.current = null;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [restaurantId, returns]);

  // An integration's order changed on the board: send what it queued now. Not while the board goes
  // from nothing to its first such orders (loading, or a new order: nothing is queued for it yet).
  useEffect(() => {
    const previous = lastKey.current;
    lastKey.current = changeKey;
    if (!previous || previous === changeKey) return;
    const timer = window.setTimeout(() => { void syncNow.current?.().catch(() => undefined); }, INTEGRATIONS_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [changeKey]);

  const shown = attention.filter(item => !dismissed.includes(item.id));
  const dismiss = useCallback(() => setDismissed(current => [...current, ...attention.map(item => item.id)]), [attention]);
  return { alerts: shown.map(attentionText), dismiss };
}
