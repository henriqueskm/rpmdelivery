"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadOverview } from "@/services/admin";
import type { Overview } from "./stores";

const REFRESH_MS = 60_000;

/** The platform's panel, read again every minute while on screen and right after each command. */
export function useOverview(enabled: boolean) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  // An older read that arrives late never covers a newer one.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await loadOverview();
      if (turn === latest.current) { setOverview(next); setError(""); }
    } catch (cause) {
      if (turn === latest.current) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as lojas.");
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const first = setTimeout(() => void refresh(), 0);
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = setInterval(visible, REFRESH_MS);
    document.addEventListener("visibilitychange", visible);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [enabled, refresh]);

  return { overview, error, refresh };
}
