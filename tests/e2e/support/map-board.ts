import { expect, type Page } from "@playwright/test";
import { encodePolyline } from "../../../features/route-planning/polyline";
import { emptyBoard, mockSupabase, type RpcHandler } from "./supabase";

// A store in the middle of the evening, with every order on the map. Synthetic data only.

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
export const STORE = { latitude: -23.0058, longitude: -46.8389 };
/** Meters east and north of the store. */
export const near = (east: number, north: number) =>
  ({ latitude: STORE.latitude + north / 111_320, longitude: STORE.longitude + east / 102_460 });

const order = (ref: string, customer: string, neighborhood: string, deliveryStatus: string, age: number, extra: object = {}) => ({
  deliveryId: `d-${ref}`, orderId: `o-${ref}`, reference: ref, customer, phone: "+5511988887777",
  address: `Rua ${neighborhood}, ${ref}`, neighborhood, complement: null, notes: null,
  orderedAt: minutesAgo(age), createdAt: minutesAgo(age), promisedMinutes: 60,
  orderStatus: deliveryStatus === "DELIVERED" ? "DELIVERED" : ["WAITING", "ASSIGNED"].includes(deliveryStatus) ? "OPEN" : "DELIVERING",
  deliveryStatus, failedAttempts: 0, ...extra,
});
export const waitingOrder = (ref: string, customer: string, neighborhood: string, age: number, extra: object = {}) =>
  order(ref, customer, neighborhood, "WAITING", age, extra);

export function mapBoard() {
  return {
    ...emptyBoard(),
    storeLocation: STORE,
    couriers: [
      { shiftId: "s-1", name: "Rafael Souza", status: "ON_ROUTE", linkActive: true, requestedAt: minutesAgo(90), availableSince: minutesAgo(60) },
      { shiftId: "s-2", name: "Diego Ramos", status: "ON_ROUTE", linkActive: true, requestedAt: minutesAgo(90), availableSince: minutesAgo(60) },
      { shiftId: "s-3", name: "Marcos Pereira", status: "AVAILABLE", linkActive: true, requestedAt: minutesAgo(80), availableSince: minutesAgo(30) },
      { shiftId: "s-4", name: "João Martins", status: "AVAILABLE", linkActive: true, requestedAt: minutesAgo(70), availableSince: minutesAgo(20) },
      { shiftId: "s-5", name: "Carla Dias", status: "PENDING", linkActive: true, requestedAt: minutesAgo(2), availableSince: null },
    ],
    routes: [
      { id: "r-1", reference: "R-1", shiftId: "s-1", status: "ON_ROUTE", compositionVersion: 1, pickupReleasedAt: minutesAgo(26) as string | null,
        startedAt: minutesAgo(25) as string | null, deliveryIds: ["d-101", "d-102", "d-103"], retryDeliveryIds: [] },
      { id: "r-2", reference: "R-2", shiftId: "s-2", status: "ON_ROUTE", compositionVersion: 1, pickupReleasedAt: minutesAgo(12) as string | null,
        startedAt: minutesAgo(11) as string | null, deliveryIds: ["d-104", "d-105"], retryDeliveryIds: [] },
    ],
    orders: [
      order("101", "Helena Prado", "Centro", "DELIVERED", 40, near(-420, 260)),
      order("102", "Igor Nunes", "Vila Belém", "NEXT", 40, near(-980, 120)),
      order("103", "Lia Rocha", "Vila Santa Luzia", "ON_ROUTE", 38, near(-900, -640)),
      order("104", "Caio Telles", "Jardim Galetto", "NEXT", 30, near(1480, -120)),
      order("105", "Bia Melo", "Vila Santa Terezinha", "ON_ROUTE", 30, near(1050, 420)),
      order("201", "Mariana Costa", "Centro", "WAITING", 8, near(-260, 480)),
      order("202", "Lucas Ferreira", "Jardim Tereza", "WAITING", 12, near(620, -330)),
      order("203", "Beatriz Santos", "Jardim São Mateus", "WAITING", 75, near(330, 210)),
      order("204", "Ana Ribeiro", "Jardim de Lucca", "WAITING", 50, near(-120, -520)),
      order("205", "Otávio Lins", "Beija-Flor", "WAITING", 15, near(1180, -820)),
      order("206", "Sofia Prado", "Parque da Colina", "WAITING", 5),
    ],
    issues: [] as object[],
    routeOutcomes: [{ routeId: "r-1", deliveryId: "d-101", outcome: "DELIVERED", at: minutesAgo(9) }],
    routePositions: [
      { routeId: "r-1", ...near(-700, 330), recordedAt: minutesAgo(1) },
      { routeId: "r-2", ...near(720, 60), recordedAt: minutesAgo(1) },
    ],
  };
}

