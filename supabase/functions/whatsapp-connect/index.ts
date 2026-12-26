// The store's own WhatsApp, from the Integrações page and the panel. POST { restaurantId, action, phone? }
// with the user's JWT (deployed WITH the Supabase JWT check):
//   connect     owner or manager: creates the store's inbox at Orkesio (once) and asks for a QR code or,
//               with phone, for a code to type on the phone;
//   status      any member: how the number is now. The codes go only to an owner or manager;
//   disconnect  owner or manager: unlinks the phone, forgets the inbox there and here.
// Answers { status, reason, phone, profileName, qrCode, pairCode }. The inbox's token never leaves here
// and nothing is logged but the outcome.
import { CORS, env, reply, runtime, serviceCall, signedInUser } from "../_shared/anota-ai/runtime.ts";
import type { ServiceCall } from "../_shared/integrations/outbox.ts";
import { callOrkesio, refreshState, saveState, type Answer } from "../_shared/store-whatsapp/inbox.ts";
import { connectInbox, createInbox, deleteInbox, readCreatedInbox, readInboxState, readOrkesioConfig,
  type Inbox, type InboxState, type OrkesioConfig } from "../_shared/store-whatsapp/orkesio.ts";
import { readConnectBody } from "../_shared/store-whatsapp/request.ts";

type Link = Inbox & { status: string; connectedAt: string | null };
type Access = { canManage: boolean; restaurantName: string; link: Link | null };

const RPC_ERRORS: Record<string, number> = { RPM_MANAGER_REQUIRED: 403, RPM_STORE_NOT_FOUND: 404 };
const rpcFailure = (payload: unknown) => {
  const message = (payload as { message?: unknown } | null)?.message;
  return typeof message === "string" && RPC_ERRORS[message]
    ? reply(RPC_ERRORS[message], { error: message }) : reply(503, { error: "WHATSAPP_FAILED" });
};
const outcome = (action: string, result: string, status?: number) => console.log("whatsapp-connect", action, result, status ?? "");

const shown = (state: InboxState, canManage: boolean) => reply(200, {
  status: state.status, reason: state.reason, phone: state.phone, profileName: state.profileName,
  qrCode: canManage ? state.qrCode : null, pairCode: canManage ? state.pairCode : null,
});

/** What Orkesio refused, as the page explains it. */
function refused(action: string, answer: Answer) {
  outcome(action, "REFUSED", answer.status);
  if (answer.status === 429) {
    const code = (answer.payload as { error?: unknown } | null)?.error;
    return reply(503, { error: code === "inbox_limit_reached" ? "WHATSAPP_PLAN_FULL" : "WHATSAPP_BUSY" });
  }
  return reply(502, { error: answer.status === 400 ? "WHATSAPP_PHONE_REFUSED" : "WHATSAPP_REFUSED" });
}

async function newInbox(config: OrkesioConfig, adminToken: string, service: ServiceCall, userId: string,
  restaurantId: string, restaurantName: string): Promise<Inbox | Response> {
  const created = await callOrkesio(createInbox(config, adminToken, restaurantId, restaurantName));
  const inbox = readCreatedInbox(created.payload);
  if (created.status !== 201 && created.status !== 200 || !inbox) return refused("create", created);
  const saved = await service("whatsapp_store_save",
    { p_user_id: userId, p_restaurant_id: restaurantId, p_inbox_id: inbox.inboxId, p_token: inbox.token });
  const kept = saved.ok ? saved.payload as Inbox | null : null;
  // Not kept, or another click got there first: this one must not stay behind, taking a place in the plan.
  if (kept?.inboxId !== inbox.inboxId) await callOrkesio(deleteInbox(config, inbox)).catch(() => null);
  return kept ?? rpcFailure(saved.payload);
}

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const adminToken = env("ORKESIO_ADMIN_TOKEN")?.trim();
  const config = readOrkesioConfig(env);
  if (!baseUrl || !serviceKey || !config || !adminToken) return reply(503, { error: "WHATSAPP_NOT_CONFIGURED" });
  const userId = await signedInUser(request, baseUrl, serviceKey);
  if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
  const input = readConnectBody(await request.json().catch(() => null));
  if (!input) return reply(400, { error: "WHATSAPP_FIELDS" });
  const { restaurantId, action, phone } = input;

  const service = serviceCall(baseUrl, serviceKey);
  const found = await service("whatsapp_store_access", { p_user_id: userId, p_restaurant_id: restaurantId });
  if (!found.ok) return rpcFailure(found.payload);
  const { canManage, restaurantName, link } = found.payload as Access;
  if (action !== "status" && !canManage) return reply(403, { error: "RPM_MANAGER_REQUIRED" });

  try {
    if (action === "status") {
      if (!link) return reply(404, { error: "RPM_WHATSAPP_NOT_FOUND" });
      const state = await refreshState(config, service, { ...link, restaurantId });
      return state ? shown(state, canManage) : reply(502, { error: "WHATSAPP_UNREACHABLE" });
    }

    if (action === "disconnect") {
      if (link) {
        const removed = await callOrkesio(deleteInbox(config, link));
        // 401 and 404: it is already gone there.
        if (![200, 202, 204, 401, 404].includes(removed.status)) return refused("disconnect", removed);
        const forgotten = await service("whatsapp_store_remove", { p_user_id: userId, p_restaurant_id: restaurantId });
        if (!forgotten.ok) return rpcFailure(forgotten.payload);
      }
      outcome("disconnect", "OK");
      return reply(200, { status: "REMOVED" });
    }

    let inbox: Inbox | null = link;
    let answer = inbox ? await callOrkesio(connectInbox(config, inbox, phone)) : null;
    // The inbox kept here no longer exists there (deleted in Orkesio's own panel): start again.
    if (answer && (answer.status === 401 || answer.status === 404)) {
      await service("whatsapp_store_remove", { p_user_id: userId, p_restaurant_id: restaurantId });
      inbox = null;
    }
    if (!inbox) {
      const created = await newInbox(config, adminToken, service, userId, restaurantId, restaurantName);
      if (created instanceof Response) return created;
      inbox = created;
      answer = await callOrkesio(connectInbox(config, inbox, phone));
    }
    const state = answer?.status === 200 ? readInboxState(answer.payload) : null;
    if (!answer || !state) return refused("connect", answer ?? { status: 502, payload: null });
    await saveState(service, restaurantId, inbox.inboxId, state);
    outcome("connect", state.status);
    return shown(state, true);
  } catch {
    outcome(action, "UNREACHABLE");
    return reply(502, { error: "WHATSAPP_UNREACHABLE" });
  }
});
