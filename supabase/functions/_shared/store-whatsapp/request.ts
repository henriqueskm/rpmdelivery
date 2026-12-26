// What whatsapp-connect accepts. Pure: unit-tested.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ["connect", "status", "disconnect"] as const;
export type ConnectAction = (typeof ACTIONS)[number];

/** phone: the store's number as typed, only to ask for a code instead of the QR. Null: not acceptable. */
export function readConnectBody(body: unknown): { restaurantId: string; action: ConnectAction; phone?: string } | null {
  const b = body as { restaurantId?: unknown; action?: unknown; phone?: unknown } | null;
  if (typeof b?.restaurantId !== "string" || !UUID.test(b.restaurantId)) return null;
  const action = ACTIONS.find(name => name === b.action);
  if (!action) return null;
  if (b.phone === undefined || b.phone === null) return { restaurantId: b.restaurantId, action };
  if (action !== "connect" || typeof b.phone !== "string") return null;
  const digits = b.phone.replace(/\D/g, "");
  const national = digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
  return /^[1-9]{2}\d{8,9}$/.test(national) ? { restaurantId: b.restaurantId, action, phone: `55${national}` } : null;
}
