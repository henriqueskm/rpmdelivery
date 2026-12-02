import { test } from "node:test";
import assert from "node:assert/strict";
import { lateShare, minutesText, parseReport, periodText, withoutPin } from "../../features/reports/report.ts";

const report = () => ({
  periodStart: "2026-11-26T03:00:00Z", periodEnd: "2026-12-02T20:00:00Z", days: 7,
  summary: { delivered: 4, failed: 1, avgMinutes: 31, avgStoreMinutes: 21, avgStreetMinutes: 10, late: 2, avgLateMinutes: 8 },
  couriers: [{ name: "Bruno Alves", delivered: 4, failed: 1, avgMinutes: 31, avgStreetMinutes: 10, late: 2 }],
  neighborhoods: [{ name: "Centro", delivered: 3, avgMinutes: 40, late: 1 }, { name: null, delivered: 1, avgMinutes: 25, late: 0 }],
  spots: [{ latitude: -23.012, longitude: -46.839, deliveries: 2 }, { latitude: -23.03, longitude: -46.85, deliveries: 1 }],
});

test("the report is read as sent, bairro without a name included", () => {
  const parsed = parseReport(report());
  assert.equal(parsed?.summary.delivered, 4);
  assert.equal(parsed?.neighborhoods[1].name, null);
});

test("an empty period has no averages (null), and is still a report", () => {
  const empty = { ...report(), couriers: [], neighborhoods: [], spots: [],
    summary: { delivered: 0, failed: 0, avgMinutes: null, avgStoreMinutes: null, avgStreetMinutes: null, late: 0, avgLateMinutes: null } };
  assert.deepEqual(parseReport(empty)?.summary.avgMinutes, null);
});

test("anything off makes the page say it could not load", () => {
  assert.equal(parseReport(null), null);
  assert.equal(parseReport({ ...report(), summary: { ...report().summary, delivered: "4" } }), null);
  assert.equal(parseReport({ ...report(), couriers: [{ name: null, delivered: 1, failed: 0, avgMinutes: 3, avgStreetMinutes: 1, late: 0 }] }), null);
  assert.equal(parseReport({ ...report(), spots: [{ latitude: "x", longitude: 1, deliveries: 1 }] }), null);
  assert.equal(parseReport({ ...report(), neighborhoods: "Centro" }), null);
});

test("minutes read as people say them", () => {
  assert.equal(minutesText(null), "—");
  assert.equal(minutesText(0), "0 min");
  assert.equal(minutesText(31), "31 min");
  assert.equal(minutesText(60), "1 h");
  assert.equal(minutesText(65), "1 h 05 min");
  assert.equal(minutesText(130), "2 h 10 min");
});

test("late share rounds, and nothing delivered has none", () => {
  assert.equal(lateShare(2, 4), "50%");
  assert.equal(lateShare(1, 3), "33%");
  assert.equal(lateShare(0, 5), "0%");
  assert.equal(lateShare(0, 0), "—");
});

test("the period says where it starts, in São Paulo time", () => {
  assert.equal(periodText({ days: 1, periodStart: "2026-12-02T03:00:00Z" }), "Hoje, desde a meia-noite");
  assert.equal(periodText({ days: 7, periodStart: "2026-11-26T03:00:00Z" }), "De 26/11 até agora");
});

test("deliveries with no pin are counted apart from the map", () => {
  assert.equal(withoutPin(report()), 1);
  assert.equal(withoutPin({ summary: { ...report().summary, delivered: 3 }, spots: report().spots }), 0);
});
