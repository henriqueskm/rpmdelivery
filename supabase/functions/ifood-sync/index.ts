// POST { restaurantId } with the signed-in user's JWT (a member of the store), every 30 s from the
// panel. Reads the store's iFood events (at most once per 29 s per store, however many panels are
// open), brings each new own-delivery order in through import_order (as that user, so the
// database checks membership again) and cancels a waiting order iFood cancelled. Then acknowledges
// the events. The response carries only counts: never a customer's name, phone or address.
import {
  ACK_URL,
  POLLING_URL,
  TOKEN_URL,
  isTransient,
  orderToImport,
  orderUrl,
  parseEvents,
  parseToken,
  planEvents,
  readIfoodConfig,
  tokenRequest,
  type IfoodConfig,
} from "../_shared/ifood.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const TIMEOUT = 10_000;

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
}

// The token lives as long as this instance (about 6 h at iFood; renewed 5 min early or after a 401).
let cached: { token: string; expiresAt: number } | null = null;

async function ifoodToken(config: IfoodConfig, renew = false): Promise<string | null> {
  if (!renew && cached && cached.expiresAt > Date.now()) return cached.token;
  cached = null;
  const response = await fetch(TOKEN_URL, { ...tokenRequest(config), signal: AbortSignal.timeout(TIMEOUT) });
  cached = response.ok ? parseToken(await response.json().catch(() => null), Date.now()) : null;
  if (!response.ok) await response.body?.cancel();
  return cached?.token ?? null;
}

/** An iFood call with the token; one renewal and retry on 401. */
async function ifood(config: IfoodConfig, url: string, init: RequestInit = {}): Promise<Response> {
  for (const renew of [false, true]) {
    const token = await ifoodToken(config, renew);
    if (!token) return new Response(null, { status: 401 });
    const response = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.status !== 401 || renew) return response;
    await response.body?.cancel();
  }
  throw new Error("unreachable");
}

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });

  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = runtime.env.get("SUPABASE_ANON_KEY");
  if (!baseUrl || !serviceKey || !anonKey) return reply(503, { error: "IFOOD_NOT_CONFIGURED" });
  // Most stores have no iFood: a normal answer (not an error in every panel's console), and the panel stops asking.
  const config = readIfoodConfig((name) => runtime.env.get(name));

  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: anonKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  if (typeof user?.id !== "string") return reply(401, { error: "RPM_AUTH_REQUIRED" });

  const input = await request.json().catch(() => null);
  const restaurantId = typeof input?.restaurantId === "string" ? input.restaurantId.toLowerCase() : "";
  if (!UUID.test(restaurantId)) return reply(400, { error: "RPM_STORE_FIELDS" });
  const merchantId = config?.merchants.get(restaurantId);
  if (!config || !merchantId) return reply(200, { linked: false });

  // As the user: import_order and cancel_order check the membership themselves.
  const asUser = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: anonKey, authorization: `Bearer ${jwt}`, "content-type": "application/json" },
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };

  const claim = await fetch(`${baseUrl}/rest/v1/rpc/claim_ifood_poll`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ p_user_id: user.id, p_restaurant_id: restaurantId }),
  });
  const claimed = await claim.json().catch(() => null);
  if (!claim.ok) {
    const notFound = claimed?.message === "RPM_STORE_NOT_FOUND";
    return reply(notFound ? 404 : 500, { error: notFound ? "RPM_STORE_NOT_FOUND" : "IFOOD_SYNC_FAILED" });
  }
  if (claimed !== true) return reply(200, { linked: true, polled: false });

  const counts = { linked: true, polled: true, events: 0, imported: 0, known: 0, skipped: 0, failed: 0, retry: 0, cancelled: 0, cancelledOnRoute: 0 };
  let polling: Response;
  try {
    polling = await ifood(config, POLLING_URL, { headers: { "x-polling-merchants": merchantId } });
  } catch {
    return reply(502, { error: "IFOOD_UNREACHABLE" });
  }
  if (polling.status === 204) return reply(200, counts);
  if (!polling.ok) {
    await polling.body?.cancel();
    return reply(502, { error: polling.status === 401 ? "IFOOD_AUTH_FAILED" : polling.status === 403 ? "IFOOD_NOT_AUTHORIZED" : "IFOOD_POLLING_FAILED", status: polling.status });
  }
  const events = parseEvents(await polling.json().catch(() => null));
  counts.events = events.length;
  const plan = planEvents(events, merchantId);

  // Orders this store already has: never fetched again (each status change is another event).
  const wanted = [...new Set([...plan.toImport, ...plan.cancelled])];
  const known = new Map<string, string>();
  if (wanted.length) {
    const list = wanted.map(id => `"${id.replace(/["\\]/g, "")}"`).join(",");
    const found = await asUser(`orders?select=id,external_id&restaurant_id=eq.${restaurantId}&source=eq.IFOOD&external_id=in.(${encodeURIComponent(list)})`);
    if (!found.ok || !Array.isArray(found.payload)) return reply(500, { error: "IFOOD_SYNC_FAILED" });
    for (const row of found.payload as { id: string; external_id: string }[]) known.set(row.external_id, row.id);
  }

  // Orders whose events stay unacknowledged, to come back on the next read.
  const keep = new Set<string>();
  for (const orderId of plan.toImport) {
    if (known.has(orderId)) { counts.known += 1; continue; }
    let details: Response;
    try {
      details = await ifood(config, orderUrl(orderId));
    } catch {
      keep.add(orderId); counts.retry += 1; continue;
    }
    if (!details.ok) {
      await details.body?.cancel();
      if (isTransient(details.status)) { keep.add(orderId); counts.retry += 1; } else counts.skipped += 1;
      continue;
    }
    const order = orderToImport(await details.json().catch(() => null));
    if ("skip" in order) { counts[order.skip === "INVALID" ? "failed" : "skipped"] += 1; continue; }
    const result = await asUser("rpc/import_order", {
      method: "POST", body: JSON.stringify({ p_restaurant_id: restaurantId, ...order.import }),
    });
    if (result.ok) counts[result.payload?.created ? "imported" : "known"] += 1;
    else counts.failed += 1;
  }

  for (const orderId of plan.cancelled) {
    const id = known.get(orderId);
    if (!id) continue;
    const result = await asUser("rpc/cancel_order", {
      method: "POST", body: JSON.stringify({ p_restaurant_id: restaurantId, p_order_id: id }),
    });
    if (result.ok) counts.cancelled += 1;
    else if (result.payload?.message === "RPM_ORDER_NOT_CANCELLABLE") counts.cancelledOnRoute += 1;
    else { keep.add(orderId); counts.retry += 1; }
  }

  // Never another store's events: acknowledged here, that store would never see them.
  const ours = (merchant: string | null) => !merchant || merchant.toLowerCase() === merchantId;
  const ack = events.filter(e => ours(e.merchantId) && (!e.orderId || !keep.has(e.orderId))).map(e => ({ id: e.id }));
  if (ack.length) {
    try {
      const response = await ifood(config, ACK_URL, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ack),
      });
      await response.body?.cancel();
      if (!response.ok) return reply(502, { error: "IFOOD_ACK_FAILED", status: response.status, ...counts });
    } catch {
      return reply(502, { error: "IFOOD_ACK_FAILED", ...counts });
    }
  }
  return reply(200, counts);
});
