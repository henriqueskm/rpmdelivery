import { useCallback, useEffect, useRef, useState } from "react";

/** Resting on a pin this long opens its order: crossing the map with the mouse opens nothing. */
const OPEN_MS = 180;

/** The order under the mouse on a map, for its card beside the pin. */
export function useMapHover() {
  const [hover, setHover] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const onHover = useCallback((id: string | null, anchor?: DOMRect) => {
    window.clearTimeout(timer.current);
    if (id && anchor) timer.current = window.setTimeout(() => setHover({ id, anchor }), OPEN_MS);
    else setHover(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [hover, onHover] as const;
}
