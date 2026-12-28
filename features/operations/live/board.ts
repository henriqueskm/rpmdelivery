// Turns get_operations_board into the state the operations screens already
// render. Pure: no Supabase, no React.

import type { DemoCourier, DemoOrder, DemoRoute, DemoState, RouteOutcome, RouteStatus, ShiftStatus } from "../model.ts";
import type { AlertReceipt, DeliveryStatus, DemoIssue, IssueReason, IssueResolution } from "../issue-types.ts";
import { formatBrazilianMobilePhone } from "../../../lib/brazilian-mobile-phone.ts";
import { ORDER_SOURCES, type OrderOrigin } from "../order-origin.ts";
import { readPaymentJson, validPayment, type OrderPayment } from "../payment.ts";
import { IFOOD_LAST_STEP, type IfoodProgress } from "../ifood-progress.ts";
import { isBoardChat, isCustomerChat, type BoardChat, type CustomerChat } from "./chat.ts";
import { isMissingItemsReport, type MissingItemsReport } from "./missing-items.ts";
import type { DaySchedule } from "../../day-close/schedule.ts";
import { LOCATION_OFF_REASONS, type LocationOffReason } from "../location-off.ts";

type BoardOrder = {
  deliveryId: string; orderId: string; reference: string; customer: string;
  /** Null when the delivery app hid it (customerContacts has its contact). */
  phone: string | null;
  address: string; neighborhood: string | null; complement: string | null; notes: string | null;
  orderedAt: string; createdAt: string; promisedMinutes: number;
  orderStatus: DemoOrder["status"]; deliveryStatus: DeliveryStatus; failedAttempts: number;
  /** The pin, when the address was picked from the search. */
  latitude?: number | null; longitude?: number | null;
};
type BoardCourier = {
  shiftId: string; name: string; status: ShiftStatus; linkActive: boolean;
  requestedAt: string; availableSince: string | null;
};
type BoardRoute = {
  id: string; reference: string; shiftId: string; status: RouteStatus; compositionVersion: number;
  pickupReleasedAt: string | null; deliveryIds: string[]; retryDeliveryIds: string[];
  /** Sent since the board's first version; optional so an odd answer never breaks the panel. */
  startedAt?: string | null;
};
type BoardIssue = {
  id: string; deliveryId: string; routeId: string; attempt: number; reason: IssueReason;
  notes: string | null; reportedAt: string; decisionDeadline: string;
  decision: IssueResolution | null; decidedAt: string | null; decidedBy: string | null;
};
/** A delivery confirmed more than 300 m from the address (courier confirmed it, or no position from the app). */
type BoardFarDelivery = { deliveryId: string; routeId: string; distanceMeters: number; reportedAt: string };
export type Board = {
  serverNow: string;
  restaurant: { defaultPromiseMinutes: number; issueTimeoutMinutes: number };
  couriers: BoardCourier[]; routes: BoardRoute[]; orders: BoardOrder[]; issues: BoardIssue[];
  /** Absent before the distance migration: read as none. */
  farDeliveries?: BoardFarDelivery[];
  /** Absent before the outcomes migration: every stop shows its live status. */
  routeOutcomes?: { routeId: string; deliveryId: string; outcome: RouteOutcome; at?: string | null }[];
  routePositions?: { routeId: string; latitude: number; longitude: number; recordedAt: string }[];
  trackingTokens?: { deliveryId: string; token: string }[];
  /** Imported orders only (printer capture, delivery apps); absent before the import migration. */
  orderSources?: ({ deliveryId: string } & OrderOrigin)[];
  /** Orders that say how they are paid; absent before the payment migration. */
  /** The delivery app's contact of orders without a mobile; absent before the payment migration. */
  customerContacts?: { deliveryId: string; contact: string }[];
  orderPayments?: { deliveryId: string; method: string; amountDueCents: number | null; changeForCents: number | null }[];
  storeLocation?: { latitude: number; longitude: number } | null;
  /** When each open shift arrived at the store (null: approved, still on the way); absent before the arrival migration. */
  shiftArrivals?: { shiftId: string; arrivedAt: string | null }[];
  /** How far iFood accepted each iFood order's progress; absent before the progress migration. */
  ifoodProgress?: ({ deliveryId: string } & IfoodProgress)[];
  /** The store's conversations of the day with the couriers; absent before the chat migration. */
  chats?: BoardChat[];
  /** The couriers' conversations with customers, for the store to read; absent before that migration. */
  customerChats?: CustomerChat[];
  /** "Faltou item" reports: open ones and those of the last 24 h; absent before that migration. */
  missingItems?: MissingItemsReport[];
  /** Routes on the street whose courier's app says the location is off; absent before that migration. */
  locationOff?: { routeId: string; since: string; reason: LocationOffReason }[];
  /** The next automatic day close, when the store turned it on; absent before that migration. */
  dayClose?: DaySchedule | null;
  /** The last close, when it was automatic and nobody at the store has seen its summary. */
  daySummary?: string | null;
  /** Orders of a cancelled route, or taken out of one, out of the automatic dispatch until the store acts; absent before that migration. */
  autoDispatchHeld?: string[];
};

