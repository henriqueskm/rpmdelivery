// Connects a store to Saipos or Suitable (Open Delivery Logístico), from the Integrações page.
// POST { restaurantId, provider, merchantId } with the user's JWT (deployed WITH the Supabase JWT
// check); only an owner or manager of the store (integration_connect checks it). Issues a new client
// id and secret for the store, saves the secret apart (only the functions read it) and answers them
// ONCE, with the base URL the store's system calls. Connecting again replaces the credentials: the
// old ones, and the tokens they got, stop working. Nothing is logged but the outcome.
import { newCredentials, partnerBaseUrl, readConnectBody } from "../_shared/open-delivery.ts";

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
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

const ERRORS: Record<string, number> = { RPM_MANAGER_REQUIRED: 403, RPM_INTEGRATION_TAKEN: 409, RPM_INTEGRATION_FIELDS: 400 };

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !serviceKey || (runtime.env.get("OPEN_DELIVERY_TOKEN_KEY") ?? "").length < 32) {
    return reply(503, { error: "OPEN_DELIVERY_NOT_CONFIGURED" });
  }
  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  if (typeof user?.id !== "string") return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const input = readConnectBody(await request.json().catch(() => null));
  if (!input) return reply(400, { error: "RPM_INTEGRATION_FIELDS" });

  const credentials = newCredentials();
  const response = await fetch(`${baseUrl}/rest/v1/rpc/integration_connect`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      p_user_id: user.id, p_restaurant_id: input.restaurantId, p_provider: input.provider,
      p_external_account_id: input.merchantId, p_secret: { clientSecret: credentials.clientSecret },
      p_inbound_client_id: credentials.clientId,
    }),
  });
  const payload = await response.json().catch(() => null) as { message?: unknown } | null;
  if (!response.ok) {
    const code = typeof payload?.message === "string" && payload.message in ERRORS ? payload.message : "RPM_INTEGRATION_FAILED";
    console.warn("open-delivery-connect", input.provider, code);
    return reply(ERRORS[code] ?? 503, { error: code });
  }
  console.log("open-delivery-connect", input.provider, "CONNECTED");
  return reply(200, { ...credentials, baseUrl: partnerBaseUrl(baseUrl, input.provider) });
});
