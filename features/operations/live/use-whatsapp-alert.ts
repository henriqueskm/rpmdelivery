"use client";
// Real data: the store's own WhatsApp dropped, so customers stopped getting the messages. Looked at when
// the panel opens and every 5 minutes while it is visible, only for a store that linked its number (a
// store without it, or a database that does not have it yet, is asked once and left alone), and again when
// the store comes back to the panel from another page (`returns`), where the number may have been linked.
import { useCallback, useEffect, useState } from "react";
import { whatsAppAlert } from "@/lib/whatsapp/store-whatsapp";
import { loadStoreWhatsApp, readWhatsAppNow } from "@/services/store-whatsapp";

export const WHATSAPP_CHECK_MS = 5 * 60_000;

export function useWhatsAppAlert(restaurantId: string | null, returns = 0) {
  const [alert, setAlert] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!restaurantId) return;
    const storeId = restaurantId;
    let stopped = false;
    let timer: number | undefined;

    /** Answers whether to look again later. */
    async function check(): Promise<boolean> {
      const link = (await loadStoreWhatsApp(storeId))?.link ?? null;
      if (!link?.connectedAt) { if (!stopped) setAlert(null); return false; }
      const now = link.paused ? null : await readWhatsAppNow(storeId).catch(() => undefined);
      // Not answered: nothing is known, the warning stays as it was.
      if (stopped || now === undefined) return true;
      setAlert(whatsAppAlert(link, now));
      if (now?.status === "CONNECTED") setDismissed(false);
      return true;
    }
    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState === "hidden") return;
      timer = window.setTimeout(async () => { if (await check().catch(() => true)) schedule(); }, WHATSAPP_CHECK_MS);
    };
    void check().then(again => {
      if (stopped || !again) return;
      schedule();
      document.addEventListener("visibilitychange", schedule);
    }, () => undefined);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [restaurantId, returns]);

  const dismiss = useCallback(() => setDismissed(true), []);
  return { alert: dismissed ? null : alert, dismiss };
}
