// What the customer's tracking page shows for each answer of get_tracking.
// Pure: the page component only renders this.
import { decodePolyline, encodePolyline } from "../../features/route-planning/polyline.ts";
import { parseChatSummary, type TrackingChatSummary } from "./chat.ts";

export type TrackingStatus =
  | "PREPARING" | "ON_ROUTE" | "NEXT" | "ATTEMPT_FAILED"
  | "RETURNING_TO_STORE" | "DELIVERED" | "CANCELLED";

export type TrackingPoint = { latitude: number; longitude: number };

/** Before the customer's turn: the ~1 km cell the courier is in, never the point itself. */
export type CourierArea = TrackingPoint & { radiusMeters: number; recordedAt: string };

/** The way along the streets still ahead of the courier, from the ones the store's panel already keeps. */
export type CourierWay = {
  /** From the courier to this customer's pin. */
  line: TrackingPoint[];
  meters: number;
  /** The ride left; null when the courier's last reading is too old to count from. */
  seconds: number | null;
};

export type Tracking = {
  status: TrackingStatus;
  restaurantName: string;
  issueReason: string | null;
  stopsBefore: number | null;
  /** Exact position, only when this order is next. */
  courier: (TrackingPoint & { recordedAt: string }) | null;
  courierArea: CourierArea | null;
  /** Only with [courier], until they are at the door; null when no kept way leads from where they are. */
  courierWay: CourierWay | null;
  /** Courier to this customer's pin: rounded up to 500 m before the turn, to 50 m on it. */
  distanceMeters: number | null;
  destination: TrackingPoint | null;
  /** The store's pin while the order is still coming: the map shows from the kitchen on. */
  store: TrackingPoint | null;
  startedAt: string | null;
  deliveredAt: string | null;
  /** The store's promise for this order (ordered at + promised minutes), when it has one. */
  promisedAt: string | null;
  /** The courier is at the door (GPS within 100 m, or "Cheguei" in the app): only while this order is next. */
  arrivedAt: string | null;
  /** The store asks for a code at the door: the last 4 digits of the customer's phone. */
  deliveryCode: boolean;
  /** The code itself; null when none is asked, or from a database without 20270104120000. */
  deliveryCodeDigits: string | null;
  /** The chat with the courier: null for an iFood order, or before the order leaves with nothing said. */
  chat: TrackingChatSummary | null;
};

