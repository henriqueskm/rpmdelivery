// Sends the queued steps of iFood orders (courier, pickup, on the way, at the door), shared by the
// Edge Functions that may send them: ifood-sync (the panel, every order of the store),
// dispatch-notifications (the courier's app, the orders of its route) and ifood-delivery-code (before
// it tells iFood the courier is at the door). The database hands out each step once, in order.
import { actionRequest, classifyActionResponse, type ActionOutcome, type ClaimedAction, type IfoodConfig } from "./ifood.ts";
import { ifood, ifoodPausedFor } from "./ifood-client.ts";

export type ServiceCall = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; payload: unknown }>;
export type StepCounts = { sent: number; retry: number; failed: number };

/** What iFood said when it refused a call, for the function's log: status and the start of its message. */
export async function refusal(response: Response, hide?: string): Promise<string> {
  const text = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
  return `${response.status} ${hide ? text.split(hide).join("****") : text}`.trim();
}

/**
 * Claims with [claim] (claim_ifood_actions or claim_ifood_route_actions) and sends, in rounds: each
 * round sends the next step of every order. Stops when nothing is due, or after a step iFood asked
 * to try again (it is having trouble). Claims nothing while paused after a 429, so a step's tries are
 * not spent while iFood asked us to wait.
 */
export async function sendIfoodSteps(config: IfoodConfig, service: ServiceCall,
  claim: { name: string; args: Record<string, unknown> }, label: string): Promise<StepCounts> {
  const counts: StepCounts = { sent: 0, retry: 0, failed: 0 };
  for (let round = 0; round < 6; round += 1) {
    if (ifoodPausedFor()) return counts;
    const claimed = await service(claim.name, claim.args);
    const items = claimed.ok && Array.isArray(claimed.payload) ? claimed.payload as ClaimedAction[] : [];
    if (!items.length) return counts;
    for (const item of items) {
      let outcome: ActionOutcome;
      try {
        const request = actionRequest(item);
        const response = await ifood(config, request.url, request.init);
        outcome = classifyActionResponse(response.status);
        if (outcome.outcome === "SENT") await response.body?.cancel();
        else console.warn(`${label}: iFood ${item.action} → ${await refusal(response)}`);
      } catch (error) {
        outcome = error instanceof Error && error.message === "INVALID_ACTION"
          ? { outcome: "FAILED", error: "INVALID_ACTION" } : { outcome: "RETRY", error: "IFOOD_UNREACHABLE" };
        console.warn(`${label}: iFood ${item.action} → ${outcome.error}`);
      }
      await service("complete_ifood_action", { p_action_id: item.actionId, p_outcome: outcome.outcome, p_error: outcome.error ?? null });
      counts[outcome.outcome === "SENT" ? "sent" : outcome.outcome === "RETRY" ? "retry" : "failed"] += 1;
    }
    if (counts.retry) return counts;
  }
  return counts;
}
