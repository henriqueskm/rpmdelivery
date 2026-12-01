// Generates the RpmDelivery courier app's alert sound: android/courier/app/src/main/res/raw/rpm_aviso.wav.
// An original sound made here, not taken from anywhere: three short rising notes (C6, E6, G6) with a soft
// bell-like decay, the last one held a little longer. About 0.9 s, mono, 22 050 Hz, 16-bit PCM WAV,
// which every Android version plays as a notification sound.
//
//   node scripts/generate-notification-sound.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const OUT = "android/courier/app/src/main/res/raw/rpm_aviso.wav";
const RATE = 22_050;
const LENGTH = 0.95;

// [start (s), frequency (Hz), length (s), loudness]
const NOTES = [
  [0.00, 1046.50, 0.30, 0.55],
  [0.13, 1318.51, 0.30, 0.55],
  [0.26, 1567.98, 0.66, 0.65],
];

const samples = new Float64Array(Math.round(RATE * LENGTH));
for (const [start, frequency, length, loudness] of NOTES) {
  const from = Math.round(start * RATE);
  const count = Math.round(length * RATE);
  for (let i = 0; i < count && from + i < samples.length; i += 1) {
    const t = i / RATE;
    // 4 ms attack (no click), then an exponential decay like a small bell.
    const envelope = Math.min(1, t / 0.004) * Math.exp(-t * 6.5);
    // The note plus two quiet overtones give it a "ding" instead of a pure beep.
    const wave = Math.sin(2 * Math.PI * frequency * t)
      + 0.30 * Math.sin(2 * Math.PI * frequency * 2 * t)
      + 0.12 * Math.sin(2 * Math.PI * frequency * 3.01 * t);
    samples[from + i] += loudness * envelope * wave / 1.42;
  }
}
// A 20 ms fade at the very end, and never past full scale.
const fade = Math.round(0.02 * RATE);
for (let i = 0; i < fade; i += 1) samples[samples.length - 1 - i] *= i / fade;
const peak = Math.max(...samples.map(Math.abs));
const gain = peak > 0.95 ? 0.95 / peak : 1;

const data = Buffer.alloc(samples.length * 2);
samples.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value * gain)) * 32767), i * 2));
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write("data", 36); header.writeUInt32LE(data.length, 40);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.concat([header, data]));
console.log(`${OUT}: ${(header.length + data.length) / 1000} kB, ${LENGTH} s`);
