import { describe, expect, test } from "bun:test";
import { indexEarnings, type IndexSeriesPoint } from "../../src/lib/engine/index-earnings";

function approx(actual: number | null, expected: number, tol: number): boolean {
  return actual !== null && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

const DAY_MS = 86_400_000;

const BASE_MS = Date.UTC(2025, 0, 1);

function dayKey(i: number): string {
  return new Date(BASE_MS + i * DAY_MS).toISOString().slice(0, 10);
}

function ramp(
  n: number,
  a: number,
  step: number,
  pe: number,
): { level: IndexSeriesPoint[]; peSeries: IndexSeriesPoint[] } {
  const level: IndexSeriesPoint[] = [];
  const peSeries: IndexSeriesPoint[] = [];
  for (let i = 0; i < n; i++) {
    level.push({ date: dayKey(i), value: a + step * i });
    peSeries.push({ date: dayKey(i), value: pe });
  }
  return { level, peSeries };
}

describe("INDEX EARNINGS — core contracts (hand-derived)", () => {
  test("(a) 100 aligned days, level 20000→22000, PE 20 → eps 1100, no YoY anchor, yield 5; gsec 6.5 → excess −1.5 EXCESS_NEGATIVE", () => {
    const { level, peSeries } = ramp(100, 20000, 2000 / 99, 20);

    const bare = indexEarnings(level, peSeries);
    expect(bare.alignedBars).toBe(100);
    expect(bare.droppedPairs).toBe(0);
    expect(approx(bare.eps, 1100, 1e-6)).toBe(true);
    expect(bare.epsYoYPct).toBeNull();
    expect(bare.epsTrend).toBeNull();
    expect(bare.earningsYieldPct).toBe(5);
    expect(bare.gsec10yPct).toBeNull();
    expect(bare.excessYieldPct).toBeNull();
    expect(bare.verdict).toBeNull();
    expect(bare.note).toContain("EPS_YOY_ANCHOR_NOT_FOUND");

    const withGsec = indexEarnings(level, peSeries, [{ date: dayKey(99), value: 6.5 }]);
    expect(withGsec.gsec10yPct).toBe(6.5);
    expect(withGsec.excessYieldPct).toBe(-1.5);
    expect(withGsec.verdict).toBe("EXCESS_NEGATIVE");
    expect(withGsec.note).not.toContain("GSEC_DATE_MISMATCH");
    expect(withGsec.epsTrend).toBeNull();
  });

  test("(b) 500-day ramp with an exact 365-day anchor → hand-derived epsYoYPct, RISING", () => {
    const { level, peSeries } = ramp(500, 20000, 8, 20);

    const r = indexEarnings(level, peSeries);
    expect(r.alignedBars).toBe(500);
    expect(r.droppedPairs).toBe(0);
    expect(approx(r.eps, 1199.6, 1e-9)).toBe(true);
    expect(approx(r.epsYoYPct, (2920 / 21072) * 100, 1e-9)).toBe(true);
    if (r.epsYoYPct === null) throw new Error("the 365-day anchor should have been found");
    expect(r.epsYoYPct).toBeGreaterThan(2);
    expect(r.epsTrend).toBe("RISING");
    expect(r.earningsYieldPct).toBe(5);
    expect(r.note).toBe("OK — EPS derived over 500 aligned bars");
  });

  test("(c) PE ≤ 0 / NaN pairs are dropped and counted; EPS derives from the survivors", () => {
    const level: IndexSeriesPoint[] = [];
    const peSeries: IndexSeriesPoint[] = [];
    const poison = new Map<number, number>([
      [10, 0],
      [20, -5],
      [30, 0],
      [40, -1],
      [50, Number.NaN],
    ]);
    for (let i = 0; i < 100; i++) {
      level.push({ date: dayKey(i), value: 20000 });
      const v = poison.get(i);
      peSeries.push({ date: dayKey(i), value: v === undefined ? 20 : v });
    }
    const r = indexEarnings(level, peSeries);
    expect(r.alignedBars).toBe(100);
    expect(r.droppedPairs).toBe(5);
    expect(r.eps).toBe(1000);
    expect(r.earningsYieldPct).toBe(5);
    expect(r.note).toContain("DROPPED_PAIRS(5)");
  });

  test("(d) 50 aligned bars → every read nulls out with the INSUFFICIENT ALIGNED BARS note", () => {
    const { level, peSeries } = ramp(50, 20000, 1, 20);
    const r = indexEarnings(level, peSeries, [{ date: dayKey(49), value: 6.5 }]);
    expect(r.eps).toBeNull();
    expect(r.epsYoYPct).toBeNull();
    expect(r.earningsYieldPct).toBeNull();
    expect(r.gsec10yPct).toBeNull();
    expect(r.excessYieldPct).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.epsTrend).toBeNull();
    expect(r.alignedBars).toBe(50);
    expect(r.droppedPairs).toBe(0);
    expect(r.note).toContain("INSUFFICIENT ALIGNED BARS (<60)");
  });

  test("(e) G-Sec point 15 days stale → still computed, GSEC_DATE_MISMATCH noted", () => {
    const { level, peSeries } = ramp(100, 20000, 0, 20);

    const r = indexEarnings(level, peSeries, [{ date: dayKey(84), value: 6.5 }]);
    expect(r.earningsYieldPct).toBe(5);
    expect(r.gsec10yPct).toBe(6.5);
    expect(r.excessYieldPct).toBe(-1.5);
    expect(r.verdict).toBe("EXCESS_NEGATIVE");
    expect(r.note).toContain("GSEC_DATE_MISMATCH");
    expect(r.note).toContain("15 days");
  });

  test("(f) PE 25 → earnings yield 4.0 exactly", () => {
    const { level, peSeries } = ramp(100, 25000, 0, 25);
    const r = indexEarnings(level, peSeries);
    expect(r.earningsYieldPct).toBe(4);
    expect(r.eps).toBe(1000);
  });
});

