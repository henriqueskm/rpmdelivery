"use client";
import { useSyncExternalStore } from "react";
import type { OrderArrangement } from "./order-groups";

// "Por prazo" or "Por bairro", per computer: in "Mapa inteiro" the list closes and opens many times a night.
const KEY = "rpm:order-arrangement";
const listeners = new Set<() => void>();
let current: OrderArrangement | undefined;

function read(): OrderArrangement {
  if (!current) {
    try { current = window.localStorage.getItem(KEY) === "neighborhood" ? "neighborhood" : "deadline"; } catch { current = "deadline"; }
  }
  return current;
}
function subscribe(changed: () => void) {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}
function change(next: OrderArrangement) {
  current = next;
  try { window.localStorage.setItem(KEY, next); } catch { /* private mode: this visit only */ }
  listeners.forEach(changed => changed());
}
export function useOrderArrangement() {
  return [useSyncExternalStore(subscribe, read, () => "deadline" as const), change] as const;
}
