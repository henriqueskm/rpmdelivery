/** Deliveries per day, today on the right. Decorative: the number is always written beside it. */
export function DayBars({ days, low = false }: { days: number[]; low?: boolean }) {
  const top = Math.max(...days, 1);
  return <span className={low ? "adm-bars low" : "adm-bars"} aria-hidden="true">
    {days.map((count, index) => <i key={index} style={{ height: `${(count / top) * 100}%` }} />)}
  </span>;
}
