import { useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

/** What get_route_settings answers. An older database leaves out what it does not have. */
export type RouteSettings = {
  canEdit: boolean;
  limits: { maxStops: number; maxDetourMinutes: number; neighborMeters: number };
  autoDispatch: { on: boolean; holdMinutes: number } | null;
  deliveryCode: boolean | null;
  /** "Fechar o dia sozinho": the time ("HH:MM") is remembered while it is off. */
  dayClose: { on: boolean; time: string; nextAt: string | null } | null;
};

export function parseRouteSettings(value: unknown): RouteSettings | null {
  const v = value as Record<string, unknown> | null;
  if (!v || !Number.isInteger(v.maxStops) || !Number.isInteger(v.maxDetourMinutes) || !Number.isInteger(v.neighborMeters)) return null;
  const day = v.dayClose as RouteSettings["dayClose"] | undefined;
  return {
    canEdit: v.canEdit === true,
    limits: { maxStops: v.maxStops as number, maxDetourMinutes: v.maxDetourMinutes as number, neighborMeters: v.neighborMeters as number },
    autoDispatch: typeof v.autoDispatch === "boolean" && Number.isInteger(v.autoDispatchHoldMinutes)
      ? { on: v.autoDispatch, holdMinutes: v.autoDispatchHoldMinutes as number } : null,
    deliveryCode: typeof v.deliveryCodeRequired === "boolean" ? v.deliveryCodeRequired : null,
    dayClose: day && typeof day.on === "boolean" && /^\d\d:\d\d$/.test(day.time) ? { on: day.on, time: day.time, nextAt: day.nextAt } : null,
  };
}

/** "2", "1,5", "0.8" km → meters; null outside 0–10 km. */
export function kmToMeters(text: string): number | null {
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(text.trim())) return null;
  const meters = Math.round(Number(text.trim().replace(",", ".")) * 1000);
  return meters <= 10_000 ? meters : null;
}
export const kmText = (meters: number) => (meters / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
/** A whole number of up to `digits` digits; NaN for anything else. */
export const whole = (text: string, digits: number) => (text.length <= digits && /^\d+$/.test(text) ? Number(text) : NaN);

export type SettingsLoad = { status: "loading" } | { status: "error" } | { status: "ready"; settings: RouteSettings };

export function useRouteSettings(restaurantId: string): { load: SettingsLoad; onSaved: (saved: RouteSettings) => void; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<SettingsLoad>({ status: "loading" });
  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId }).then(({ data, error }) => {
      const settings = error ? null : parseRouteSettings(data);
      if (active) setLoad(settings ? { status: "ready", settings } : { status: "error" });
    });
    return () => { active = false; };
  }, [restaurantId, attempt]);
  // A saving command may answer only its own part: the rest stays as it was.
  const onSaved = (saved: RouteSettings) => setLoad(current => ({ status: "ready", settings: current.status !== "ready" ? saved : {
    ...saved, autoDispatch: saved.autoDispatch ?? current.settings.autoDispatch, deliveryCode: saved.deliveryCode ?? current.settings.deliveryCode,
    dayClose: saved.dayClose ?? current.settings.dayClose,
  } }));
  return { load, onSaved, retry: () => { setLoad({ status: "loading" }); setAttempt(n => n + 1); } };
}

export type Outcome = { text: string; error: boolean } | null;

/** One save at a time, and what the store reads after it. Answers what was saved, or null. */
export function useSave(onSaved: (saved: RouteSettings) => void) {
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const saving = useRef(false);
  async function save(command: () => PromiseLike<{ data: unknown; error: unknown }>, done: (saved: RouteSettings) => string) {
    if (saving.current) return null;
    saving.current = true; setPending(true); setOutcome(null);
    const answer = await Promise.resolve(command()).catch(error => ({ data: null, error }));
    const saved = answer.error ? null : parseRouteSettings(answer.data);
    saving.current = false; setPending(false);
    setOutcome(saved ? { text: done(saved), error: false } : { text: "Não foi possível salvar. Tente de novo.", error: true });
    if (saved) onSaved(saved);
    return saved;
  }
  return { pending, outcome, clear: () => setOutcome(null), save };
}
