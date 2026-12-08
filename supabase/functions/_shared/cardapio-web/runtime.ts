// What the four Cardápio Web Edge Functions share on Deno: the environment, JSON answers with CORS
// (the panel calls three of them), the service-role RPC and the signed-in user behind a JWT.
import type { ServiceCall } from "../integrations/outbox.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
export const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;
export const env = (name: string) => runtime.env.get(name);

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};

export const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

/** The service-role RPC (PostgREST). payload is the function's answer, or { message } on an error. */
export function serviceCall(baseUrl: string, serviceKey: string): ServiceCall {
  return async (name, args) => {
    const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8000),
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };
}

/** The user's id behind the request's JWT; null when there is none or it is not valid. */
export async function signedInUser(request: Request, baseUrl: string, serviceKey: string): Promise<string | null> {
  const jwt = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const auth = await fetch(`${baseUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${jwt}` } });
  const user = auth.ok ? await auth.json().catch(() => null) : null;
  return typeof user?.id === "string" ? user.id : null;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
