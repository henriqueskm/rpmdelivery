// The map point of an order's address, found on the server when the system that sent the order did
// not send one (a Cardápio Web order the store typed at its counter comes without it). Mapbox
// Geocoding v6, structured input: street, number, neighborhood, city, state and CEP each in its own
// field, so a house number is never read as part of the street's name.
//
// Conservative on purpose, like the printer's automatic mode (features/operations/live/auto-printed.ts):
// a wrong point sends a courier to the wrong house. A point is kept only when Mapbox found that very
// house number (matched, not estimated between two others), on the same street, in the same city. Anything else leaves the order without a point, and the panel asks the
// store to place it, as before. Never throws: a slow or failing Mapbox only means no point.

export type AddressQuery = {
  street: string;
  /** Only digits ("348"); anything else ("s/n", "348A") is not searched. */
  number: string;
  neighborhood?: string | null;
  city: string;
  /** The state's two letters ("SP"). */
  state?: string | null;
  postalCode?: string | null;
};

export type FoundPoint = { latitude: number; longitude: number; providerId: string };

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const STREET_TYPES = new Set(["rua", "r", "av", "avenida", "al", "alameda", "travessa", "tv", "trav", "estrada", "est",
  "rodovia", "rod", "praca", "pca", "largo", "lgo", "via", "viela", "beco", "servidao"]);
const LINKS = new Set(["da", "das", "de", "do", "dos", "e"]);

const words = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const streetWords = (street: string) => words(street).filter(word => !STREET_TYPES.has(word) && !LINKS.has(word));
const sameWord = (a: string, b: string) => a === b || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));
const sameText = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");

/** Whether two street names are the same street ("R. Rui Barbosa" is "Rua Rui Barbosa"; "Rua das Flores" is not "Rua das Flores Novas"). */
export function sameStreet(a: string, b: string): boolean {
  const left = streetWords(a), right = streetWords(b);
  return left.length > 0 && right.length > 0
    && left.every(word => right.some(other => sameWord(word, other)))
    && right.every(word => left.some(other => sameWord(word, other)));
}

/** The query worth sending, or null when the address cannot point at one house. */
export function searchable(query: AddressQuery): AddressQuery | null {
  const street = query.street.trim(), number = query.number.trim(), city = query.city.trim();
  if (!street || !city || !/^\d{1,6}$/.test(number) || !streetWords(street).length) return null;
  const postalCode = query.postalCode?.replace(/\D/g, "") ?? "";
  const state = query.state?.trim() ?? "";
  return { street, number, city, neighborhood: query.neighborhood?.trim() || null,
    state: /^[A-Za-z]{2}$/.test(state) ? state.toUpperCase() : null, postalCode: postalCode.length === 8 ? postalCode : null };
}

/** The forward geocoding URL: structured input, Brazil only, addresses only, kept (permanent). */
export function searchUrl(query: AddressQuery, token: string): string {
  const params = new URLSearchParams({
    address_number: query.number, street: query.street, place: query.city, country: "br",
    types: "address", autocomplete: "false", permanent: "true", language: "pt", limit: "5", access_token: token,
  });
  if (query.neighborhood) params.set("neighborhood", query.neighborhood);
  if (query.state) params.set("region", query.state);
  if (query.postalCode) params.set("postcode", query.postalCode);
  return `https://api.mapbox.com/search/geocode/v6/forward?${params}`;
}

type Feature = {
  properties?: {
    mapbox_id?: unknown;
    feature_type?: unknown;
    coordinates?: { latitude?: unknown; longitude?: unknown };
    match_code?: { address_number?: unknown; confidence?: unknown };
    context?: {
      address?: { address_number?: unknown; street_name?: unknown };
      place?: { name?: unknown };
      country?: { country_code?: unknown };
    };
  };
};

const text = (value: unknown) => typeof value === "string" ? value : "";
const located = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** The point of the first result that is surely the queried house, or null. */
export function pickPoint(query: AddressQuery, answer: unknown): FoundPoint | null {
  const features = (answer as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return null;
  for (const feature of features as Feature[]) {
    const p = feature?.properties;
    if (!p || p.feature_type !== "address") continue;
    const id = text(p.mapbox_id);
    if (!/^[A-Za-z0-9_-]{1,255}$/.test(id)) continue;
    if (text(p.context?.country?.country_code).toLowerCase() !== "br") continue;
    // "matched": that number exists. "plausible" is a guess between two known numbers: not a house.
    if (p.match_code?.address_number !== "matched") continue;
    // "medium" is one or two other parts corrected (a neighborhood or CEP written differently); the
    // street, number and city are checked here anyway. "low" corrected the number or the state.
    if (!["exact", "high", "medium"].includes(text(p.match_code?.confidence))) continue;
    if (text(p.context?.address?.address_number) !== query.number) continue;
    if (!sameStreet(query.street, text(p.context?.address?.street_name))) continue;
    if (!sameText(query.city, text(p.context?.place?.name))) continue;
    const { latitude, longitude } = p.coordinates ?? {};
    if (typeof latitude !== "number" || typeof longitude !== "number" || !located(latitude, longitude)) continue;
    return { latitude, longitude, providerId: id };
  }
  return null;
}

/** The address's point, or null (not sure, not searchable, Mapbox slow or failing). */
export async function findPoint(query: AddressQuery, options: { token: string; timeoutMs: number; fetcher?: Fetcher }): Promise<FoundPoint | null> {
  const clean = searchable(query);
  if (!clean || !options.token || options.timeoutMs < 200) return null;
  try {
    const response = await (options.fetcher ?? fetch)(searchUrl(clean, options.token), { signal: AbortSignal.timeout(options.timeoutMs) });
    if (!response.ok) { await response.body?.cancel(); return null; }
    return pickPoint(clean, await response.json());
  } catch {
    return null;
  }
}

/**
 * How long the search may take when [elapsedMs] of a webhook's answer time are gone: at most 1.5 s,
 * and never past [budgetMs] (Cardápio Web wants its answer within 5 s; the database call still follows).
 */
export function searchTime(elapsedMs: number, budgetMs = 4000): number {
  return Math.max(0, Math.min(1500, budgetMs - elapsedMs));
}