describe("INDEX EARNINGS — robustness and honesty edges", () => {
  test("reversed (descending) input arrays derive the identical read — the engine sorts, callers need not", () => {
    const { level, peSeries } = ramp(500, 20000, 8, 20);
    const asc = indexEarnings(level, peSeries);
    const desc = indexEarnings([...level].reverse(), [...peSeries].reverse());
    expect(desc.eps).toBe(asc.eps);
    expect(desc.epsYoYPct).toBe(asc.epsYoYPct);
    expect(desc.epsTrend).toBe("RISING");
    expect(desc.alignedBars).toBe(500);
  });

  test("provided-but-empty G-Sec series → GSEC_UNAVAILABLE, no excess, no verdict", () => {
    const { level, peSeries } = ramp(100, 20000, 0, 20);
    const r = indexEarnings(level, peSeries, []);
    expect(r.eps).toBe(1000);
    expect(r.earningsYieldPct).toBe(5);
    expect(r.gsec10yPct).toBeNull();
    expect(r.excessYieldPct).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("GSEC_UNAVAILABLE");
  });

  test("excess of exactly 0 → no verdict (indifference is not a signal)", () => {
    const { level, peSeries } = ramp(100, 20000, 0, 20);
    const r = indexEarnings(level, peSeries, [{ date: dayKey(99), value: 5 }]);
    expect(r.excessYieldPct).toBe(0);
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("EXCESS_EXACTLY_ZERO");
  });

  test("non-overlapping series → 0 aligned bars, full abstain", () => {
    const level: IndexSeriesPoint[] = [{ date: "2025-01-01", value: 20000 }];
    const peSeries: IndexSeriesPoint[] = [{ date: "2026-01-01", value: 20 }];
    const r = indexEarnings(level, peSeries);
    expect(r.alignedBars).toBe(0);
    expect(r.eps).toBeNull();
    expect(r.verdict).toBeNull();
    expect(r.note).toContain("INSUFFICIENT ALIGNED BARS (<60)");
  });
});
