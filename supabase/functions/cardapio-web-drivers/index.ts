// POST { restaurantId } with the member's JWT (the Cardápio Web card on the Integrações page):
// the store's active drivers registered in Cardápio Web, { drivers: [{ id, name }] }, so the owner
// or manager picks the driver for each courier (set_cardapio_web_driver saves the pick). Only the
// store's owner or manager; at most 500 drivers (5 pages).
import { driversUrl, readCwConfig } from "../_shared/cardapio-web/api.ts";
import { CwAuthLost, cwSession } from "../_shared/cardapio-web/client.ts";
import { parseDrivers, type CwDriver } from "../_shared/cardapio-web/progress.ts";
import { CORS, env, reply, runtime, serviceCall, signedInUser, UUID } from "../_shared/cardapio-web/runtime.ts";

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readCwConfig(env);
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "CARDAPIO_WEB_NOT_CONFIGURED" });
  const userId = await signedInUser(request, baseUrl, serviceKey);
  if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const input = await request.json().catch(() => null);
  const restaurantId = input?.restaurantId;
  if (typeof restaurantId !== "string" || !UUID.test(restaurantId)) return reply(400, { error: "RPM_STORE_FIELDS" });

  const service = serviceCall(baseUrl, serviceKey);
  const link = await service("cardapio_web_manager_link", { p_user_id: userId, p_restaurant_id: restaurantId });
  if (!link.ok || typeof link.payload !== "string") {
    const message = (link.payload as { message?: unknown } | null)?.message;
    if (message === "RPM_MANAGER_REQUIRED") return reply(403, { error: message });
    if (message === "RPM_INTEGRATION_OFF") return reply(404, { error: message });
    return reply(500, { error: "RPM_DRIVERS_FAILED" });
  }
  const session = cwSession(config, service, link.payload);
  const drivers: CwDriver[] = [];
  try {
    for (let page = 1; page <= 5; page += 1) {
      const path = driversUrl(config, page).slice(config.apiBase.length);
      const response = await session.call("GET", path);
      if (!response.ok) {
        await response.body?.cancel();
        return reply(502, { error: response.status === 403 ? "CW_SCOPE" : "CW_UNAVAILABLE" });
      }
      const read = parseDrivers(await response.json().catch(() => null));
      drivers.push(...read.drivers);
      if (page >= read.pages) break;
    }
  } catch (error) {
    return error instanceof CwAuthLost ? reply(409, { error: "CW_AUTH_LOST" }) : reply(502, { error: "CW_UNAVAILABLE" });
  }
  drivers.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return reply(200, { drivers });
});
