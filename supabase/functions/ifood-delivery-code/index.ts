// iFood (módulo Logistics), fase 3: o código de entrega.
// POST { deliveryId, requestId, code, latitude?, longitude?, accuracy? } with the courier's JWT, from
// the courier app at the customer's door. Checks in the database that this courier carries that stop
// now and that iFood asked for the code; sends arrivedAtDestination if it did not reach iFood yet;
// asks iFood to verify the code; when iFood accepts, completes the delivery as the courier
// (complete_delivery, so every rule of "Entregue" still applies). Answers:
//   200 { delivered: true }
//   422 IFOOD_CODE_WRONG: the code did not match; the courier types it again.
//   503 IFOOD_UNAVAILABLE / IFOOD_NOT_READY: nothing changed; try again with the same digits.
//   502 IFOOD_REFUSED: iFood refused the call for another reason.
//   409 RPM_*: the stop changed (cancelled, another courier, too many wrong codes…).
// Steps 1-4 still queued are sent here first (the courier may have no panel or signal behind them).
// The code is never stored or returned; when iFood refuses a call, the log keeps iFood's status and
// message with the typed code replaced by ****.
import {
  arrivedUrl,
  classifyArrival,
  classifyVerification,
  isDeliveryCode,
  readIfoodConfig,
  verifyCodeRequest,
  verifyCodeUrl,
} from "../_shared/ifood.ts";
import { ifood } from "../_shared/ifood-client.ts";
import { refusal, sendIfoodSteps } from "../_shared/ifood-steps.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RPM_CODE = /RPM_[A-Z_]+/;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
}

const coordinate = (value: unknown, limit: number) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;

