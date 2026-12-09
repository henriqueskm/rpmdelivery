// The courier's phone has the location off on the street: the app says so (app 1.0.16+), and the store sees
// "Sem GPS · 5 min". Pure: no React, no Supabase.

import type { DemoState } from "./model.ts";

export const LOCATION_OFF_REASONS = ["SWITCHED_OFF", "NO_PERMISSION"] as const;
export type LocationOffReason = (typeof LOCATION_OFF_REASONS)[number];
/** Since when (device time) and why the route's courier has no location. */
export type LocationOff = { since: number; reason: LocationOffReason };

/** A quick off and on (a tap by mistake) never reaches the screen. */
export const LOCATION_OFF_GRACE_MS = 60_000;

/** The route on the street of a courier's shift with the location off long enough to show, if any. */
export function locationOffOf(state: DemoState, routeId: string, now: number): LocationOff | null {
  const off = state.locationOff?.[routeId];
  const route = state.routes.find(r => r.id === routeId);
  if (!off || !route || (route.status !== "ON_ROUTE" && route.status !== "RETURNING")) return null;
  return now - off.since >= LOCATION_OFF_GRACE_MS ? off : null;
}

export function courierLocationOff(state: DemoState, shiftId: string, now: number): LocationOff | null {
  const route = state.routes.find(r => r.courierId === shiftId && (r.status === "ON_ROUTE" || r.status === "RETURNING"));
  return route ? locationOffOf(state, route.id, now) : null;
}

/** "Sem GPS · 5 min", "Sem GPS · 1 h 10 min". */
export function locationOffLabel(off: LocationOff, now: number) {
  const minutes = Math.max(1, Math.floor((now - off.since) / 60_000));
  const time = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `Sem GPS · ${time}`;
}

export function locationOffReasonText(reason: LocationOffReason) {
  return reason === "SWITCHED_OFF" ? "localização do celular desligada" : "app sem permissão de localização";
}