const plainStyle = { version: 8, name: "e2e", sources: {}, layers: [{ id: "fundo", type: "background", paint: { "background-color": "#ecf1e7" } }] };

type Point = { latitude: number; longitude: number };
/** A way along made-up streets: straight one way, then the other. 2 min and 600 m each. */
const corner = (from: Point, to: Point) => ({ seconds: 120, meters: 600,
  path: encodePolyline([from, { latitude: from.latitude, longitude: to.longitude }, to]) });

/** Street times between every two points: 1.35 × the straight line, at 25 km/h. */
function streetTable(points: Point[]) {
  const distances = points.map(a => points.map(b => Math.round(1.35 * Math.hypot((a.latitude - b.latitude) * 111_320, (a.longitude - b.longitude) * 102_460))));
  return { distances, durations: distances.map(row => row.map(meters => Math.round(meters / 6.94))), partial: false, fetched: 0 };
}

/**
 * Signs in to a store with [mapBoard] and an offline Mapbox. [maps]: how many maps the page has asked for;
 * [trips]: the trips whose way along the streets it asked for (both are billed). [ahead]: how many
 * milliseconds the server's clock is ahead of this computer's.
 */
export async function openMapStore(page: Page, { layout, style = plainStyle, board = mapBoard(), way = corner, ahead = 0, rpc }: {
  /** Commands of the test's own; `extraBoard` joins the board's answer. */
  rpc?: { handlers: Record<string, RpcHandler>; extraBoard: () => object };
  layout?: "map"; ahead?: number; style?: object; board?: ReturnType<typeof mapBoard>; way?: (from: Point, to: Point) => ReturnType<typeof corner> | null;
} = {}) {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  const maps = { count: 0 };
  const trips: Point[][] = [];
  if (layout) await page.addInitScript(value => window.localStorage.setItem("rpm:panel-layout", value), layout);
  await mockSupabase(page, { existing: true, rpc: {
    get_operations_board: () => ({ json: { ...board, ...rpc?.extraBoard(), serverNow: new Date(Date.now() + ahead).toISOString() } }),
    create_route: body => {
      calls.push({ fn: "create_route", body });
      const ids = body.p_delivery_ids as string[];
      const number = board.routes.length + 1;
      board.routes.push({ id: `r-${number}`, reference: `R-${number}`, shiftId: String(body.p_shift_id), status: "PREPARING", compositionVersion: 1,
        pickupReleasedAt: null, startedAt: null, deliveryIds: ids, retryDeliveryIds: [] });
      for (const item of board.orders) if (ids.includes(item.deliveryId)) item.deliveryStatus = "ASSIGNED";
      return { json: { routeId: `r-${number}` } };
    },
    decide_delivery_failure: body => {
      calls.push({ fn: "decide_delivery_failure", body });
      board.issues = [];
      board.orders.find(item => item.deliveryId === body.p_delivery_id)!.deliveryStatus = "ON_ROUTE";
      return { json: {} };
    },
    release_route_pickup: body => {
      calls.push({ fn: "release_route_pickup", body });
      board.routes.find(route => route.id === body.p_route_id)!.pickupReleasedAt = new Date().toISOString();
      return { json: { routeId: body.p_route_id } };
    },
    ...rpc?.handlers,
  } });
  await page.route(/^https:\/\/(api|events)\.mapbox\.com\//, route => {
    if (!new URL(route.request().url()).pathname.startsWith("/styles/v1/mapbox/streets-v12")) return route.fulfill({ status: 204, body: "" });
    maps.count += 1;
    return route.fulfill({ json: style });
  });
  await page.route("**/api/routing/paths", route => {
    const { points } = route.request().postDataJSON() as { points: Point[] };
    trips.push(points);
    return route.fulfill({ json: { legs: points.slice(1).map((to, i) => way(points[i], to)), fetched: 0, partial: false } });
  });
  await page.route("**/api/routing/legs", route =>
    route.fulfill({ json: streetTable((route.request().postDataJSON() as { points: Point[] }).points) }));
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("operador@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("Test-only-password-123!");
  await page.getByRole("button", { name: "Entrar na minha conta" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return { calls, maps, trips, board };
}
