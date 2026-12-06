import { describe, expect, test } from "bun:test";
import {
  aggregateEventImpacts,
  closeAtOrBefore,
  closeNear,
  computeEventImpact,
  dateKeyDiffDays,
  IMPACT_HORIZON_DAYS,
  istDateKeyOf,
  type EventForImpact,
  type PricePointLite,
} from "../../src/lib/engine/event-price-impact";

const DAY = 86_400_000;

function series(baseMs: number, points: Array<[number, number]>): PricePointLite[] {
  return points
    .map(([d, close]) => ({ dateKey: istDateKeyOf(baseMs + d * DAY), close }))
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
}

const ev = (kind: EventForImpact["kind"], eventMs: number, id = "e1"): EventForImpact => ({
  kind,
  ticker: "TESTCO",
  eventMs,
  label: "test event",
  id,
});

describe("event-price-impact — date helpers", () => {
  test("istDateKeyOf — IST calendar keys (UTC+5:30)", () => {

    expect(istDateKeyOf(Date.parse("2026-03-01T18:30:00Z"))).toBe("2026-03-02");

    expect(istDateKeyOf(Date.parse("2026-03-01T18:29:00Z"))).toBe("2026-03-01");
  });

  test("dateKeyDiffDays — calendar-day distance", () => {
    expect(dateKeyDiffDays("2025-03-04", "2025-02-28")).toBe(4);
    expect(dateKeyDiffDays("2025-02-28", "2025-03-04")).toBe(-4);
    expect(dateKeyDiffDays("2025-03-04", "2025-03-04")).toBe(0);
  });
});

describe("event-price-impact — series lookups", () => {
  const s: PricePointLite[] = [
    { dateKey: "2025-01-01", close: 100 },
    { dateKey: "2025-01-02", close: 101 },
    { dateKey: "2025-01-05", close: 105 },
  ];

  test("closeAtOrBefore — the last close ON or BEFORE the date (null when the series starts later)", () => {
    expect(closeAtOrBefore(s, "2025-01-02")?.close).toBe(101);
    expect(closeAtOrBefore(s, "2025-01-04")?.close).toBe(101);
    expect(closeAtOrBefore(s, "2024-12-31")).toBeNull();
  });

  test("closeNear — nearest close within the tolerance, else null", () => {
    expect(closeNear(s, "2025-01-04", 2)?.close).toBe(105);
    expect(closeNear(s, "2025-01-04", 1)?.close).toBe(105);
    expect(closeNear(s, "2025-01-03", 1)?.close).toBe(101);
    expect(closeNear(s, "2025-01-20", 10)).toBeNull();
  });

  test("closeNear with minDateKey — never matches before the forward bound (a sparse series cannot fake a 0% move)", () => {

    const sparse: PricePointLite[] = [
      { dateKey: "2025-01-02", close: 100 },
      { dateKey: "2025-03-01", close: 150 },
    ];
    expect(closeNear(sparse, "2025-01-09", 10)).not.toBeNull();
    expect(closeNear(sparse, "2025-01-09", 10, "2025-01-02")).toBeNull();
    expect(closeNear(sparse, "2025-02-28", 10, "2025-01-02")?.close).toBe(150);
  });
});

