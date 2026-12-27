import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoState } from "./model";
import { createAlertSound } from "./alert-sound";
import { pendingIssues } from "./issue-presentation";

// Per computer: only "Silenciar" is remembered, the sound is on for everyone else.
const MUTED_KEY = "rpm:issue-sound-muted";
function readMuted() {
  try { return window.localStorage.getItem(MUTED_KEY) === "yes"; } catch { return false; }
}
function saveMuted(muted: boolean) {
  try {
    if (muted) window.localStorage.setItem(MUTED_KEY, "yes"); else window.localStorage.removeItem(MUTED_KEY);
  } catch { /* private mode: this visit only */ }
}

/** `onByDefault`: the real panel rings without being asked; the demonstration waits for "Ativar som".
 * `otherOpen`: something else the store still has to resolve ("Faltou item"), so the reminder keeps going. */
export function useIssueAlerts(state: DemoState, onViewed: (ids: string[]) => void, { otherOpen = false, onByDefault = false } = {}) {
  const [initialIds] = useState(() => new Set(state.issues.map(i => i.id)));
  const known = useRef(new Set(initialIds));
  const [sound] = useState(createAlertSound);
  const [enabled,setEnabled] = useState(false), [activating,setActivating] = useState(false), [message,setMessage] = useState("");
  useEffect(() => () => sound.dispose(),[sound]);
  useEffect(() => {
    const created = state.issues.filter(i => !known.current.has(i.id));
    for (const issue of created) known.current.add(issue.id);
    const ids = created.filter(i => i.status === "PENDING").map(i => i.id);
    if (!ids.length) return;
    onViewed(ids);
    sound.notify(() => {setEnabled(false);setMessage("Som indisponível neste navegador. Os alertas visuais continuam ativos.");});
  },[state.issues,onViewed,sound]);
  const waiting = otherOpen || state.issues.some(i => i.status === "PENDING");
  useEffect(() => sound.remind(waiting),[waiting,sound]);
  // Browsers only let a page make sound after the first click on it: tries now, then on each click until it works.
  useEffect(() => {
    if (!onByDefault || enabled || readMuted()) return;
    let left = false;
    const start = async () => {
      if (await sound.enable() && !left) {setEnabled(true);setMessage("");}
    };
    const onGesture = (event: Event) => {
      // The sound button answers for itself.
      if (!(event.target instanceof Element && event.target.closest(".ops-alert-sound"))) void start();
    };
    void start();
    window.addEventListener("click",onGesture,true);
    window.addEventListener("keydown",onGesture,true);
    return () => {left = true;window.removeEventListener("click",onGesture,true);window.removeEventListener("keydown",onGesture,true);};
  },[onByDefault,enabled,sound]);
  async function toggleSound() {
    setMessage("");
    if (onByDefault) saveMuted(enabled);
    if (enabled) {sound.disable();setEnabled(false);return;}
    setActivating(true);
    const active = await sound.enable();
    setEnabled(active);setActivating(false);
    if (!active) setMessage("Não foi possível ativar o som. Os alertas visuais continuam ativos.");
  }
  const alerts = pendingIssues(state).filter(i => !initialIds.has(i.id) && state.alertReceipts[i.id]?.dismissedAt === undefined);
  /** The same signal for something else that needs the counter (a courier message). */
  const ping = useCallback(() => sound.notify(() => {setEnabled(false);setMessage("Som indisponível neste navegador. Os alertas visuais continuam ativos.");}),[sound]);
  return {alerts,enabled,activating,message,toggleSound,ping};
}
