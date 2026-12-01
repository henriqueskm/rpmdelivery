"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

/** Resting on a row this long opens its card: a pass across the list opens nothing. */
export const HOVER_OPEN_MS = 500;
/** Leaving the row closes it after this, so the pointer can cross the gap into the card. */
export const HOVER_CLOSE_MS = 120;

export type HoverPreview = { id: string; anchor: DOMRect; instant: boolean };

/**
 * The order card of the row under the mouse (desktop). Only a real mouse on a device that hovers:
 * a tap on a phone never opens it. Once one card is open, the next row's opens at once, without
 * animation. Escape, a scroll or leaving both row and card close it.
 */
export function useOrderHover() {
  const [preview, setPreview] = useState<HoverPreview | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const isOpen = useRef(false);
  useEffect(() => { isOpen.current = !!preview; }, [preview]);

  const close = useCallback(() => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    setPreview(null);
  }, []);

  const enter = useCallback((id: string, event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const row = event.currentTarget;
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    if (isOpen.current) { setPreview({ id, anchor: row.getBoundingClientRect(), instant: true }); return; }
    openTimer.current = window.setTimeout(() => setPreview({ id, anchor: row.getBoundingClientRect(), instant: false }), HOVER_OPEN_MS);
  }, []);

  const leave = useCallback(() => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setPreview(null), HOVER_CLOSE_MS);
  }, []);

  const keep = useCallback(() => window.clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (!preview) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("keydown", escape); window.removeEventListener("scroll", close, true); };
  }, [preview, close]);

  useEffect(() => () => { window.clearTimeout(openTimer.current); window.clearTimeout(closeTimer.current); }, []);

  return { preview, enter, leave, keep, close };
}
