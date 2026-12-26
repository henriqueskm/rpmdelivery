// The store's number, over the network: its state now (kept in the database for the panel) and a route's
// messages leaving from it. Used by whatsapp-connect and dispatch-notifications; the unit tests hand
// their own fetcher.
import type { ServiceCall } from "../integrations/outbox.ts";
import type { ClaimedNotification, SendOutcome } from "../whatsapp.ts";
import { classifySend, findSent, inboxStatus, readFoundMessage, readInboxState, resetInbox, sendText,
  type Inbox, type InboxState, type OrkesioConfig, type OrkesioRequest, type SendResult } from "./orkesio.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export type Answer = { status: number; payload: unknown };

/** One call. Throws when Orkesio did not answer in time. */
export async function callOrkesio(request: OrkesioRequest, fetcher: Fetcher = fetch, timeoutMs = 10_000): Promise<Answer> {
  const response = await fetcher(request.url, { method: request.method, headers: request.headers, body: request.body,
    redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  return { status: response.status, payload: await response.json().catch(() => null) };
}

export async function saveState(service: ServiceCall, restaurantId: string, inboxId: string, state: InboxState) {
  await service("whatsapp_store_status", { p_restaurant_id: restaurantId, p_inbox_id: inboxId, p_status: state.status,
    p_phone: state.phone, p_profile_name: state.profileName, p_reason: state.reason });
}

const off = (reason: string): InboxState =>
  ({ status: "DISCONNECTED", reason, recoverable: false, phone: null, profileName: null, qrCode: null, pairCode: null });

/**
 * The number's state now, kept for the panel. A paired number that only dropped is asked to come back
 * by itself (CONNECTING); still down on the next look, the store is told (DISCONNECTED). Null when
 * Orkesio did not answer: nothing is known, nothing changes.
 */
export async function refreshState(config: OrkesioConfig, service: ServiceCall,
  link: Inbox & { restaurantId: string; status: string }, fetcher: Fetcher = fetch): Promise<InboxState | null> {
  let answer: Answer;
  try { answer = await callOrkesio(inboxStatus(config, link), fetcher); } catch { return null; }
  // The inbox or its token no longer exists there.
  let state = answer.status === 401 || answer.status === 404 ? off("token_expired")
    : answer.status === 200 ? readInboxState(answer.payload) : null;
  if (!state) return null;
  if (state.recoverable) {
    const reset = await callOrkesio(resetInbox(config, link), fetcher).catch(() => null);
    state = reset?.status === 202 && link.status === "CONNECTED"
      ? { ...state, status: "CONNECTING" } : { ...state, reason: "dropped" };
  }
  await saveState(service, link.restaurantId, link.inboxId, state);
  return state;
}

/** One message. An answer that never came is looked up by our own id before trying again. */
export async function sendStoreMessage(config: OrkesioConfig, inbox: Inbox, item: ClaimedNotification,
  fetcher: Fetcher = fetch): Promise<SendResult> {
  let request: OrkesioRequest;
  try { request = sendText(config, inbox, item); }
  catch (error) { return { outcome: "FAILED", error: error instanceof Error ? error.message : "INVALID_MESSAGE" }; }
  let result: SendResult;
  try {
    const answer = await callOrkesio(request, fetcher, 20_000);
    result = classifySend(answer.status, answer.payload);
  } catch { result = { outcome: "RETRY", error: "ORKESIO_UNREACHABLE", unsure: true }; }
  if (!result.unsure) return result;
  const found = await callOrkesio(findSent(config, inbox, item.notificationId), fetcher)
    .then(answer => answer.status === 200 ? readFoundMessage(answer.payload) : null, () => null);
  return found ?? result;
}

export type StoreChannel = Inbox & { restaurantId: string; status: string; paused: boolean; waiting: number };

/** open_route_whatsapp's answer. Null: the store linked no number. */
export function readStoreChannel(payload: unknown): StoreChannel | null {
  const p = payload as Partial<StoreChannel> | null;
  return p && typeof p.restaurantId === "string" && typeof p.inboxId === "string" && typeof p.token === "string"
    ? { restaurantId: p.restaurantId, inboxId: p.inboxId, token: p.token, status: String(p.status ?? ""),
      paused: p.paused === true, waiting: Number(p.waiting) || 0 } : null;
}

/** Sending stops here; what is left goes back to the queue for the courier's next call. */
const BUDGET_MS = 90_000;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * The route's waiting messages, one at a time with a short pause between them, as a person would send.
 * The number is looked at first: while it is off nothing is claimed, so no try is spent and Orkesio
 * never keeps a "saiu" to deliver an hour later. Our own limits (30 and 10 minutes) then drop it.
 */
export async function sendRouteMessages(config: OrkesioConfig, service: ServiceCall, channel: StoreChannel,
  scope: { userId: string; routeId: string }, record: (id: string, result: SendOutcome) => Promise<void>,
  options: { fetcher?: Fetcher; pause?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<void> {
  const { fetcher = fetch, pause = wait, now = Date.now } = options;
  if (channel.paused || !channel.waiting) return;
  const state = await refreshState(config, service, channel, fetcher);
  if (state?.status !== "CONNECTED") return;
  const claim = await service("claim_route_notifications", { p_user_id: scope.userId, p_route_id: scope.routeId });
  const items = claim.ok && Array.isArray(claim.payload) ? claim.payload as ClaimedNotification[] : [];
  const end = now() + BUDGET_MS;
  let stopped = false;
  for (const [index, item] of items.entries()) {
    if (stopped || now() > end) {
      await record(item.notificationId, { outcome: "RETRY", error: stopped ? "ORKESIO_disconnected" : "TIME_BUDGET" });
      continue;
    }
    if (index) await pause(1_000 + Math.floor(Math.random() * 1_500));
    const { outcome, providerMessageId, error, unlinked } = await sendStoreMessage(config, channel, item, fetcher);
    await record(item.notificationId, { outcome, providerMessageId, error });
    if (unlinked) {
      stopped = true;
      await refreshState(config, service, channel, fetcher);
    }
  }
}
