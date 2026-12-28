// Despacho automático: when the panel builds a route by itself. Pure: the hook makes the calls.
//
// With the store's choice on, the courier first in line (at the store, no route) gets a route as soon as
// one of these is true for the orders waiting with an address on the map:
// - the oldest one has waited the store's time to group orders ("hold");
// - one of them is 10 minutes or less from its deadline (it cannot wait to be grouped);
// - there are enough to fill a route (the store's stops per route).
// The route is the first of "Sugerir rotas" and still waits for the store to release the pickup.
// The orders of a route the store cancelled, and those it took out of one, are left alone until it places them or gives them back.

import { availableCouriers, type DemoRoute, type DemoState } from "../model.ts";
import { MINUTE, NEAR_DEADLINE_MINUTES, deadlineAt } from "../deadlines.ts";

export type AutoDispatchSettings = { on: boolean; holdMinutes: number; maxStops: number };

export type AutoDispatchStatus =
  | { kind: "off" }
  /** On, but nobody free in line or nothing waiting with an address on the map. */
  | { kind: "idle" }
  /** Grouping orders: the route is built at [at] unless something makes it due earlier. */
  | { kind: "waiting"; courierId: string; courierName: string; waiting: number; at: number }
  | { kind: "due"; courierId: string; courierName: string; waiting: number; reason: "hold" | "urgent" | "full" };

/** The board as the automatic dispatch sees it: without the orders it must leave to the store. */
export function withoutHeld(state: DemoState): DemoState {
  return state.orders.some(order => order.heldFromAuto)
    ? { ...state, orders: state.orders.filter(order => !order.heldFromAuto) } : state;
}

export function autoDispatchStatus(state: DemoState, now: number, settings: AutoDispatchSettings | null): AutoDispatchStatus {
  if (!settings?.on || !state.restaurantLocation) return { kind: "off" };
  const courier = availableCouriers(state)[0];
  const waiting = state.orders.filter(order => order.delivery === "WAITING" && order.location);
  if (!courier || !waiting.length) return { kind: "idle" };
  const base = { courierId: courier.id, courierName: courier.name, waiting: waiting.length };
  const urgentAt = Math.min(...waiting.map(order => deadlineAt(order) - NEAR_DEADLINE_MINUTES * MINUTE));
  if (urgentAt <= now) return { ...base, kind: "due", reason: "urgent" };
  if (waiting.length >= settings.maxStops) return { ...base, kind: "due", reason: "full" };
  const holdAt = Math.min(...waiting.map(order => order.createdAt)) + settings.holdMinutes * MINUTE;
  if (holdAt <= now) return { ...base, kind: "due", reason: "hold" };
  return { ...base, kind: "waiting", at: Math.min(holdAt, urgentAt) };
}

/** Reads get_route_settings; null when it is not the expected answer (the automatic dispatch stays off). */
export function readAutoDispatchSettings(value: unknown): AutoDispatchSettings | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.autoDispatch !== "boolean" || !Number.isInteger(v.autoDispatchHoldMinutes)
    || !Number.isInteger(v.maxStops)) return null;
  return { on: v.autoDispatch, holdMinutes: v.autoDispatchHoldMinutes as number, maxStops: v.maxStops as number };
}

/**
 * What the panel's "motoboy livre" notice says while the dispatch is automatic; null when it has
 * nothing to say (off, or nobody/nothing to dispatch).
 */
export function autoDispatchNotice(status: AutoDispatchStatus, building: boolean, blocked: boolean, clock: (at: number) => string) {
  if (status.kind !== "waiting" && status.kind !== "due") return null;
  const waiting = status.waiting === 1 ? "1 pedido esperando" : `${status.waiting} pedidos esperando`;
  const detail = building ? "Montando a rota automática…"
    : status.kind === "waiting" ? `Rota automática às ${clock(status.at)}, juntando pedidos · ${waiting}`
      : blocked ? `Rota automática assim que você terminar a montagem · ${waiting}`
        : `Rota automática agora · ${waiting}`;
  return { courierId: status.courierId, name: status.courierName, detail };
}

/**
 * Routes a new order may still join: built, still at the store and not released yet (the courier has not
 * taken the orders). A released route is left alone: changing it would undo the release.
 */
export function routesToGrow(state: DemoState): DemoRoute[] {
  return state.routes.filter(route => route.status === "PREPARING" && route.pickupReleasedAt === null);
}

/** Waiting orders with an address on the map: the only ones the automatic dispatch places. */
export const pinnedWaiting = (state: DemoState) =>
  state.orders.filter(order => order.delivery === "WAITING" && order.location).map(order => order.id);

/** The same route with the same orders, against the same waiting orders, is checked only once. */
export const growKey = (route: DemoRoute, waiting: string[]) =>
  `${route.id}|${route.orderIds.join(",")}|${[...waiting].sort().join(",")}`;

/** "Pedido #2103 entrou na rota R-7 de Ana Souza, sem atrasar os outros. Libere a retirada quando estiver pronto." */
export function autoGrowNotice(routeReference: string, courierName: string, added: string[]) {
  const orders = added.map(reference => `#${reference}`).join(", ");
  return added.length === 1
    ? `Pedido ${orders} entrou na rota ${routeReference} de ${courierName}, sem atrasar os outros. Libere a retirada quando estiver pronto.`
    : `Pedidos ${orders} entraram na rota ${routeReference} de ${courierName}, sem atrasar os outros. Libere a retirada quando estiverem prontos.`;
}

/** "Rota montada sozinha para Ana Souza: #1050, #1051. Libere a retirada quando estiver pronto." */
export function autoRouteNotice(courierName: string, references: string[]) {
  const orders = references.map(reference => `#${reference}`).join(", ");
  return `Rota montada sozinha para ${courierName}: ${orders}. Libere a retirada quando ${references.length === 1 ? "o pedido estiver pronto" : "os pedidos estiverem prontos"}.`;
}
