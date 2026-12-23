import "server-only";
import { createClient } from "@supabase/supabase-js";

// What the panel's routing endpoints (/api/routing/*) share: who asks, for which store, about which points.

export type RoutePoint = { latitude: number; longitude: number };
const MAX_BODY = 8192;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const isPoint = (value: unknown): value is RoutePoint => {
  if (!value || typeof value !== "object") return false;
  const { latitude, longitude } = value as Record<string, unknown>;
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
};

/**
 * Body { restaurantId, points } (2 to [maxPoints]) from a signed-in member, or the refusal to answer.
 * [fromCourier]: the first point is where a courier is now, not a place of the store.
 * The database client carries the member's own login: the RPCs check the store.
 */
export async function readStorePoints(request: Request, maxPoints: number, unavailable: string) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reply({ message: "Requisição não permitida." }, 403);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim() !== "application/json")
    return reply({ message: "Formato inválido." }, 415);
  if (Number(request.headers.get("content-length")) > MAX_BODY) return reply({ message: "Requisição muito longa." }, 413);

  let restaurantId: string, points: RoutePoint[], fromCourier: boolean;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return reply({ message: "Requisição muito longa." }, 413);
    const body = JSON.parse(text) as Record<string, unknown>;
    if (typeof body.restaurantId !== "string" || !UUID.test(body.restaurantId)) throw new Error();
    if (!Array.isArray(body.points) || body.points.length < 2 || body.points.length > maxPoints || !body.points.every(isPoint))
      throw new Error();
    restaurantId = body.restaurantId;
    fromCourier = body.fromCourier === true;
    points = body.points.map(p => ({ latitude: p.latitude, longitude: p.longitude }));
  } catch {
    return reply({ message: "Pontos inválidos." }, 400);
  }

  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
  if (!token || token.length > 8192) return reply({ message: "Entre novamente para continuar." }, 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return reply({ message: unavailable }, 503);
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` },
      fetch: (target, init) => fetch(target, { ...init, signal: AbortSignal.timeout(8000) }) },
  });
  return { restaurantId, points, fromCourier, client };
}

/** The answer to a store RPC that failed. */
export function rpcFailure({ status, error }: { status: number; error: { message?: string } }, unavailable: string) {
  // An invalid or expired login is refused by PostgREST (401); another store's id by the RPC (403).
  if (status === 401 || /RPM_AUTH_REQUIRED/.test(error.message ?? "")) return reply({ message: "Entre novamente para continuar." }, 401);
  if (status === 403 || /RPM_MEMBER_REQUIRED/.test(error.message ?? "")) return reply({ message: "Esta loja não é sua." }, 403);
  return reply({ message: unavailable }, 503);
}