type Begin = { routeId: string; orderId: string; verified: boolean; arrivedSent: boolean; stepsPending: boolean };

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });

  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = runtime.env.get("SUPABASE_ANON_KEY");
  const config = readIfoodConfig((name) => runtime.env.get(name));
  if (!baseUrl || !serviceKey || !anonKey || !config) return reply(503, { error: "IFOOD_NOT_CONFIGURED" });

  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: anonKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  if (typeof user?.id !== "string") return reply(401, { error: "RPM_AUTH_REQUIRED" });

  const input = await request.json().catch(() => null);
  const deliveryId = typeof input?.deliveryId === "string" ? input.deliveryId.toLowerCase() : "";
  const requestId = typeof input?.requestId === "string" ? input.requestId.toLowerCase() : "";
  const code: unknown = input?.code;
  if (!UUID.test(deliveryId) || !UUID.test(requestId) || !isDeliveryCode(code)) return reply(400, { error: "RPM_IFOOD_FIELDS" });
  const latitude = coordinate(input?.latitude, 90);
  const longitude = coordinate(input?.longitude, 180);
  const accuracy = typeof input?.accuracy === "number" && Number.isFinite(input.accuracy) && input.accuracy >= 0 ? input.accuracy : null;

  // The service key goes in both headers, as in ifood-sync and dispatch-notifications: with the public key
  // as apikey the database takes the call as an ordinary user, and the service-only functions refuse it.
  const rest = async (path: string, key: string, args: Record<string, unknown>) => {
    const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
      method: "POST",
      headers: { apikey: key === serviceKey ? serviceKey : anonKey, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };
  const service = (name: string, args: Record<string, unknown>) => rest(`rpc/${name}`, serviceKey, args);
  const refused = (payload: unknown) => {
    const match = RPM_CODE.exec(String((payload as { message?: unknown } | null)?.message ?? ""));
    return match ? reply(409, { error: match[0] }) : reply(500, { error: "IFOOD_CODE_FAILED" });
  };

  const begin = await service("begin_ifood_delivery_code", { p_user_id: user.id, p_delivery_id: deliveryId });
  let started = begin.payload as Begin | null;
  if (!begin.ok || typeof started?.orderId !== "string") return refused(begin.payload);

  // iFood takes arrivedAtDestination only after the courier, the pickup and the dispatch. Steps still
  // queued (no app or panel sent them yet) are sent now, in order, then the stop is read again.
  if (!started.verified && !started.arrivedSent && started.stepsPending) {
    await sendIfoodSteps(config, service,
      { name: "claim_ifood_route_actions", args: { p_user_id: user.id, p_route_id: started.routeId } }, "ifood-delivery-code");
    const again = await service("begin_ifood_delivery_code", { p_user_id: user.id, p_delivery_id: deliveryId });
    started = again.payload as Begin | null;
    if (!again.ok || typeof started?.orderId !== "string") return refused(again.payload);
    if (started.stepsPending) return reply(503, { error: "IFOOD_NOT_READY" });
  }
  const routeId = started.routeId;
  const finish = (outcome: "ARRIVED" | "WRONG" | "VERIFIED") =>
    service("finish_ifood_delivery_code", { p_delivery_id: deliveryId, p_route_id: routeId, p_outcome: outcome });

  if (!started.verified) {
    if (!started.arrivedSent) {
      let arrival: "DONE" | "RETRY" | "REFUSED";
      try {
        const response = await ifood(config, arrivedUrl(started.orderId), { method: "POST" });
        arrival = classifyArrival(response.status);
        if (arrival === "DONE") await response.body?.cancel();
        else console.warn(`ifood-delivery-code: iFood arrivedAtDestination → ${await refusal(response)}`);
      } catch {
        arrival = "RETRY";
        console.warn("ifood-delivery-code: iFood arrivedAtDestination → unreachable");
      }
      if (arrival === "RETRY") return reply(503, { error: "IFOOD_UNAVAILABLE" });
      if (arrival === "REFUSED") return reply(502, { error: "IFOOD_REFUSED" });
      await finish("ARRIVED");
    }

    let verification: ReturnType<typeof classifyVerification>;
    try {
      const response = await ifood(config, verifyCodeUrl(started.orderId), verifyCodeRequest(code));
      // The body decides too (an empty 200 is the confirmation; 422 ORDER_ALREADY_CONFIRMED as well).
      const text = await response.text().catch(() => "");
      let payload: unknown = null;
      try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
      verification = classifyVerification(response.status, payload);
      // The function's log says what iFood answered when it was not a plain yes, with the typed code hidden.
      if (!response.ok || verification !== "VERIFIED")
        console.warn(`ifood-delivery-code: iFood verifyDeliveryCode → ${response.status} ${text.replace(/\s+/g, " ").slice(0, 300).split(code).join("****")}`.trim());
    } catch {
      verification = "RETRY";
      console.warn("ifood-delivery-code: iFood verifyDeliveryCode → unreachable");
    }
    if (verification === "WRONG") {
      await finish("WRONG");
      return reply(422, { error: "IFOOD_CODE_WRONG" });
    }
    if (verification === "RETRY") return reply(503, { error: "IFOOD_UNAVAILABLE" });
    if (verification === "REFUSED") return reply(502, { error: "IFOOD_REFUSED" });
    // Recorded before completing: if the completion's answer is lost, a retry only completes.
    const recorded = await finish("VERIFIED");
    if (!recorded.ok) return reply(503, { error: "IFOOD_UNAVAILABLE" });
  }

  // As the courier: the delivery's own rules (route, stop, idempotency) run again. The code proves
  // the courier was at the door, so a far reading is accepted; the store still sees the distance.
  const completed = await rest("rpc/complete_delivery", jwt, {
    p_request_id: requestId, p_route_id: started.routeId, p_delivery_id: deliveryId,
    p_latitude: latitude !== null && longitude !== null ? latitude : null,
    p_longitude: latitude !== null && longitude !== null ? longitude : null,
    p_accuracy: latitude !== null && longitude !== null ? accuracy : null,
    p_confirm_far: true,
  });
  if (!completed.ok) return refused(completed.payload);
  return reply(200, { delivered: true });
});
