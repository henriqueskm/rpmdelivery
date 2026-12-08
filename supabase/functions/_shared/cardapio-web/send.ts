// One step of the delivery's progress, told to Cardápio Web (cardapio-web-outbox). Dependency-
// injected, so the unit tests run it with fakes. progress.ts says which call each step is.
import type { ActionResult, ClaimedIntegrationAction, ServiceCall } from "../integrations/outbox.ts";
import { CwAuthLost, reportAuthLost, type CwSession } from "./client.ts";
import { driversUrl, type CwConfig } from "./api.ts";
import { matchDriver, outcomeFor, parseDrivers, requestFor, type CwDriver } from "./progress.ts";

export type SendDeps = {
  config: CwConfig;
  service: ServiceCall;
  session: (integrationId: string) => CwSession;
  today: () => string;
};

/** A sender for one outbox run: the drivers of each link are read at most once per run. */
export function cwSender(deps: SendDeps): (item: ClaimedIntegrationAction) => Promise<ActionResult> {
  const sessions = new Map<string, CwSession>();
  const driverLists = new Map<string, CwDriver[] | null>();
  const sessionFor = (id: string) => {
    let session = sessions.get(id);
    if (!session) { session = deps.session(id); sessions.set(id, session); }
    return session;
  };

  const activeDrivers = async (integrationId: string): Promise<CwDriver[] | null> => {
    if (driverLists.has(integrationId)) return driverLists.get(integrationId)!;
    const list: CwDriver[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const response = await sessionFor(integrationId).call("GET", driversUrl(deps.config, page).slice(deps.config.apiBase.length));
      if (!response.ok) { await response.body?.cancel(); driverLists.set(integrationId, null); return null; }
      const read = parseDrivers(await response.json().catch(() => null));
      list.push(...read.drivers);
      if (page >= read.pages) break;
    }
    driverLists.set(integrationId, list);
    return list;
  };

  /** The courier's driver: the store's pick, else the one driver with the courier's exact name. */
  const driverFor = async (item: ClaimedIntegrationAction): Promise<number | null> => {
    const courier = item.courier;
    if (!courier?.id) return null;
    const picked = await deps.service("cardapio_web_driver_for", { p_integration_id: item.integrationId, p_courier_id: courier.id });
    if (!picked.ok) throw new Error("RPM_DRIVER_READ_FAILED");
    if (typeof picked.payload === "number") return picked.payload;
    const drivers = await activeDrivers(item.integrationId);
    const match = drivers ? matchDriver(courier.name, drivers) : null;
    if (!match) return null;
    await deps.service("cardapio_web_remember_driver", { p_integration_id: item.integrationId,
      p_courier_id: courier.id, p_driver_id: match.id, p_driver_name: match.name }).catch(() => null);
    return match.id;
  };

  const currentStatus = async (session: CwSession, path: string): Promise<string | null> => {
    const response = await session.call("GET", path);
    if (!response.ok) { await response.body?.cancel(); return null; }
    const order = await response.json().catch(() => null) as { status?: unknown } | null;
    return typeof order?.status === "string" ? order.status : null;
  };

  return async (item) => {
    if (item.action !== "COURIER_ASSIGNED" && item.action !== "DISPATCHED" && item.action !== "DELIVERED")
      return { outcome: "SKIPPED" };
    try {
      const request = requestFor(item, item.action === "COURIER_ASSIGNED" ? await driverFor(item) : null);
      if ("outcome" in request) return request;
      const session = sessionFor(item.integrationId);
      const orderPath = request.path.replace(/\/[a-z_]+$/, "");
      let response = await session.call(request.method, request.path, request.body);
      if (response.ok) { await response.body?.cancel(); return { outcome: "SENT" }; }
      await response.body?.cancel();
      if (![400, 404, 409, 422].includes(response.status)) return outcomeFor(item.action, response.status);
      let status = await currentStatus(session, orderPath);
      // Not marked ready in Cardápio Web yet: mark it (it is leaving with the courier), then dispatch.
      if (item.action === "DISPATCHED" && status === "confirmed") {
        const prepared = await session.call("POST", `${orderPath}/prepared`);
        await prepared.body?.cancel();
        response = await session.call(request.method, request.path);
        await response.body?.cancel();
        if (response.ok) return { outcome: "SENT" };
        status = await currentStatus(session, orderPath);
      }
      return outcomeFor(item.action, response.status, status);
    } catch (error) {
      if (!(error instanceof CwAuthLost)) throw error;
      await reportAuthLost(deps.service, item.integrationId, deps.today());
      return { outcome: "RETRY", error: "CW_AUTH_LOST" };
    }
  };
}
