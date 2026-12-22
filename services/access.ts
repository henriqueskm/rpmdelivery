import { getSupabase } from "@/lib/supabase/client";
import { findRestaurant, type Restaurant } from "@/services/restaurant";

/** PENDING: waiting for the platform's approval. Only ACTIVE opens the store's panel. */
export type StoreStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REFUSED";
export type StoreAccess = Restaurant & { status: StoreStatus; createdAt: string | null };
export type Access = { admin: boolean; store: StoreAccess | null };

const statuses: StoreStatus[] = ["PENDING", "ACTIVE", "SUSPENDED", "REFUSED"];

function parseAccess(value: unknown): Access | null {
  if (!value || typeof value !== "object") return null;
  const { admin, store } = value as Record<string, unknown>;
  if (store === null) return { admin: admin === true, store: null };
  if (!store || typeof store !== "object") return null;
  const row = store as Record<string, unknown>;
  const status = statuses.find(item => item === row.status);
  if (!status || typeof row.id !== "string" || typeof row.name !== "string" || typeof row.address !== "string") return null;
  return { admin: admin === true, store: { id: row.id, name: row.name, address: row.address, status,
    phone: typeof row.phone === "string" ? row.phone : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : null } };
}

/** What the signed-in user may open. This only chooses the page: the database refuses the rest by itself. */
export async function loadAccess(userId: string): Promise<Access> {
  const { data, error } = await getSupabase().rpc("get_my_access");
  // The site can go live before migration 20261231120000: until then every store is active.
  if (error?.code === "PGRST202") {
    const restaurant = await findRestaurant(userId);
    return { admin: false, store: restaurant && { ...restaurant, status: "ACTIVE", createdAt: null } };
  }
  const access = error ? null : parseAccess(data);
  if (!access) throw new Error("Não foi possível consultar seu restaurante. Tente novamente.");
  return access;
}
