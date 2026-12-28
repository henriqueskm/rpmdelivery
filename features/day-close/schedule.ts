// The automatic close, as the panel announces it and Dados da loja shows it. Pure.

/** `dayClose` of the board: the next close, and what holds it once it is due. */
export type DaySchedule = {
  dueAt: string;
  /** Before the store pushed it. */
  plannedAt: string;
  /** Without an answer until then, it closes anyway. */
  limitAt: string;
  /** There is something to close: a day off gets no warning. */
  closes: boolean;
  blockedBy: "ORDERS" | "ROUTES" | null;
};

export const NOTICE_MINUTES = 10;
const MINUTE = 60_000;

export type DayNotice = "soon" | "postponed" | "orders" | "routes";

/** What to say now, or null. [now]: the server's clock. */
export function dayNotice(schedule: DaySchedule | null | undefined, now: number): DayNotice | null {
  if (!schedule?.closes) return null;
  const due = Date.parse(schedule.dueAt), planned = Date.parse(schedule.plannedAt);
  if (now >= due) return schedule.blockedBy === "ORDERS" ? "orders" : schedule.blockedBy === "ROUTES" ? "routes" : null;
  if (due > planned && now < planned) return "postponed";
  return due - now <= NOTICE_MINUTES * MINUTE ? "soon" : null;
}

export const minutesTo = (iso: string, now: number) => Math.max(1, Math.ceil((Date.parse(iso) - now) / MINUTE));

const STORE_ZONE = "America/Sao_Paulo";
const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("pt-BR", { timeZone: STORE_ZONE, ...options });
  return (iso: string | number) => formatter.format(new Date(iso));
};
/** "23:40", "27/12", "domingo", in the store's time zone. */
export const storeTime = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const storeDate = format({ day: "2-digit", month: "2-digit" });
const weekday = format({ weekday: "long" });
export const storeWeekday = (iso: string | number) => weekday(iso).replace("-feira", "");
const storeHour = (iso: string | number) => Number(storeTime(iso).slice(0, 2));

/** The night belongs to the day it began: a close at 00:30 on Monday ends Sunday. */
export const dayOf = (closedAt: string) => Date.parse(closedAt) - 6 * 60 * MINUTE;

/** "hoje, domingo, às 23:40", "na madrugada de segunda, às 00:30", "amanhã, segunda, às 15:00". */
export function nextCloseText(nextAt: string, now: number): string {
  const day = storeWeekday(nextAt), at = `às ${storeTime(nextAt)}`;
  if (storeDate(nextAt) === storeDate(now)) return `hoje, ${day}, ${at}`;
  return storeHour(nextAt) < 6 ? `na madrugada de ${day}, ${at}` : `amanhã, ${day}, ${at}`;
}
