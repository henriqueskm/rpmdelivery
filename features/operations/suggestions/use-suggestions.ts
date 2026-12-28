import { useMemo, useRef, useState } from "react";
import type { MapGuide } from "../map/operations-map";
import { availableCouriers, plural, type DemoState } from "../model";
import {
  arrivedSince, chooseCourier, couriersByRoute, dropRoute, onlyWaiting, openRoute, pinRole, planOf, putIn, takeOut,
  type SuggestionPlan,
} from "./suggested-routes";
import { loadSuggestions, type Suggested } from "./suggestions-data";

type Session = { status: "loading" } | { status: "no-store" } | { status: "ready"; data: Suggested; plan: SuggestionPlan };
const NO_STOPS: string[] = [];

/**
 * "Sugerir rotas" on the map: the routes suggested for the board as it was when the store asked, and what
 * the store does with them. The list does not reshuffle while it is read: a new order waits for "Atualizar".
 * Nothing is saved until "Atribuir rota".
 */
export function useSuggestions({ restaurantId, state, now, notify, assign }: {
  restaurantId?: string; state: DemoState; now: number;
  notify: (text: string) => void;
  /** Creates the route; true when it was created. */
  assign: (ids: string[], courierId: string) => Promise<boolean>;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [help, setHelp] = useState(false);
  /** Changes when the map must frame the open route. */
  const [frame, setFrame] = useState(0);
  /** Each opening, update or closing: an answer that arrives after the next one is dropped. */
  const turn = useRef(0);
  const opener = useRef<Element | null>(null);

  const ready = session?.status === "ready" ? session : null;
  const waiting = new Set(state.orders.filter(order => order.delivery === "WAITING" && order.location).map(order => order.id));
  const rebuild = ready?.data.rebuildFor(state, now);
  // An order left the line (assigned, cancelled): its route is made again once, before anything is drawn.
  const settled = ready && rebuild && onlyWaiting(ready.plan, waiting, rebuild);
  if (ready && settled && settled !== ready.plan) setSession({ ...ready, plan: settled });
  const plan = ready?.plan ?? null;

  const change = (next: SuggestionPlan) => ready && setSession({ ...ready, plan: next });
  const reframe = () => setFrame(current => current + 1);
  const reference = (id: string) => state.orders.find(order => order.id === id)?.reference;

  async function load() {
    if (!restaurantId) return;
    const mine = ++turn.current;
    setHelp(false);
    setSession({ status: "loading" });
    const data = await loadSuggestions(restaurantId, state, now);
    if (mine !== turn.current) return;
    setSession(data ? { status: "ready", data, plan: planOf(data.result.suggestions) } : { status: "no-store" });
    reframe();
  }
  function close() {
    if (!session) return;
    turn.current += 1;
    setSession(null);
    // The button that opened it takes the focus back, unless something else has it.
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body && opener.current instanceof HTMLElement) opener.current.focus();
    });
  }
  function open(id: string) { if (plan) { change({ ...plan, openId: id }); reframe(); } }
  function remove(id: string) {
    if (!plan || !rebuild) return;
    change(takeOut(plan, id, rebuild));
    notify(`#${reference(id)} saiu da rota. Continua aguardando.`);
  }
  function add(id: string) {
    const route = plan && openRoute(plan);
    if (!plan || !rebuild || !route || !ready) return;
    if (route.stops.length >= ready.data.limits.maxStops) {
      notify(`Esta rota já tem ${plural(route.stops.length, "entrega", "entregas")}, o limite da loja.`);
      return;
    }
    change(putIn(plan, id, rebuild));
    reframe();
  }

  const route = plan ? openRoute(plan) : undefined;
  const line = availableCouriers(state);
  const couriers = plan ? couriersByRoute(plan, line.map(courier => courier.id)) : new Map<string, string>();
  const stops = useMemo(() => route?.stops.map(stop => stop.id) ?? NO_STOPS, [route]);
  const guide = useMemo<MapGuide | undefined>(() => plan ? {
    frame, late: plan.routes.flatMap(item => item.stops).filter(stop => stop.lateSeconds > 0).map(stop => stop.id),
    role: id => pinRole(plan, id),
  } : undefined, [plan, frame]);

  return {
    isOpen: session !== null, status: session?.status, data: ready?.data, plan, route, line, couriers, guide, help,
    /** The open route's orders, in order: what the map draws as the route being built. */
    stops,
    arrived: plan ? arrivedSince(plan, waiting).length : 0,
    start: () => { opener.current = document.activeElement; void load(); },
    refresh: () => void load(),
    close, open, remove, add, toggleHelp: () => setHelp(current => !current),
    /** Escape: the rules first; false when there is nothing of its own to close. */
    back: () => { if (help) setHelp(false); return help; },
    /** The same answer to a click on the pin, with the mouse or by the card of a finger's tap. */
    pin: (id: string) => {
      if (!plan) return;
      const { kind } = pinRole(plan, id);
      if (kind === "take-out") remove(id);
      else if (kind === "put-in") add(id);
      else if (kind === "suggest") void load();
      else open(plan.routes.find(item => item.stops.some(stop => stop.id === id))!.id);
    },
    choose: (courierId: string) => { if (plan && route) change(chooseCourier(plan, route.id, courierId)); },
    /** Assigns the open route and goes to the next one; true when it was created. */
    assignOpen: async () => {
      const courierId = route && couriers.get(route.id);
      if (!route || !courierId || !(await assign(stops, courierId))) return false;
      setSession(current => current?.status === "ready" ? { ...current, plan: dropRoute(current.plan, route.id) } : current);
      reframe();
      return true;
    },
  };
}
export type Suggestions = ReturnType<typeof useSuggestions>;