/** What the commands need beyond the rendered state. */
export type LiveBoard = {
  state: DemoState;
  /** Route id → composition version the store last saw (stale edits are refused). */
  versions: Record<string, number>;
  /** Delivery id → order id. */
  orderIds: Record<string, string>;
  /** Server clock minus device clock, in ms. */
  clockOffset: number;
};

const ORDER_STATUSES = ["OPEN", "DELIVERING", "DELIVERED", "CANCELLED"];
const DELIVERY_STATUSES = ["WAITING", "ASSIGNED", "ON_ROUTE", "NEXT", "ATTEMPT_FAILED", "RETURN_TO_STORE", "DELIVERED", "CANCELLED"];
const SHIFT_STATUSES = ["PENDING", "AVAILABLE", "ON_ROUTE", "RETURNING"];
const ROUTE_STATUSES = ["PREPARING", "ON_ROUTE", "RETURNING", "COMPLETED"];
const REASONS = ["CUSTOMER_NOT_FOUND", "CUSTOMER_NOT_RESPONDING", "ADDRESS_PROBLEM", "OTHER"];
const DECISIONS = ["RETRY", "RETURN", "CANCEL", "TIMEOUT", "OTHERS_FINISHED"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isOptionalText = (value: unknown) => value === null || isText(value);
const isTime = (value: unknown) => isText(value) && !Number.isNaN(Date.parse(value));
const isOptionalTime = (value: unknown) => value === null || isTime(value);
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;
const isLatitude = (value: unknown) => typeof value === "number" && value >= -90 && value <= 90;
const isLongitude = (value: unknown) => typeof value === "number" && value >= -180 && value <= 180;
const isStep = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= IFOOD_LAST_STEP;
const isIdList = (value: unknown) => Array.isArray(value) && value.every(isText);
const oneOf = (values: string[]) => (value: unknown) => isText(value) && values.includes(value);
const list = (value: unknown, valid: (item: Record<string, unknown>) => boolean) =>
  Array.isArray(value) && value.every(item => isRecord(item) && valid(item));

/** Narrows the RPC answer; anything unexpected is refused as a whole. */
export function parseBoard(value: unknown): Board | null {
  if (!isRecord(value) || !isTime(value.serverNow) || !isRecord(value.restaurant)) return null;
  const { restaurant } = value;
  if (!isCount(restaurant.defaultPromiseMinutes) || !isCount(restaurant.issueTimeoutMinutes)) return null;
  const valid =
    list(value.couriers, c => isText(c.shiftId) && isText(c.name) && oneOf(SHIFT_STATUSES)(c.status)
      && typeof c.linkActive === "boolean" && isTime(c.requestedAt) && isOptionalTime(c.availableSince))
    && list(value.routes, r => isText(r.id) && isText(r.reference) && isText(r.shiftId)
      && oneOf(ROUTE_STATUSES)(r.status) && isCount(r.compositionVersion) && isOptionalTime(r.pickupReleasedAt)
      && isIdList(r.deliveryIds) && isIdList(r.retryDeliveryIds))
    && list(value.orders, o => isText(o.deliveryId) && isText(o.orderId) && isText(o.reference)
      && isText(o.customer) && isOptionalText(o.phone) && isText(o.address) && isOptionalText(o.neighborhood)
      && isOptionalText(o.complement) && isOptionalText(o.notes) && isTime(o.orderedAt) && isTime(o.createdAt)
      && isCount(o.promisedMinutes) && oneOf(ORDER_STATUSES)(o.orderStatus)
      && oneOf(DELIVERY_STATUSES)(o.deliveryStatus) && isCount(o.failedAttempts))
    && list(value.issues, i => isText(i.id) && isText(i.deliveryId) && isText(i.routeId) && isCount(i.attempt)
      && oneOf(REASONS)(i.reason) && isOptionalText(i.notes) && isTime(i.reportedAt) && isTime(i.decisionDeadline)
      && (i.decision === null || oneOf(DECISIONS)(i.decision)) && isOptionalTime(i.decidedAt)
      && isOptionalText(i.decidedBy))
    && (value.farDeliveries === undefined || list(value.farDeliveries, f => isText(f.deliveryId) && isText(f.routeId)
      && isCount(f.distanceMeters) && isTime(f.reportedAt)))
    && (value.routeOutcomes === undefined || list(value.routeOutcomes, o => isText(o.routeId) && isText(o.deliveryId)
      && oneOf(["DELIVERED", "RETURNED", "CANCELLED"])(o.outcome) && (o.at === undefined || isOptionalTime(o.at))))
    && (value.routePositions === undefined || list(value.routePositions, p => isText(p.routeId)
      && isLatitude(p.latitude) && isLongitude(p.longitude) && isTime(p.recordedAt)))
    && (value.trackingTokens === undefined || list(value.trackingTokens, t => isText(t.deliveryId) && isText(t.token)))
    && (value.orderSources === undefined || list(value.orderSources, s => isText(s.deliveryId)
      && oneOf(ORDER_SOURCES)(s.source) && isOptionalText(s.app) && isText(s.externalId)))
    && (value.customerContacts === undefined || list(value.customerContacts, c => isText(c.deliveryId) && isText(c.contact)))
    && (value.orderPayments === undefined || list(value.orderPayments, p => isText(p.deliveryId)))
    && (value.shiftArrivals === undefined || list(value.shiftArrivals, a => isText(a.shiftId) && isOptionalTime(a.arrivedAt)))
    && (value.ifoodProgress === undefined || list(value.ifoodProgress, p => isText(p.deliveryId)
      && (p.sent === 0 || isStep(p.sent)) && (p.failedStep === null || isStep(p.failedStep)) && typeof p.pending === "boolean"))
    && (value.chats === undefined || (Array.isArray(value.chats) && value.chats.every(isBoardChat)))
    && (value.customerChats === undefined || (Array.isArray(value.customerChats) && value.customerChats.every(isCustomerChat)))
    && (value.missingItems === undefined || (Array.isArray(value.missingItems) && value.missingItems.every(isMissingItemsReport)))
    && (value.locationOff === undefined || list(value.locationOff, l => isText(l.routeId) && isTime(l.since)
      && oneOf([...LOCATION_OFF_REASONS])(l.reason)))
    && (value.dayClose === undefined || value.dayClose === null || isDaySchedule(value.dayClose))
    && (value.daySummary === undefined || isOptionalText(value.daySummary))
    && (value.autoDispatchHeld === undefined || isIdList(value.autoDispatchHeld))
    && (value.storeLocation === undefined || value.storeLocation === null
      || (isRecord(value.storeLocation) && isLatitude(value.storeLocation.latitude) && isLongitude(value.storeLocation.longitude)));
  return valid ? value as Board : null;
}

const isDaySchedule = (value: unknown) => isRecord(value) && isTime(value.dueAt) && isTime(value.plannedAt) && isTime(value.limitAt)
  && typeof value.closes === "boolean" && (value.blockedBy === null || oneOf(["ORDERS", "ROUTES"])(value.blockedBy));

const ms = (iso: string) => Date.parse(iso);

export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map(word => word[0]).join("").toLocaleUpperCase("pt-BR") || "?";
}

