// What the panel does with each answer of the Edge Function ifood-sync (pure: unit-tested).

/** off: the store is not linked to iFood (or iFood is not set up): the panel stops asking. */
export type IfoodStatus = "off" | "waiting" | "connected" | "error";

export type IfoodSyncCounts = {
  polled: boolean;
  imported: number;
  failed: number;
  cancelled: number;
  cancelledOnRoute: number;
  /** Steps of an order's progress iFood refused for good (courier, pickup, on the way, at the door). */
  statusFailed: number;
};

export type IfoodSyncOutcome =
  | { kind: "stop" }
  | { kind: "error"; counts?: IfoodSyncCounts }
  | { kind: "ok"; counts: IfoodSyncCounts };

const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);

function readCounts(b: Record<string, unknown>): IfoodSyncCounts {
  return {
    polled: b.polled === true,
    imported: count(b.imported),
    failed: count(b.failed),
    cancelled: count(b.cancelled),
    cancelledOnRoute: count(b.cancelledOnRoute),
    statusFailed: count(b.statusFailed),
  };
}

/** The function's HTTP status and body → what the panel does next. */
export function readSyncAnswer(status: number, body: unknown): IfoodSyncOutcome {
  const b = (body ?? {}) as Record<string, unknown>;
  // Not linked to iFood, the function not published (404) or not set up, or this user is not in the
  // store: asking again changes nothing.
  if (status === 404 || status === 503 || status === 401) return { kind: "stop" };
  // Reading the events failed, but the read happened: what was done (the progress sent) still counts.
  if (status !== 200) return b.polled === true ? { kind: "error", counts: readCounts(b) } : { kind: "error" };
  if (b.linked === false) return { kind: "stop" };
  return { kind: "ok", counts: readCounts(b) };
}

/** The warnings the store must act on; nothing for a quiet read. */
export function syncAlerts(counts: IfoodSyncCounts): string[] {
  const alerts: string[] = [];
  if (counts.failed > 0) alerts.push(counts.failed === 1
    ? "1 pedido do iFood não entrou no painel. Confira no gestor do iFood e cadastre à mão."
    : `${counts.failed} pedidos do iFood não entraram no painel. Confira no gestor do iFood e cadastre à mão.`);
  if (counts.cancelledOnRoute > 0) alerts.push(counts.cancelledOnRoute === 1
    ? "O iFood cancelou 1 pedido que já está em rota. Avise o motoboy."
    : `O iFood cancelou ${counts.cancelledOnRoute} pedidos que já estão em rota. Avise o motoboy.`);
  if (counts.statusFailed > 0) alerts.push(counts.statusFailed === 1
    ? "O iFood não aceitou um aviso de andamento da entrega. Confira o pedido no gestor do iFood."
    : `O iFood não aceitou ${counts.statusFailed} avisos de andamento da entrega. Confira os pedidos no gestor do iFood.`);
  return alerts;
}

/** The board shows the change right away when an order came in or left. */
export const changedBoard = (counts: IfoodSyncCounts) => counts.imported > 0 || counts.cancelled > 0;
