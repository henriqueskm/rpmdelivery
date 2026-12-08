// Open Delivery Logístico: the store's system (Saipos, Suitable) calls the RpmDelivery as its delivery
// company. Each system has its own base, {project}/functions/v1/open-delivery/saipos (or /suitable),
// with the spec's routes under it (_shared/open-delivery.ts, routeFor). Deployed WITHOUT the Supabase
// JWT check: the other side has no Supabase user; our own token (POST /oauth/token, with the client id
// and secret the store generated on the Integrações page) is the check, and it says which store calls.
//
// POST /v1/logistics/delivery brings the order in (integration_import_order, as the store's owner) and
// answers 202 PENDING with our delivery id within Saipos' 10 s. The progress goes back later, through
// the common outbox (open-delivery-outbox). Nothing personal is logged or answered: only ids and codes.
import {
  detailsAnswer,
  issueToken,
  newDeliveryAnswer,
  parseCancel,
  parseNewDelivery,
  parseOrderInfo,
  problem,
  routeFor,
  sameText,
  tokenClient,
  tokenCredentials,
  type DeliveryProblem,
  type OdRoute,
} from "../_shared/open-delivery.ts";
import { cancelOrder, findLink, importOrder, logEvent, type IntegrationLink } from "../_shared/integrations/link.ts";
import type { ServiceCall } from "../_shared/integrations/outbox.ts";

type DenoRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};
const runtime = (globalThis as unknown as { Deno: DenoRuntime }).Deno;

const MAX_BODY = 256 * 1024;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const DELIVERY_PROBLEMS: Record<DeliveryProblem, string> = {
  ORDER_ID: "orderId ausente ou inválido.",
  MERCHANT: "merchant.id ausente.",
  ADDRESS: "Endereço de entrega sem rua.",
};

function serviceCall(baseUrl: string, serviceKey: string): ServiceCall {
  return async (name, args) => {
    const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return { ok: response.ok, payload: await response.json().catch(() => null) };
  };
}

async function readJson(request: Request): Promise<{ text: string; value: unknown } | null> {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try { return { text, value: text ? JSON.parse(text) : null }; } catch { return null; }
}

runtime.serve(async (request) => {
  const route = routeFor(request.method, new URL(request.url).pathname);
  if (!route) return problem(404, "Rota não encontrada.");
  const baseUrl = runtime.env.get("SUPABASE_URL");
  const serviceKey = runtime.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const tokenKey = runtime.env.get("OPEN_DELIVERY_TOKEN_KEY") ?? "";
  if (!baseUrl || !serviceKey || tokenKey.length < 32) return problem(503, "Integração não configurada.");
  const service = serviceCall(baseUrl, serviceKey);

  try {
    if (route.kind === "token") return await token(request, route, service, tokenKey);
    const clientId = await tokenClient(tokenKey, request.headers.get("authorization"), Date.now());
    const link = clientId ? await findLink(service, route.provider, { clientId }) : null;
    if (!link) return problem(401, "Token inválido ou vencido.");
    switch (route.kind) {
      case "newDelivery": return await newDelivery(request, route, link, service);
      case "cancel": return await cancel(request, route, link, service);
      case "details": return await details(route.orderId, link, service);
      case "availability": return problem(404, "Cotação não disponível: a taxa de entrega é a da loja.");
      default:
        // readyForPickup, orderPicked, finishDelivery, handleProblem: the store's own courier is on it.
        await logEvent(service, { provider: route.provider, direction: "IN", eventType: route.kind, status: "IGNORED",
          integrationId: link.integrationId, externalOrderId: route.orderId });
        return new Response(null, { status: 200 });
    }
  } catch (error) {
    console.error("open-delivery", route.kind, error instanceof Error ? error.message : "UNKNOWN");
    return problem(503, "Tente de novo em instantes.");
  }
});

async function token(request: Request, route: OdRoute, service: ServiceCall, tokenKey: string) {
  const body = await request.text();
  if (body.length > 4096) return problem(400, "Pedido de token inválido.");
  const credentials = tokenCredentials(request.headers.get("content-type"), body, request.headers.get("authorization"));
  if (!credentials) return problem(400, "Use grant_type=client_credentials com client_id e client_secret.");
  const link = await findLink(service, route.provider, { clientId: credentials.clientId });
  const secret = link ? await service("integration_get_secret", { p_integration_id: link.integrationId }) : null;
  const stored = (secret?.payload as { clientSecret?: unknown } | null)?.clientSecret;
  if (!link || typeof stored !== "string" || !sameText(stored, credentials.clientSecret)) {
    return problem(401, "Client ID ou Client Secret inválido.");
  }
  return json(200, await issueToken(tokenKey, credentials.clientId, Date.now()));
}

