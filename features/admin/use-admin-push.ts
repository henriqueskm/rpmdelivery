"use client";
import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { isAppleMobile, isInstalled, keyBytes, publicKey, supported } from "@/lib/web-push";

export type AlertChoice = { signups: boolean; reports: boolean };
/**
 * unavailable: this browser cannot receive notifications, or the site has no key yet.
 * install: iPhone/iPad in Safari, only a page added to the home screen can.
 */
export type AlertState = "checking" | "unavailable" | "install" | "denied" | "ready" | "saving" | "failed";

const SCOPE = "/administracao";
const NONE: AlertChoice = { signups: false, reports: false };

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration(SCOPE);
  return await registration?.pushManager.getSubscription() ?? null;
}

async function subscribe(key: string) {
  await navigator.serviceWorker.register("/admin-sw.js", { scope: SCOPE, updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  return await registration.pushManager.getSubscription()
    ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
}

/** This browser's notifications: a new store, a message from a store or courier. Each on its own. */
export function useAdminPush() {
  const [state, setState] = useState<AlertState>("checking");
  const [choice, setChoice] = useState<AlertChoice>(NONE);

  useEffect(() => {
    let active = true;
    const check = async (): Promise<[AlertState, AlertChoice]> => {
      if (!publicKey()) return ["unavailable", NONE];
      if (!supported()) return [isAppleMobile() && !isInstalled() ? "install" : "unavailable", NONE];
      if (Notification.permission === "denied") return ["denied", NONE];
      const subscription = Notification.permission === "granted" ? await currentSubscription() : null;
      if (!subscription) return ["ready", NONE];
      const { data, error } = await getSupabase().rpc("admin_get_push", { p_endpoint: subscription.endpoint });
      if (error) throw error;
      const saved = data as Partial<AlertChoice> | null;
      return ["ready", { signups: saved?.signups === true, reports: saved?.reports === true }];
    };
    check().then(([next, saved]) => { if (active) { setState(next); setChoice(saved); } },
      () => { if (active) setState("failed"); });
    return () => { active = false; };
  }, []);

  const save = useCallback(async (next: AlertChoice) => {
    const key = publicKey();
    if (!key) return;
    setState("saving");
    try {
      // Asked only after the tap: browsers block a permission prompt nobody asked for.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "denied" : "ready"); return; }
      const json = (await subscribe(key)).toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("Inscrição sem chaves.");
      const { error } = await getSupabase().rpc("admin_save_push", { p_endpoint: json.endpoint,
        p_p256dh: json.keys.p256dh, p_auth: json.keys.auth, p_signups: next.signups, p_reports: next.reports });
      if (error) throw error;
      setChoice(next); setState("ready");
    } catch { setState("failed"); }
  }, []);

  return { state, choice, save };
}
