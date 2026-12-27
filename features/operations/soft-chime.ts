// The reminder that an occurrence is still open: two low, round notes that fade out like a small bell.
// Slow attack and no harsh harmonics, so it can repeat through a whole shift without tiring anyone.
export const REMINDER_SECONDS = 20;
export const CHIME_SECONDS = 1.8;

const PEAK = 0.08;
const ATTACK_SECONDS = 0.03;
const DECAY_SECONDS = 0.35;
const NOTES = [{ frequency: 523.25, at: 0 }, { frequency: 659.25, at: 0.28 }];

export function softChime(sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.floor(CHIME_SECONDS * sampleRate));
  for (let index = 0; index < samples.length; index++) {
    const time = index / sampleRate;
    // The last stretch is taken to exact silence: no click at the end.
    const closing = Math.min(1, (CHIME_SECONDS - time) / 0.2);
    for (const { frequency, at } of NOTES) {
      const since = time - at;
      if (since < 0) continue;
      const envelope = Math.min(1, since / ATTACK_SECONDS) * Math.exp(-since / DECAY_SECONDS);
      const wave = Math.sin(2 * Math.PI * frequency * since) + 0.12 * Math.sin(4 * Math.PI * frequency * since);
      samples[index] += PEAK * closing * envelope * wave;
    }
  }
  return samples;
}
