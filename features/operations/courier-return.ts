// When each courier on the street is back at the store, and the line about their route under the name.
// Pure: only what the panel already knows (GPS, stops left, ways along the streets).
import { activeRoute, availableCouriers, plural, type DemoCourier, type DemoState } from "./model.ts";
import { courierLocationOff } from "./location-off.ts";
import type { MapRoute } from "./map/map-routes.ts";
import { returnSeconds, type StreetLegs } from "./map/street-legs.ts";

type Point = { latitude: number; longitude: number };
/** Courier → seconds until back at the store; null while nobody can tell. Only who is on the street. */
export type CourierReturns = Readonly<Record<string, number | null>>;

export function courierReturns(state: DemoState, routes: MapRoute[], store: Point | undefined, legs: StreetLegs, now: number): CourierReturns {
  return Object.fromEntries(routes.flatMap(route => {
    const courierId = state.routes.find(r => r.id === route.id)?.courierId;
    if (!courierId || route.status === "PREPARING") return [];
    // The phone stopped saying where it is: the last point gets old.
    return [[courierId, courierLocationOff(state, courierId, now) ? null : returnSeconds(route, store, legs)]];
  }));
}

/** "volta em ~12 min", "chegando"; "sem previsão" when it is not known. */
export function returnText(seconds: number | null): string {
  if (seconds === null) return "sem previsão";
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? "chegando" : `volta em ~${minutes} min`;
}

/** How long a courier has been free: "59 min", "1 h 30 min", "1 d 2 h". Past a day the minutes go. */
export function freeTimeText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const [big, small] = hours < 24 ? [`${hours} h`, minutes % 60 && `${minutes % 60} min`]
    : [`${Math.floor(hours / 24)} d`, hours % 24 && `${hours % 24} h`];
  return small ? `${big} ${small}` : big;
}

/** The line first (who is free, by arrival), then who is back sooner, then the others. */
export function couriersInOrder(state: DemoState, returns: CourierReturns = {}): DemoCourier[] {
  const free = availableCouriers(state);
  const back = (courier: DemoCourier) => returns[courier.id] ?? Infinity;
  const others = state.couriers.filter(courier => !free.some(other => other.id === courier.id));
  return [...free, ...others.filter(courier => back(courier) < Infinity).sort((a, b) => back(a) - back(b)),
    ...others.filter(courier => back(courier) === Infinity)];
}

/** With nobody free: "Diego volta em ~4 min." for the building of the next route. */
export function nextBack(state: DemoState, returns: CourierReturns): string | null {
  if (availableCouriers(state).length) return null;
  const next = couriersInOrder(state, returns)[0];
  const seconds = next && returns[next.id];
  if (typeof seconds !== "number") return null;
  const text = returnText(seconds);
  return `${next.name.split(" ")[0]} ${text === "chegando" ? "está chegando" : text}.`;
}

/** What the courier is doing: "Em rota · falta 1 de 3 entregas", "R-44 · 3 entregas · ~16 min fora". */
export function courierTask(state: DemoState, courier: DemoCourier, routes: MapRoute[], estimates: Record<string, string> = {}): string | null {
  const active = activeRoute(state, courier.id);
  const route = active && routes.find(item => item.id === active.id);
  if (!route) return null;
  if (route.status === "PREPARING") {
    const time = estimates[route.id]?.split(" · ")[0];
    return `${route.reference} · ${plural(route.stops.length, "entrega", "entregas")}${time ? ` · ${time} fora` : ""}`;
  }
  if (route.failed) return "Em rota · com ocorrência";
  if (route.status === "RETURNING") return "Retornando para a loja";
  const left = route.stops.filter(stop => stop.state !== "done").length;
  return left ? `Em rota · ${left === 1 ? "falta" : "faltam"} ${left} de ${plural(route.stops.length, "entrega", "entregas")}` : "Em rota";
}
