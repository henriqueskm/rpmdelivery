// How far iFood accepted an order's delivery progress, as the panel says it on the order.
// The panel tells iFood, in order: 1 the courier, 2 going to the store, 3 at the store, 4 on the way,
// 5 at the customer's door. A step iFood refused for good stops the later ones.

export type IfoodProgress = {
  /** The last step iFood accepted (0: none yet). */
  sent: number;
  /** The first step iFood refused for good, if any. */
  failedStep: number | null;
  /** A step is still waiting to be sent (or tried again). */
  pending: boolean;
};

export const IFOOD_STEPS = ["", "Motoboy informado", "Indo à loja", "Na loja", "Saiu para entrega", "Chegou no cliente"];
export const IFOOD_LAST_STEP = IFOOD_STEPS.length - 1;

export type IfoodProgressView = { tone: "ok" | "waiting" | "refused"; text: string; title: string };

/** "iFood ✓ Saiu para entrega", "iFood: enviando…" or "iFood recusou …"; null with nothing to say. */
export function ifoodProgressView(progress: IfoodProgress | undefined): IfoodProgressView | null {
  if (!progress) return null;
  const { sent, failedStep, pending } = progress;
  if (failedStep !== null) {
    const step = IFOOD_STEPS[failedStep] ?? "um aviso";
    return {
      tone: "refused",
      text: `iFood recusou "${step}"`,
      title: `O iFood não aceitou o aviso "${step}" deste pedido. Confira o pedido no gestor do iFood.`,
    };
  }
  if (pending) {
    const step = IFOOD_STEPS[Math.min(sent + 1, IFOOD_LAST_STEP)];
    return { tone: "waiting", text: `iFood: enviando "${step}"`, title: "O painel está avisando o iFood do andamento da entrega." };
  }
  if (sent < 1) return null;
  const step = IFOOD_STEPS[Math.min(sent, IFOOD_LAST_STEP)];
  return { tone: "ok", text: `iFood ✓ ${step}`, title: `O iFood aceitou o andamento até "${step}".` };
}