type When = {
  /** Device time to render for. */
  now: number;
  /** Device time when the board arrived; with serverNow it gives the clock offset. */
  receivedAt?: number;
  alertReceipts?: Record<string, AlertReceipt>;
};

/**
 * The board as the screens expect it, at device time `now`. An occurrence
 * past its deadline is shown as already returning to the store: the server
 * closes it on the courier's next command (no worker), and nobody can decide
 * it anymore.
 */
export function boardToState(board: Board, { now, receivedAt = now, alertReceipts = {} }: When): LiveBoard {
  const clockOffset = ms(board.serverNow) - receivedAt;
  const serverNow = now + clockOffset;
  // Server time turned into this device's: a computer a few minutes behind would see an occurrence
  // reported "in the future", and the screens' rules refuse to close or decide one of those.
  const local = (iso: string) => ms(iso) - clockOffset;
  const shiftOf = new Map(board.routes.map(route => [route.id, route.shiftId]));
  const expired = new Set(board.issues
    .filter(issue => issue.decision === null && ms(issue.decisionDeadline) <= serverNow)
    .map(issue => issue.deliveryId));
  const far = new Map((board.farDeliveries ?? []).map(f => [f.deliveryId, f.distanceMeters]));
  const tokens = new Map((board.trackingTokens ?? []).map(t => [t.deliveryId, t.token]));
  const origins = new Map((board.orderSources ?? []).map(({ deliveryId, source, app, externalId }) =>
    [deliveryId, { source, app, externalId } satisfies OrderOrigin]));
  const contacts = new Map((board.customerContacts ?? []).map(c => [c.deliveryId, c.contact]));
  const ifood = new Map((board.ifoodProgress ?? []).map(({ deliveryId, sent, failedStep, pending }) =>
    [deliveryId, { sent, failedStep, pending } satisfies IfoodProgress]));
  const held = new Set(board.autoDispatchHeld ?? []);
  // A payment the screens cannot read is shown as not informed, never guessed.
  const payments = new Map((board.orderPayments ?? []).flatMap(item => {
    const payment = readPaymentJson(item);
    return validPayment(payment) ? [[item.deliveryId, payment] as [string, OrderPayment]] : [];
  }));

  const orders: DemoOrder[] = board.orders.map(order => {
    const delivery = expired.has(order.deliveryId) ? "RETURN_TO_STORE" : order.deliveryStatus;
    const onTheWay = delivery === "ON_ROUTE" || delivery === "NEXT";
    return {
      id: order.deliveryId,
      reference: order.reference,
      customer: order.customer,
      phone: formatBrazilianMobilePhone(order.phone ?? ""),
      address: order.address,
      neighborhood: order.neighborhood ?? "",
      complement: order.complement ?? "",
      notes: order.notes ?? "",
      orderedAt: ms(order.orderedAt),
      createdAt: local(order.createdAt),
      promisedMinutes: order.promisedMinutes,
      status: order.orderStatus,
      delivery,
      attemptNumber: Math.max(1, order.failedAttempts + (onTheWay ? 1 : 0)),
      ...(far.has(order.deliveryId) ? { farMeters: far.get(order.deliveryId) } : {}),
      ...(tokens.has(order.deliveryId) ? { trackingToken: tokens.get(order.deliveryId) } : {}),
      ...(origins.has(order.deliveryId) ? { origin: origins.get(order.deliveryId) } : {}),
      ...(payments.has(order.deliveryId) ? { payment: payments.get(order.deliveryId) } : {}),
      ...(contacts.has(order.deliveryId) ? { contact: contacts.get(order.deliveryId) } : {}),
      ...(ifood.has(order.deliveryId) ? { ifood: ifood.get(order.deliveryId) } : {}),
      ...(held.has(order.deliveryId) ? { heldFromAuto: true as const } : {}),
      ...(isLatitude(order.latitude) && isLongitude(order.longitude)
        ? { location: { latitude: order.latitude!, longitude: order.longitude!, confirmed: true as const, source: "mapbox" as const } } : {}),
    };
  });

  // Without the list (older database) everybody approved is in line, as before.
  const onTheWay = new Set((board.shiftArrivals ?? []).filter(a => a.arrivedAt === null).map(a => a.shiftId));
  const couriers: DemoCourier[] = board.couriers.map((courier, index) => ({
    id: courier.shiftId,
    name: courier.name,
    initials: initials(courier.name),
    shift: courier.status,
    activeLink: courier.linkActive,
    queueOrder: index,
    availableMinutes: courier.availableSince
      ? Math.max(0, Math.floor((serverNow - ms(courier.availableSince)) / 60_000)) : 0,
    ...(courier.status === "AVAILABLE" && onTheWay.has(courier.shiftId) ? { arriving: true } : {}),
  }));

  const routes: DemoRoute[] = board.routes.map(route => ({
    id: route.id,
    reference: route.reference,
    courierId: route.shiftId,
    orderIds: route.deliveryIds,
    status: route.status,
    pickupReleasedAt: route.pickupReleasedAt ? ms(route.pickupReleasedAt) : null,
    retryOrderIds: route.retryDeliveryIds,
    ...(route.startedAt && isTime(route.startedAt) ? { startedAt: local(route.startedAt) } : {}),
  }));

  const issues: DemoIssue[] = board.issues.map(issue => {
    const timedOut = issue.decision === null && expired.has(issue.deliveryId);
    const resolution = issue.decision ?? (timedOut ? "TIMEOUT" : undefined);
    return {
      id: issue.id,
      orderId: issue.deliveryId,
      routeId: issue.routeId,
      courierId: shiftOf.get(issue.routeId) ?? "",
      attempt: issue.attempt,
      reason: issue.reason,
      description: issue.notes ?? "",
      reportedAt: local(issue.reportedAt),
      decisionDeadline: local(issue.decisionDeadline),
      status: resolution ? "CLOSED" : "PENDING",
      ...(resolution ? {
        resolution,
        closedAt: local(issue.decidedAt ?? issue.decisionDeadline),
        ...(issue.decidedBy ? { decidedBy: issue.decidedBy } : {}),
      } : {}),
    };
  });

  return {
    state: {
      issueTimeoutMinutes: board.restaurant.issueTimeoutMinutes,
      defaultPromiseMinutes: board.restaurant.defaultPromiseMinutes,
      issues,
      events: [],
      commandIds: [],
      alertReceipts,
      orders,
      couriers,
      routes,
      nextOrder: 0,
      nextRoute: 0,
      nextQueue: couriers.length,
      routeOutcomes: Object.fromEntries((board.routeOutcomes ?? []).map(o => [`${o.routeId}:${o.deliveryId}`, o.outcome])),
      deliveredAt: Object.fromEntries((board.routeOutcomes ?? []).filter(o => o.at).map(o => [`${o.routeId}:${o.deliveryId}`, ms(o.at!)])),
      routePositions: Object.fromEntries((board.routePositions ?? []).map(p =>
        [p.routeId, { latitude: p.latitude, longitude: p.longitude, recordedAt: ms(p.recordedAt) }])),
      locationOff: Object.fromEntries((board.locationOff ?? []).map(l =>
        [l.routeId, { since: local(l.since), reason: l.reason }])),
      ...(board.storeLocation ? { restaurantLocation: { ...board.storeLocation, confirmed: true as const, source: "mapbox" as const } } : {}),
    },
    versions: Object.fromEntries(board.routes.map(route => [route.id, route.compositionVersion])),
    orderIds: Object.fromEntries(board.orders.map(order => [order.deliveryId, order.orderId])),
    clockOffset,
  };
}