async function newDelivery(request: Request, route: OdRoute, link: IntegrationLink, service: ServiceCall) {
  const now = Date.now();
  const body = await readJson(request);
  if (!body) return problem(400, "Corpo JSON inválido.");
  const parsed = parseNewDelivery(body.value, route.provider, now);
  if ("problem" in parsed) {
    await logEvent(service, { provider: route.provider, direction: "IN", eventType: "logisticsNewDelivery",
      status: "FAILED", integrationId: link.integrationId, httpStatus: 400, error: parsed.problem });
    return problem(400, DELIVERY_PROBLEMS[parsed.problem]);
  }
  const { delivery } = parsed;
  if (!link.externalAccountId || delivery.merchant.id.toLowerCase() !== link.externalAccountId.toLowerCase()) {
    return problem(403, "merchant.id diferente do cadastrado nesta loja do RpmDelivery.");
  }
  const log = (status: "PROCESSED" | "FAILED", httpStatus: number, extra: { orderId?: string; error?: string } = {}) =>
    logEvent(service, { provider: route.provider, direction: "IN", eventType: "logisticsNewDelivery", status,
      integrationId: link.integrationId, externalOrderId: delivery.orderId, httpStatus, ...extra });

  const imported = await importOrder(service, link.integrationId, delivery.import);
  if (!imported.ok) {
    const off = imported.error === "RPM_INTEGRATION_OFF";
    const invalid = imported.error.startsWith("RPM_ORDER") || imported.error.startsWith("RPM_ADDRESS");
    const status = off ? 403 : invalid ? 400 : 503;
    await log("FAILED", status, { error: imported.error });
    return problem(status, off ? "Integração pausada no RpmDelivery."
      : invalid ? "O RpmDelivery não aceitou os dados do pedido." : "Tente de novo em instantes.");
  }
  if (!imported.created) {
    // The same request again (the first answer was lost): the same delivery, unless it ended here.
    const info = parseOrderInfo((await service("open_delivery_order",
      { p_integration_id: link.integrationId, p_delivery_id: imported.deliveryId })).payload);
    if (info?.status === "CANCELLED" || info?.status === "DELIVERED") {
      await log("FAILED", 422, { orderId: imported.orderId, error: "DUPLICATE_ORDER" });
      return problem(422, "Este pedido já foi encerrado no RpmDelivery.");
    }
  }
  await log("PROCESSED", 202, { orderId: imported.orderId });
  return json(202, newDeliveryAnswer(imported.deliveryId, now, delivery.import.p_promised_minutes));
}

async function cancel(request: Request, route: Extract<OdRoute, { kind: "cancel" }>, link: IntegrationLink, service: ServiceCall) {
  const orderId = route.orderId;
  const body = await readJson(request);
  const parsed = body ? parseCancel(body.value) : null;
  if (!parsed) return problem(400, "Informe reason com um dos motivos do Open Delivery.");
  const result = await cancelOrder(service, link.integrationId, orderId);
  const httpStatus = result === "CANCELLED" ? 202 : result === "ON_ROUTE" ? 422 : result === "NOT_FOUND" ? 404 : 503;
  await logEvent(service, { provider: route.provider, direction: "IN", eventType: "logisticsCancel",
    status: result === "CANCELLED" ? "PROCESSED" : result === "ON_ROUTE" ? "ATTENTION" : "FAILED",
    integrationId: link.integrationId, externalOrderId: orderId, httpStatus, error: result === "CANCELLED" ? null : parsed.reason });
  if (result === "CANCELLED") return json(202, { additionalCharges: false });
  if (result === "ON_ROUTE") return problem(422, "O pedido já saiu com o entregador. A loja foi avisada no RpmDelivery.");
  if (result === "NOT_FOUND") return problem(404, "Pedido não encontrado nesta loja do RpmDelivery.");
  return problem(503, "Tente de novo em instantes.");
}

async function details(orderId: string, link: IntegrationLink, service: ServiceCall) {
  const answer = await service("open_delivery_order", { p_integration_id: link.integrationId, p_external_id: orderId });
  const info = answer.ok ? parseOrderInfo(answer.payload) : null;
  if (!answer.ok) return problem(503, "Tente de novo em instantes.");
  if (!info) return problem(404, "Pedido não encontrado nesta loja do RpmDelivery.");
  return json(200, detailsAnswer(info, Date.now()));
}
