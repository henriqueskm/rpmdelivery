import { test } from "node:test";
import assert from "node:assert/strict";
import { CHIME_SECONDS, REMINDER_SECONDS, softChime } from "../../features/operations/soft-chime.ts";

test("lembrete suave: baixo, sem estalo no começo nem no fim, e a maior parte do intervalo em silêncio", () => {
  const samples = softChime(48_000);
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  assert.ok(peak > 0.04 && peak < 0.15, `pico ${peak}`);
  assert.equal(samples[0], 0);
  assert.ok(Math.abs(samples[samples.length - 1]) < 0.0001);
  assert.ok(CHIME_SECONDS < REMINDER_SECONDS / 4);
});
