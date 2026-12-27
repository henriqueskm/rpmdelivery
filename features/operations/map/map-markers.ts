import { courierMarkerElement } from "@/lib/maps/courier-marker";
import type { DemoOrder } from "../model";
import { deadlineInfo } from "../deadlines";
import type { MapRoute, MapRouteStop } from "./map-routes";

// The markers of the store's maps, as DOM elements (Mapbox places them). Each one that does something
// is a real button, for the keyboard and screen readers.

function button(className: string, label: string, onClick: (event: MouseEvent) => void) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.setAttribute("aria-label", label);
  node.addEventListener("click", event => { event.stopPropagation(); onClick(event); });
  return node;
}
function text(tag: "b" | "i", content: string) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

export function storeElement() {
  const node = document.createElement("div");
  node.className = "ops-map-marker ops-map-marker-store";
  node.setAttribute("aria-hidden", "true");
  node.textContent = "Loja";
  return node;
}

export const orderTone = (order: DemoOrder, now: number) => {
  const info = deadlineInfo(order, now);
  return info.status === "overdue" || info.tone === "red" ? "late" : info.tone;
};

export type OrderPinEvents = {
  onToggle: (id: string) => void;
  /** A finger has no hover: the first tap shows the order, and its button puts it in the route. */
  onTap: (id: string) => void;
  onHover: (id: string | null, anchor?: DOMRect) => void;
};

/**
 * A waiting order. In the route being built it grows, turns orange and shows its number in the sequence
 * ([position], from 0). [action]: what a click on it does.
 */
export function orderPin(order: DemoOrder, now: number, { position, tone, action }: { position: number; tone: string; action: string }, events: OrderPinEvents) {
  const info = deadlineInfo(order, now);
  const chosen = position >= 0;
  let touch = false;
  const node = button("ops-pin", `Pedido ${order.reference}, ${order.neighborhood}, ${info.label}. `
    + `${chosen ? `${position + 1}ª entrega da rota. ` : ""}${action}`,
  () => { events.onHover(null); if (touch) events.onTap(order.id); else events.onToggle(order.id); });
  node.dataset.tone = tone;
  node.dataset.order = order.id;
  if (chosen) {
    node.dataset.selected = "true";
    node.append(text("b", String(position + 1)));
  }
  // Late is never told by the red alone, which sits close to the orange of the chosen ones: it has its "!".
  if (tone === "late") node.append(text("i", "!"));
  node.append(`#${order.reference}`);
  node.addEventListener("pointerdown", event => { touch = event.pointerType === "touch"; });
  node.addEventListener("keydown", () => { touch = false; });
  node.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") events.onHover(order.id, node.getBoundingClientRect()); });
  node.addEventListener("pointerleave", () => events.onHover(null));
  return node;
}

export function stopPin(route: MapRoute, stop: MapRouteStop, onRoute: (id: string) => void) {
  const state = stop.state === "done" ? "concluída" : stop.state === "failed" ? "com ocorrência" : `${stop.number}ª entrega`;
  const node = button("ops-stop-pin", `Rota ${route.reference}, pedido ${stop.reference}, ${state}`, () => onRoute(route.id));
  node.title = `#${stop.reference} · ${stop.customer}`;
  node.dataset.state = stop.state;
  node.style.setProperty("--route", route.color);
  node.textContent = stop.state === "done" ? "✓" : stop.state === "failed" ? "!" : String(stop.number);
  return node;
}

export function courierPin(route: MapRoute, onRoute: (id: string) => void) {
  const node = button("ops-courier-pin", `${route.courier}, rota ${route.reference}${route.failed ? ", com ocorrência" : ""}. Ver só esta rota`,
    () => onRoute(route.id));
  if (route.failed) node.dataset.failed = "true";
  node.style.setProperty("--route", route.color);
  node.append(courierMarkerElement(`${route.failed ? "! " : ""}${route.courier} · ${route.reference}`, { point: true }));
  return node;
}
