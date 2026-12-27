import type { ReactNode } from "react";

export type MenuIconName = "dispatch" | "couriers" | "pay" | "dayClose" | "reports" | "integrations" | "store" | "feedback"
  | "admin" | "exit" | "columns" | "map" | "printer" | "ifood";

const paths: Record<MenuIconName, ReactNode> = {
  dispatch: <><circle cx="5" cy="6" r="2" /><circle cx="19" cy="18" r="2" /><path d="M7 6h8a4 4 0 0 1 0 8H9a4 4 0 0 0 0 4h8" /></>,
  couriers: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-1a6 6 0 0 1 12 0v1M15.5 5.2a3 3 0 0 1 0 5.6M18 14.2a6 6 0 0 1 3 4.8v1" /></>,
  pay: <><path d="M3 7h18v11H3z" /><circle cx="12" cy="12.5" r="2.5" /><path d="M6.5 12.5h.01M17.5 12.5h.01" /></>,
  dayClose: <><path d="M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7" /><path d="m9 15 2 2 4-4" /></>,
  reports: <path d="M4 4v16h16M8.5 16v-4M13 16V8M17.5 16v-6" />,
  integrations: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />,
  store: <path d="M4 10v10h16V10M3 10l2-6h14l2 6zM9.5 20v-5.5h5V20" />,
  feedback: <path d="M4 5h16v11H9l-5 4zM12 8v3M12 13.4h.01" />,
  admin: <><path d="M12 3 5 6v5c0 4.6 2.9 8.3 7 10 4.1-1.7 7-5.4 7-10V6z" /><path d="m9 11.8 2.2 2.2L15 10" /></>,
  exit: <path d="M14 4H5v16h9M10 12h10M16.5 8l4 4-4 4" />,
  columns: <path d="M4 5h16v14H4zM9.3 5v14M14.7 5v14" />,
  map: <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20" />,
  printer: <path d="M7 9V3h10v6M7 17H3V9h18v8h-4M7 14h10v7H7z" />,
  ifood: <path d="M5 8h14l-1 12H6zM8.5 8V7a3.5 3.5 0 0 1 7 0v1" />,
};

/** The line icons of the store's side menu, one per item. */
export function MenuIcon({ name }: { name: MenuIconName }) {
  return <svg className="shell-menu-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
