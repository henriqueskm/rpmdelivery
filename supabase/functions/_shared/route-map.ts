// O mapa parado da rota do motoboy: o recorte (centro, zoom) que mostra a loja e todas as entregas, e o
// endereço da imagem no Mapbox (Static Images API). Sem Deno: testado no Node.
//
// Only the center, the zoom and the size leave for Mapbox. The points stay out of the request: the app
// draws them over the image with the same Web Mercator projection, from the frame in the answer.

export type Point = { longitude: number; latitude: number };
export type Frame = Point & { zoom: number };
/** A stop's pin, or the store's without a [deliveryId]. */
export type Pin = Point & { deliveryId?: string };
/** With a [deliveryId], the image is the close-up of that stop instead of the whole route. */
export type MapRequest = { routeId: string; deliveryId: string | null; width: number; height: number; dark: boolean; ownCredits: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Mapbox counts zoom over tiles of 512 pixels. */
const WORLD = 512;
/** Streets and their names, never a single block. */
const MAX_ZOOM = 16;
/** From this height on, it is the map in full screen: the close button sits over its top. */
const LARGE_HEIGHT = 300;
/** The close-up of one stop: its block and the ones around it, with every street's name. */
const CLOSE_ZOOM = 16.5;
/** The dark one is ours: supabase/map-styles/rpm-motoboy-escuro.json, kept in RPM's Mapbox account. */
const STYLES = { dark: "rpmhenrique/ctjss7adxvyhg9x2z4ru9y58x", light: "mapbox/streets-v12" };

/** The body of the app's request; null when something is missing or out of a phone's sizes. */
export function readRequest(input: unknown): MapRequest | null {
  const body = input as { routeId?: unknown; deliveryId?: unknown; width?: unknown; height?: unknown; dark?: unknown; ownCredits?: unknown } | null;
  if (typeof body?.routeId !== "string" || !UUID.test(body.routeId)) return null;
  if (body.deliveryId != null && (typeof body.deliveryId !== "string" || !UUID.test(body.deliveryId))) return null;
  const side = (value: unknown, max: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= max ? value : null;
  const width = side(body.width, 640), height = side(body.height, 1100);
  if (width === null || height === null) return null;
  return { routeId: body.routeId.toLowerCase(), deliveryId: body.deliveryId?.toLowerCase() ?? null, width, height, dark: body.dark === true,
    ownCredits: body.ownCredits === true };
}

/** The app's large map ({ routeId, live: true }): the route it is for; null when it is not that question. */
export function readLive(input: unknown): string | null {
  const body = input as { routeId?: unknown; live?: unknown } | null;
  return body?.live === true && typeof body.routeId === "string" && UUID.test(body.routeId) ? body.routeId.toLowerCase() : null;
}

/** What the app needs to draw the streets by itself: the same styles as the images, and a token that may leave the server. */
export function liveMap(token: string) {
  return { token, dark: `mapbox://styles/${STYLES.dark}`, light: `mapbox://styles/${STYLES.light}` };
}

/** The store and every stop with a pin, from get_courier_route(); null when the route is another one. */
export function routePoints(route: unknown, routeId: string): Pin[] | null {
  const read = route as { routeId?: unknown; restaurant?: unknown; stops?: unknown } | null;
  if (typeof read?.routeId !== "string" || read.routeId.toLowerCase() !== routeId) return null;
  const stops = Array.isArray(read.stops) ? read.stops.filter((stop) => stop?.status !== "CANCELLED") : [];
  const store = point(read.restaurant);
  return [...(store ? [store] : []), ...stops.flatMap((stop) => {
    const found = point(stop);
    return found ? [{ ...found, deliveryId: String(stop.deliveryId).toLowerCase() }] : [];
  })];
}

function point(place: unknown): Point | null {
  const { longitude, latitude } = (place ?? {}) as { longitude?: unknown; latitude?: unknown };
  if (longitude == null || latitude == null) return null;
  const x = Number(longitude), y = Number(latitude);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 85 ? { longitude: x, latitude: y } : null;
}

const toX = (longitude: number) => ((longitude + 180) / 360) * WORLD;
const toY = (latitude: number) =>
  (0.5 - Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) / (2 * Math.PI)) * WORLD;
const toLongitude = (x: number) => (x / WORLD) * 360 - 180;
const toLatitude = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** What the app asked for: the whole route, or one stop up close. Null without a pin to show. */
export function frameFor(pins: Pin[], { deliveryId, width, height }: MapRequest): Frame | null {
  if (deliveryId === null) return frameOf(pins, width, height);
  const stop = pins.find((pin) => pin.deliveryId === deliveryId);
  return stop ? { longitude: round(stop.longitude, 6), latitude: round(stop.latitude, 6), zoom: CLOSE_ZOOM } : null;
}

/** The closest frame with every point inside, leaving room for the pins at the borders. */
export function frameOf(points: Point[], width: number, height: number): Frame | null {
  if (points.length === 0) return null;
  const [top, side, bottom] = height >= LARGE_HEIGHT ? [116, 44, 40] : [28, 40, 32];
  const xs = points.map((p) => toX(p.longitude)), ys = points.map((p) => toY(p.latitude));
  const left = Math.min(...xs), right = Math.max(...xs), north = Math.min(...ys), south = Math.max(...ys);
  const fit = Math.min((width - 2 * side) / (right - left), (height - top - bottom) / (south - north));
  // Rounded down to what Mapbox accepts (two decimals): the app projects with the zoom that was drawn.
  const zoom = Math.max(0, Math.floor(Math.min(Math.log2(fit), MAX_ZOOM) * 100) / 100);
  const centerY = (north + south) / 2 + (bottom - top) / 2 / 2 ** zoom;
  return { longitude: round(toLongitude((left + right) / 2), 6), latitude: round(toLatitude(centerY), 6), zoom };
}

/**
 * Mapbox's logo and credits are always on the screen, as its terms ask: drawn by the app ([ownCredits]), or in
 * the image. App 1.0.20 does not say it, and draws them only over the large map.
 */
export function imageUrl(frame: Frame, { width, height, dark, ownCredits }: MapRequest, token: string): string {
  const url = new URL(`https://api.mapbox.com/styles/v1/${dark ? STYLES.dark : STYLES.light}/static/` +
    `${frame.longitude},${frame.latitude},${frame.zoom},0/${width}x${height}@2x`);
  url.searchParams.set("format", "webp");
  if (ownCredits || height >= LARGE_HEIGHT) { url.searchParams.set("logo", "false"); url.searchParams.set("attribution", "false"); }
  url.searchParams.set("access_token", token);
  return url.toString();
}
