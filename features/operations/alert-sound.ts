import { REMINDER_SECONDS, softChime } from "./soft-chime.ts";

// Local two-note signal, and a softer reminder that repeats while something is open.
export function createAlertSound() {
  let context: AudioContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let enabled = false, nextAllowedAt = 0, turns = 0;
  const nodes = new Set<OscillatorNode>();
  let reminding = false, reminder: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  function cancel() {
    clearTimeout(timer); timer = undefined;
    for (const node of nodes) {try {node.stop();} catch {} node.disconnect();}
    nodes.clear();
  }
  /** One chime and its silence, looped by the audio itself: a hidden tab, where timers slow down, keeps the pace. */
  function startReminder(delaySeconds: number) {
    if (!enabled || !reminding || reminder || context?.state !== "running") return;
    const buffer = context.createBuffer(1, REMINDER_SECONDS*context.sampleRate, context.sampleRate);
    buffer.copyToChannel(softChime(context.sampleRate), 0);
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer; source.loop = true;
    source.connect(gain);gain.connect(context.destination);
    source.start(context.currentTime+delaySeconds);
    reminder = {source,gain};
  }
  function stopReminder() {
    if (!reminder || !context) return;
    const {source,gain} = reminder;
    reminder = undefined;
    source.onended = () => {source.disconnect();gain.disconnect();};
    // Fades instead of cutting: a chime interrupted halfway would click.
    gain.gain.setTargetAtTime(0,context.currentTime,0.03);
    source.stop(context.currentTime+0.2);
  }
  /** On while something waits for the store. The new-issue signal comes first; the reminder follows one interval later. */
  function remind(active: boolean) {
    reminding = active;
    if (active) startReminder(REMINDER_SECONDS); else stopReminder();
  }
  /** False while the browser holds the sound back (it waits for the first click on the page) or has none. */
  async function enable() {
    if (typeof AudioContext === "undefined") return false;
    const turn = turns;
    try {
      context ??= new AudioContext();
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([context.resume(), new Promise<never>((_,reject) => {deadline = setTimeout(() => reject(new Error("audio unavailable")), 2500);})]);
      } finally {clearTimeout(deadline);}
    } catch {}
    // Silenced while the browser was still answering: stays silent.
    if (turn !== turns) return enabled;
    // Read from the context, not from this attempt: another one may have worked meanwhile.
    enabled = context?.state === "running";
    // Turned on with something already open: the first chime is heard right away.
    startReminder(0);
    return enabled;
  }
  function disable() {
    enabled = false; turns++; cancel();
    // Disconnected at once: the context is suspended next, and a scheduled fade would be heard on the way back.
    reminder?.gain.disconnect(); stopReminder();
    if (context?.state === "running") void context.suspend().catch(() => {});
  }
  function notify(onUnavailable: () => void) {
    if (!enabled || timer || Date.now() < nextAllowedAt) return;
    // Coalesce a burst into a single signal; consumed occurrence IDs are handled by the UI detector.
    timer = setTimeout(() => {
      timer = undefined;
      if (!enabled) return;
      if (!context || context.state !== "running") {disable();onUnavailable();return;}
      nextAllowedAt = Date.now()+2000;
      try {
        for (const [frequency,offset] of [[660,0],[880,0.16]]) {
          const oscillator = context.createOscillator(), gain = context.createGain(), start = context.currentTime+offset;
          oscillator.type = "sine"; oscillator.frequency.setValueAtTime(frequency,start);
          gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(0.045,start+0.015);gain.gain.linearRampToValueAtTime(0,start+0.12);
          oscillator.connect(gain);gain.connect(context.destination);nodes.add(oscillator);
          oscillator.onended = () => {nodes.delete(oscillator);oscillator.disconnect();gain.disconnect();};
          oscillator.start(start);oscillator.stop(start+0.13);
        }
      } catch {disable();onUnavailable();}
    },150);
  }
  function dispose() {disable();if (context && context.state !== "closed") void context.close().catch(() => {});context = undefined;}
  return {enable,disable,notify,remind,dispose};
}
