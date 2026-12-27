import { useSyncExternalStore } from "react";

/** The width where the open tab becomes a sheet under the map (map-layout.css). */
const QUERY = "(max-width: 760px)";
function subscribe(listener: () => void) {
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
export const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
