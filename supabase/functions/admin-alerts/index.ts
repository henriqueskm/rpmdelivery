// POST {} with any signed-in user's JWT: the store that has just signed up, or the store or courier
// that has just sent a message. Sends the platform's waiting alerts ("loja nova", "mensagem
// recebida") as web push to the administrators' browsers that asked for them.
// The caller chooses nothing: what is sent was written by the database when the signup or the
// message was saved, and each alert is claimed once. The response carries only counts.
import {
  ADMIN_PUSH_TTL_SECONDS,
  PUSH_ENDPOINT,
  adminPushMessage,
  classifyPushResponse,
  combinePushOutcomes,
  pushRequest,
  readPushConfig,
  type ClaimedAdminAlert,
  type PushConfig,
  type PushOutcome,
} from "../_shared/webpush.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
}

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; payload: unknown }>;

/** One alert to every browser that wants it; a browser the push service no longer knows is forgotten. */
async function send(rpc: Rpc, config: PushConfig, alert: ClaimedAdminAlert) {
  const results: PushOutcome[] = [];
  for (const subscription of alert.subscriptions ?? []) {
    if (!PUSH_ENDPOINT.test(subscription.endpoint)) { results.push({ outcome: "FAILED", error: "INVALID_ENDPOINT" }); continue; }
    try {
      const request = await pushRequest(config, subscription, adminPushMessage(alert), alert.id, ADMIN_PUSH_TTL_SECONDS);
      const response = await fetch(request.url, { ...request.init, signal: AbortSignal.timeout(10_000) });
      await response.body?.cancel();
      const result = classifyPushResponse(response.status);
      if (result.outcome === "GONE") await rpc("drop_admin_push", { p_subscription_id: subscription.id });
      results.push(result);
    } catch {
      results.push({ outcome: "RETRY", error: "PUSH_UNREACHABLE" });
    }
  }
  return combinePushOutcomes(results).outcome;
}

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });

  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const push = readPushConfig((name) => runtime.env.get(name));
  if (!baseUrl || !serviceKey || !push) return reply(503, { error: "NOTIFICATIONS_NOT_CONFIGURED" });

  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  if (typeof user?.id !== "string") return reply(401, { error: "RPM_AUTH_REQUIRED" });

  const rpc: Rpc = async (name, args) => {
    const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };

  const claim = await rpc("claim_admin_alerts", {});
  if (!claim.ok) return reply(500, { error: "RPM_DISPATCH_FAILED" });
  const counts = { sent: 0, retry: 0, failed: 0 };
  for (const alert of (Array.isArray(claim.payload) ? claim.payload : []) as ClaimedAdminAlert[]) {
    const outcome = await send(rpc, push, alert);
    await rpc("complete_admin_alert", { p_alert_id: alert.id, p_outcome: outcome });
    counts[outcome === "SENT" ? "sent" : outcome === "RETRY" ? "retry" : "failed"] += 1;
  }
  return reply(200, counts);
});