describe("event-price-impact — computeEventImpact", () => {
  const eventMs = Date.parse("2025-01-02T00:00:00Z");

  const s = series(eventMs, [
    [0, 101],
    [7, 111.1],
    [30, 121.2],
    [90, 131.3],
    [180, 141.4],
    [365, 151.5],
  ]);

  test("full series → every horizon computed, absolute returns exact", () => {
    const r = computeEventImpact(ev("order", eventMs), s, undefined, eventMs + 400 * DAY);
    expect(r.note).toBeNull();
    expect(r.baseClose).toBe(101);
    expect(r.baseDateKey).toBe("2025-01-02");
    const byDays = new Map(r.horizons.map((h) => [h.days, h]));
    expect(byDays.get(7)!.pctChange).toBeCloseTo(10, 1);
    expect(byDays.get(30)!.pctChange).toBeCloseTo(20, 1);
    expect(byDays.get(90)!.pctChange).toBeCloseTo(30, 1);
    expect(byDays.get(180)!.pctChange).toBeCloseTo(40, 1);
    expect(byDays.get(365)!.pctChange).toBeCloseTo(50, 1);

    for (const h of r.horizons) expect(h.excessPct).toBeNull();
  });

  test("with a benchmark → excess = stock move − benchmark move over the same window", () => {
    const bench: PricePointLite[] = [
      { dateKey: "2025-01-02", close: 100 },
      { dateKey: "2025-01-09", close: 103 },
      { dateKey: "2025-02-01", close: 104 },
    ];
    const r = computeEventImpact(ev("insider-buy", eventMs), s, bench, eventMs + 400 * DAY);
    const h7 = r.horizons.find((h) => h.days === 7)!;
    expect(h7.pctChange).toBeCloseTo(10, 1);
    expect(h7.benchmarkPctChange).toBeCloseTo(3, 1);
    expect(h7.excessPct).toBeCloseTo(7, 1);
  });

  test("benchmark coverage starting AFTER the event → benchmarkPctChange AND excessPct null (REV-D D-1: no mis-windowed fallback)", () => {

    const lateBench = series(eventMs, [
      [200, 100],
      [365, 110],
    ]);
    const r = computeEventImpact(ev("order", eventMs), s, lateBench, eventMs + 400 * DAY);
    const byDays = new Map(r.horizons.map((h) => [h.days, h]));
    for (const h of r.horizons) {
      expect(h.benchmarkPctChange).toBeNull();
      expect(h.excessPct).toBeNull();
    }

    expect(byDays.get(7)!.pctChange).toBeCloseTo(10, 1);
    expect(byDays.get(365)!.pctChange).toBeCloseTo(50, 1);
    expect(byDays.get(365)!.close).toBeCloseTo(151.5, 1);

    expect(r.note).toBeNull();
  });

  test("horizons in the FUTURE stay null — never extrapolated", () => {
    const now = eventMs + 45 * DAY;
    const r = computeEventImpact(ev("order", eventMs), s, undefined, now);
    const byDays = new Map(r.horizons.map((h) => [h.days, h]));
    expect(byDays.get(7)!.pctChange).toBeCloseTo(10, 1);
    expect(byDays.get(30)!.pctChange).toBeCloseTo(20, 1);
    expect(byDays.get(90)!.pctChange).toBeNull();
    expect(byDays.get(180)!.pctChange).toBeNull();
    expect(byDays.get(365)!.pctChange).toBeNull();
  });

  test("no series → honest null + the note says what fills it", () => {
    const r = computeEventImpact(ev("order", eventMs), [], undefined, eventMs + 400 * DAY);
    expect(r.baseClose).toBeNull();
    expect(r.horizons.every((h) => h.pctChange == null)).toBe(true);
    expect(r.note).toContain("No stored price history");
  });

  test("series starting AFTER the event → no base close, honest note", () => {
    const late = series(eventMs + 50 * DAY, [[50, 100]]);
    const r = computeEventImpact(ev("order", eventMs), late, undefined, eventMs + 400 * DAY);
    expect(r.baseClose).toBeNull();
    expect(r.note).toContain("starts after the event date");
  });

  test("a horizon with a hole > tolerance days → null for that horizon only", () => {

    const sparse = series(eventMs, [
      [0, 100],
      [365, 150],
    ]);
    const r = computeEventImpact(ev("order", eventMs), sparse, undefined, eventMs + 400 * DAY);
    const byDays = new Map(r.horizons.map((h) => [h.days, h]));
    expect(byDays.get(7)!.pctChange).toBeNull();
    expect(byDays.get(365)!.pctChange).toBeCloseTo(50, 1);
  });

  test("the horizon set is exactly 7/30/90/180/365", () => {
    expect([...IMPACT_HORIZON_DAYS]).toEqual([7, 30, 90, 180, 365]);
  });
});

describe("event-price-impact — aggregateEventImpacts (base rates)", () => {
  const eventMs = Date.parse("2025-01-02T00:00:00Z");
  const mkSeries = (p30: number) => series(eventMs, [[0, 100], [30, p30]]);
  const now = eventMs + 400 * DAY;

  test("median + hit rates per kind, sample counts carried, skipped counted", () => {
    const impacts = [
      computeEventImpact(ev("order", eventMs, "o1"), mkSeries(110), undefined, now),
      computeEventImpact(ev("order", eventMs, "o2"), mkSeries(120), undefined, now),
      computeEventImpact(ev("insider-buy", eventMs, "b1"), mkSeries(90), undefined, now),
    ];
    const rates = aggregateEventImpacts(impacts, { order: 1 });
    const order = rates.find((r) => r.kind === "order")!;
    expect(order.events).toBe(2);
    expect(order.skipped).toBe(1);
    const h30 = order.horizons.find((h) => h.days === 30)!;
    expect(h30.samples).toBe(2);
    expect(h30.medianPctChange).toBeCloseTo(15, 1);
    expect(h30.hitRatePctChange).toBe(100);
    const buy = rates.find((r) => r.kind === "insider-buy")!;
    expect(buy.horizons.find((h) => h.days === 30)!.hitRatePctChange).toBe(0);
  });

  test("kinds with zero events AND zero skips do not appear (honest empties)", () => {
    const rates = aggregateEventImpacts([], {});
    expect(rates).toHaveLength(0);
  });

  test("kinds with only skipped events still appear (status, never silence)", () => {
    const rates = aggregateEventImpacts([], { "insider-sell": 3 });
    const sell = rates.find((r) => r.kind === "insider-sell")!;
    expect(sell.events).toBe(0);
    expect(sell.skipped).toBe(3);
    expect(sell.horizons.every((h) => h.samples === 0)).toBe(true);
  });
});
