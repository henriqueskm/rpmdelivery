/** get_delivery_report(): what the "Relatórios" page shows, and how its numbers are written. */

export type ReportSummary = {
  delivered: number;
  failed: number;
  avgMinutes: number | null;
  avgStoreMinutes: number | null;
  avgStreetMinutes: number | null;
  late: number;
  avgLateMinutes: number | null;
};
export type CourierRow = { name: string; delivered: number; failed: number; avgMinutes: number | null; avgStreetMinutes: number | null; late: number };
export type NeighborhoodRow = { name: string | null; delivered: number; avgMinutes: number | null; late: number };
export type Spot = { latitude: number; longitude: number; deliveries: number };
export type DeliveryReport = {
  periodStart: string;
  periodEnd: string;
  days: number;
  summary: ReportSummary;
  couriers: CourierRow[];
  neighborhoods: NeighborhoodRow[];
  spots: Spot[];
};

export const PERIODS = [
  { days: 1, label: "Hoje" },
  { days: 7, label: "7 dias" },
  { days: 30, label: "30 dias" },
] as const;

/** Most bairros the server sends: the page says the list stops there. */
export const NEIGHBORHOOD_LIMIT = 40;

type Raw = Record<string, unknown>;
const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const minutes = (v: unknown) => v === null || Number.isInteger(v);
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const list = (v: unknown, ok: (item: Raw) => boolean) =>
  Array.isArray(v) && v.every(item => !!item && typeof item === "object" && ok(item as Raw));

/** Validates the RPC answer; null when anything is off, so the page says it could not load. */
export function parseReport(value: unknown): DeliveryReport | null {
  const v = value as Raw | null;
  if (!v || typeof v !== "object") return null;
  const s = v.summary as Raw | null;
  const valid = typeof v.periodStart === "string" && typeof v.periodEnd === "string" && Number.isInteger(v.days)
    && !!s && count(s.delivered) && count(s.failed) && count(s.late)
    && minutes(s.avgMinutes) && minutes(s.avgStoreMinutes) && minutes(s.avgStreetMinutes) && minutes(s.avgLateMinutes)
    && list(v.couriers, c => typeof c.name === "string" && count(c.delivered) && count(c.failed) && count(c.late)
      && minutes(c.avgMinutes) && minutes(c.avgStreetMinutes))
    && list(v.neighborhoods, n => (n.name === null || typeof n.name === "string") && count(n.delivered) && count(n.late)
      && minutes(n.avgMinutes))
    && list(v.spots, p => finite(p.latitude) && finite(p.longitude) && count(p.deliveries));
  return valid ? value as DeliveryReport : null;
}

/** 31 → "31 min"; 65 → "1 h 05 min"; nothing delivered → "—". */
export function minutesText(value: number | null): string {
  if (value === null) return "—";
  if (value < 60) return `${value} min`;
  const rest = value % 60;
  return rest ? `${Math.floor(value / 60)} h ${String(rest).padStart(2, "0")} min` : `${value / 60} h`;
}

/** Share of late deliveries, rounded: 2 of 4 → "50%"; nothing delivered → "—". */
export function lateShare(late: number, delivered: number): string {
  return delivered ? `${Math.round(late / delivered * 100)}%` : "—";
}

const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });

/** "Hoje, desde a meia-noite" or "De 26/11 até agora". */
export function periodText(report: Pick<DeliveryReport, "days" | "periodStart">): string {
  return report.days === 1 ? "Hoje, desde a meia-noite" : `De ${day.format(new Date(report.periodStart))} até agora`;
}

/** Deliveries with no pin on the map: they count in the numbers but not on the heat map. */
export function withoutPin(report: Pick<DeliveryReport, "summary" | "spots">): number {
  return Math.max(0, report.summary.delivered - report.spots.reduce((sum, spot) => sum + spot.deliveries, 0));
}
