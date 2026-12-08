// Cardápio Web on the Integrações page: what the callback's return says, and the couriers ↔ drivers
// answers. Pure, so the unit tests import it.

export type ReturnNotice = { tone: "ok" | "error"; text: string };

const REASONS: Record<string, string> = {
  EXPIRADO: "A conexão passou de 10 minutos ou já tinha sido usada. Clique em Conectar de novo.",
  SO_PROPRIETARIO: "Só o proprietário da loja no Cardápio Web pode autorizar. Entre com a conta do proprietário e tente de novo.",
  AUTORIZACAO: "O Cardápio Web não autorizou a conexão. Tente de novo.",
  LOJA: "Não conseguimos ler qual loja do Cardápio Web autorizou. Tente de novo.",
  OUTRA_LOJA: "Essa loja do Cardápio Web já está ligada a outra loja do RpmDelivery. Desligue lá primeiro.",
  SEM_PERMISSAO: "Somente o dono ou um gerente da loja liga integrações.",
};

/** The one-time token of ?cardapio-web=confirmar&conexao=… (the panel then links the store). */
export function confirmationIn(search: string): string | null {
  const query = new URLSearchParams(search);
  const token = query.get("conexao");
  return query.get("cardapio-web") === "confirmar" && token && /^[A-Za-z0-9_-]{32,128}$/.test(token) ? token : null;
}

/**
 * The page's address after Cardápio Web: ?cardapio-web=ligado (confirmed), =erro&motivo=…, or
 * =instalar (the store clicked Instalar in the CW App Store and still has to connect here). Null:
 * nothing to say.
 */
export function returnNotice(search: string): ReturnNotice | null {
  const query = new URLSearchParams(search);
  const outcome = query.get("cardapio-web");
  if (outcome === "ligado") return { tone: "ok", text: "Cardápio Web conectado. Os próximos pedidos de entrega aceitos lá entram sozinhos." };
  if (outcome === "erro") return { tone: "error",
    text: REASONS[query.get("motivo") ?? ""] ?? "Não foi possível terminar a conexão agora. Tente de novo em alguns minutos." };
  if (outcome === "instalar") return { tone: "ok", text: "Para terminar a instalação, clique em Conectar ao Cardápio Web e autorize com a conta do proprietário." };
  return null;
}

export type CourierDriver = { courierId: string; name: string; driverId: number | null; driverName: string | null; matched: "MANUAL" | "NAME" | null };
export type CwDriverOption = { id: number; name: string };

/** get_cardapio_web_couriers → the store's active couriers and their driver; null when unreadable. */
export function parseCourierDrivers(value: unknown): CourierDriver[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap(raw => {
    const row = raw as Partial<Record<keyof CourierDriver, unknown>> | null;
    if (typeof row?.courierId !== "string" || typeof row.name !== "string") return [];
    return [{
      courierId: row.courierId,
      name: row.name,
      driverId: typeof row.driverId === "number" ? row.driverId : null,
      driverName: typeof row.driverName === "string" ? row.driverName : null,
      matched: row.matched === "MANUAL" || row.matched === "NAME" ? row.matched : null,
    }];
  });
}

/** cardapio-web-drivers → { drivers: [{ id, name }] }. */
export function parseDriverOptions(value: unknown): CwDriverOption[] | null {
  const list = (value as { drivers?: unknown } | null)?.drivers;
  if (!Array.isArray(list)) return null;
  return list.flatMap(raw => {
    const d = raw as { id?: unknown; name?: unknown } | null;
    return typeof d?.id === "number" && typeof d.name === "string" ? [{ id: d.id, name: d.name }] : [];
  });
}

/**
 * The select's options for one courier: the store's drivers, plus the one already picked when it is
 * no longer in the list (inactive in Cardápio Web), so the pick shows instead of vanishing.
 */
export function optionsFor(row: CourierDriver, drivers: CwDriverOption[]): CwDriverOption[] {
  if (row.driverId === null || drivers.some(d => d.id === row.driverId)) return drivers;
  return [...drivers, { id: row.driverId, name: `${row.driverName ?? `Entregador ${row.driverId}`} (inativo)` }];
}