const STATUSES: readonly TrackingStatus[] = [
  "PREPARING", "ON_ROUTE", "NEXT", "ATTEMPT_FAILED", "RETURNING_TO_STORE", "DELIVERED", "CANCELLED",
];

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function point(value: unknown): TrackingPoint | null {
  const item = record(value);
  if (!item) return null;
  const { latitude, longitude } = item;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function text(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

/**
 * The server cuts the kept way at the courier: `start` is the closest point and the next corner, `rest` the
 * encoded text from that corner on (each pair is relative to the one before it).
 */
function courierWay(value: unknown, courier: TrackingPoint | null, destination: TrackingPoint | null): CourierWay | null {
  const item = record(value);
  if (!item || !courier || !destination || !Array.isArray(item.start) || typeof item.rest !== "string") return null;
  const start = item.start.map(point);
  const [nearest, corner] = start;
  if (start.length !== 2 || !nearest || !corner) return null;
  const { meters, seconds } = item;
  const amount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!amount(meters)) return null;
  const ahead = decodePolyline(encodePolyline([corner]) + item.rest);
  if (!ahead.every(point)) return null;
  // The streets start at the curb: the line still touches the courier and the customer's pin.
  const line = [courier, nearest, ...ahead, destination].map(({ latitude, longitude }) => ({ latitude, longitude }));
  return { line, meters, seconds: amount(seconds) ? seconds : null };
}

/** Narrows the RPC answer; anything unexpected becomes null (shown as an error). */
export function parseTracking(value: unknown): Tracking | null {
  const item = record(value);
  if (!item || !STATUSES.includes(item.status as TrackingStatus)) return null;
  const restaurantName = text(item.restaurantName);
  if (!restaurantName) return null;
  const position = point(item.courier);
  const recordedAt = text(record(item.courier)?.recordedAt);
  const courier = position && recordedAt ? { ...position, recordedAt } : null;
  const destination = point(item.destination);
  const arrivedAt = item.status === "NEXT" ? text(item.arrivedAt) : null;
  const area = point(item.courierArea);
  const areaAt = text(record(item.courierArea)?.recordedAt);
  const radius = record(item.courierArea)?.radiusMeters;
  const stops = item.stopsBefore;
  const distance = item.distanceMeters;
  const deliveryCode = item.deliveryCode === true
    && (item.status === "PREPARING" || item.status === "ON_ROUTE" || item.status === "NEXT");
  const digits = text(item.deliveryCodeDigits);
  return {
    status: item.status as TrackingStatus,
    restaurantName,
    issueReason: text(item.issueReason),
    stopsBefore: typeof stops === "number" && Number.isInteger(stops) && stops >= 0 ? stops : null,
    courier,
    courierArea: area && areaAt && typeof radius === "number" && radius > 0 && radius <= 5_000
      ? { ...area, radiusMeters: radius, recordedAt: areaAt } : null,
    courierWay: item.status === "NEXT" && !arrivedAt ? courierWay(item.courierWay, courier, destination) : null,
    distanceMeters: typeof distance === "number" && Number.isFinite(distance) && distance >= 0 ? Math.round(distance) : null,
    destination,
    store: point(item.storeLocation),
    startedAt: text(item.startedAt),
    deliveredAt: text(item.deliveredAt),
    promisedAt: text(item.promisedAt),
    arrivedAt,
    deliveryCode,
    deliveryCodeDigits: deliveryCode && digits && /^\d{4}$/.test(digits) ? digits : null,
    chat: parseChatSummary(item.chat),
  };
}

export type TrackingView = {
  tone: "waiting" | "moving" | "next" | "attention" | "done" | "stopped";
  title: string;
  detail: string;
  /** Index of the current step in TRACKING_STEPS, or null when off the happy path. */
  step: number | null;
  showMap: boolean;
};

export const TRACKING_STEPS = ["Em preparo", "A caminho", "Você é o próximo", "Entregue"] as const;

const ISSUE_DETAIL: Record<string, string> = {
  CUSTOMER_NOT_FOUND: "O entregador não encontrou você no endereço.",
  CUSTOMER_NOT_RESPONDING: "O entregador chamou, mas ninguém atendeu.",
  ADDRESS_PROBLEM: "O entregador teve um problema com o endereço.",
  OTHER: "O entregador teve um imprevisto nesta entrega.",
};

const distanceAmount = (meters: number) => meters >= 1000
  ? `${(meters / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`
  : `${meters} m`;

/** "a menos de 2 km de você" before the turn (the server already rounded up), "a 650 m de você" on it. */
export function distanceText(meters: number | null, approximate: boolean) {
  if (meters === null) return null;
  const amount = distanceAmount(meters);
  return approximate ? `a menos de ${amount} de você` : `a ${amount} de você`;
}

/** "a 1,8 km pelas ruas": the kept way measures better than the straight line when there is one. */
export function wayText(way: CourierWay) {
  return `a ${distanceAmount(Math.max(50, Math.round(way.meters / 50) * 50))} pelas ruas`;
}

export function stopsBeforeText(stops: number | null) {
  if (stops === null || stops === 0) return null;
  return stops === 1 ? "1 entrega antes da sua" : `${stops} entregas antes da sua`;
}

/** Same radius as the server's "está chegando" (enqueue_courier_nearby_push): about a minute on a motorcycle. */
export const ARRIVING_METERS = 500;

/** The customer's turn and the courier within 500 m: time to go to the door. */
export function isArriving(tracking: Tracking) {
  return tracking.status === "NEXT" && tracking.distanceMeters !== null && tracking.distanceMeters <= ARRIVING_METERS;
}

/** The store and the customer's address together say where it comes from and where it goes; one alone says nothing. */
function hasPins(tracking: Tracking) {
  return tracking.store !== null && tracking.destination !== null;
}

export function trackingView(tracking: Tracking): TrackingView {
  const store = tracking.restaurantName;
  switch (tracking.status) {
    case "PREPARING":
      return { tone: "waiting", step: 0, showMap: hasPins(tracking), title: "Pedido em preparo",
        detail: `O pedido ainda não saiu de ${store}.` };
    case "ON_ROUTE":
      return { tone: "moving", step: 1, showMap: tracking.courierArea !== null || hasPins(tracking), title: "Seu pedido está a caminho",
        detail: tracking.stopsBefore
          ? "O entregador está fazendo outra entrega antes da sua."
          : "O entregador já está na rua com o seu pedido." };
    case "NEXT":
      if (tracking.arrivedAt) return { tone: "next", step: 2, showMap: true, title: "O entregador chegou!",
        detail: "Ele está no seu endereço. Vá recebê-lo na porta." };
      if (isArriving(tracking)) return { tone: "next", step: 2, showMap: true, title: "Seu pedido está chegando!",
        detail: "Vá recebê-lo na porta: o entregador está quase aí." };
      return { tone: "next", step: 2, showMap: true, title: "Você é o próximo!",
        detail: "O entregador está indo agora para o seu endereço." };
    case "ATTEMPT_FAILED":
      return { tone: "attention", step: null, showMap: false, title: "Não conseguimos entregar",
        detail: `${ISSUE_DETAIL[tracking.issueReason ?? ""] ?? ISSUE_DETAIL.OTHER} ${store} vai decidir o próximo passo.` };
    case "RETURNING_TO_STORE":
      return { tone: "stopped", step: null, showMap: false, title: "O pedido voltou para a loja",
        detail: `Fale com ${store} para combinar uma nova entrega.` };
    case "DELIVERED":
      return { tone: "done", step: 3, showMap: false, title: "Pedido entregue",
        detail: `Obrigado por pedir em ${store}.` };
    case "CANCELLED":
      return { tone: "stopped", step: null, showMap: false, title: "Entrega cancelada",
        detail: `Fale com ${store} se tiver alguma dúvida.` };
  }
}

export type TrackingTime = { label: string; time: string; late: boolean };

/**
 * The big time under the steps: when it was delivered, or the store's promise while it is still coming
 * ("Passou da previsão" once that time is gone, never a made-up new one). Nothing off the happy path.
 */
export function trackingTime(tracking: Tracking, now: number, timeZone?: string): TrackingTime | null {
  if (tracking.status === "DELIVERED") {
    const time = clockTime(tracking.deliveredAt, timeZone);
    return time ? { label: "Entregue às", time, late: false } : null;
  }
  if (tracking.status !== "PREPARING" && tracking.status !== "ON_ROUTE" && tracking.status !== "NEXT") return null;
  const time = clockTime(tracking.promisedAt, timeZone);
  if (!time) return null;
  const late = new Date(tracking.promisedAt!).getTime() < now;
  return late ? { label: "Passou da previsão de", time, late } : { label: "Previsão de entrega até", time, late };
}

/** "6 min" until the courier gets here, on the customer's turn; null at the door or with nothing sure to say. */
export function arrivalMinutes(tracking: Tracking) {
  if (!tracking.courierWay || tracking.courierWay.seconds === null) return null;
  return `${Math.max(1, Math.ceil(tracking.courierWay.seconds / 60))} min`;
}

/** Seconds until the next refresh, or null when nothing else will change. */
export function refreshSeconds(status: TrackingStatus) {
  if (status === "DELIVERED" || status === "CANCELLED") return null;
  return status === "PREPARING" || status === "RETURNING_TO_STORE" ? 30 : 15;
}

export function clockTime(iso: string | null, timeZone?: string) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone });
}
