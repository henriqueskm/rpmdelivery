import type { ReactNode } from "react";
import type { RouteStatus } from "./model";

export function Icon({
  name,
}: {
  name: "orders" | "route" | "courier" | "activity" | "search" | "plus" | "printer" | "chat" | "clock" | "map" | "fit";
}) {
  const paths = {
    orders: (
      <>
        <path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4" />
      </>
    ),
    route: (
      <>
        <circle cx="5" cy="6" r="2" />
        <circle cx="19" cy="18" r="2" />
        <path d="M7 6h8a4 4 0 0 1 0 8H9a4 4 0 0 0 0 4h8" />
      </>
    ),
    courier: (
      <>
        <circle cx="12" cy="7" r="3" />
        <path d="M5 21v-3a7 7 0 0 1 14 0v3M8 21h8" />
      </>
    ),
    activity: (
      <>
        <path d="M3 12h4l3-7 4 14 3-7h4" />
      </>
    ),
    search: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    chat: <path d="M4 5h16v11H9l-5 4z" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l3 2" />
      </>
    ),
    map: <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20" />,
    fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
    printer: (
      <>
        <path d="M7 9V3h10v6" />
        <path d="M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
        <path d="M7 14h10v7H7z" />
      </>
    ),
  };
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`ops-badge ops-badge-${tone}`}>{children}</span>;
}
export const routeLabels: Record<RouteStatus, string> = {
  PREPARING: "Em preparação",
  ON_ROUTE: "Em rota",
  RETURNING: "Retornando",
  COMPLETED: "Concluída",
};
export function RouteBadge({ status }: { status: RouteStatus }) {
  return (
    <Badge
      tone={
        {
          PREPARING: "amber",
          ON_ROUTE: "green",
          RETURNING: "blue",
          COMPLETED: "neutral",
        }[status]
      }
    >
      {routeLabels[status]}
    </Badge>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="ops-empty">
      <Icon name="orders" />
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
