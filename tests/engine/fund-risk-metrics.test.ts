import { describe, expect, test } from "bun:test";
import {
  computeFundRiskMetrics,
  fundRiskMetricsSelfTest,
  monthsUnderwaterOf,
  type FundRiskMetricsResult,
} from "../../src/lib/engine/fund-risk-metrics";

function fromCycle(startKey: string, start: number, cycle: number[]): { dateKey: string; value: number }[] {
  const out: { dateKey: string; value: number }[] = [];
  const t0 = Date.parse(`${startKey}T00:00:00Z`);
  let v = start;
  out.push({ dateKey: startKey, value: v });
  for (let i = 0; i < cycle.length; i++) {
    v = v * (1 + cycle[i % cycle.length]!);
    out.push({ dateKey: new Date(t0 + (i + 1) * 86_400_000).toISOString().slice(0, 10), value: v });
  }
  return out;
}

function repeatCycle(cycle: number[], times: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < times; i++) out.push(...cycle);
  return out;
}

function cycleFixture(riskFreePct: number | null): FundRiskMetricsResult {
  const benchSeries = fromCycle("2023-01-01", 1000, repeatCycle([0.01, -0.01, 0], 100));
  const fundSeries = fromCycle("2023-01-01", 100, repeatCycle([0.02, -0.005, -0.006], 100));
  return computeFundRiskMetrics({
    fundNav: fundSeries.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
    bench: benchSeries.map((d) => ({ dateKey: d.dateKey, close: d.value })),
    riskFreePct,
  });
}

const r2 = (x: number) => Math.round(x * 100) / 100;

describe("fund-risk-metrics — hand-derived known answers", () => {
  test("the 3-day cycle: beta/alpha/TE/vol/captures all derive by hand", () => {
    const r = cycleFixture(6.5);
    const yearsRaw = 300 / 365.25;
    const fundGrowth = Math.pow(1.02 * 0.995 * 0.994, 100);
    const benchGrowth = Math.pow(1.01 * 0.99 * 1.0, 100);
    const fundCagr = (Math.pow(fundGrowth, 1 / yearsRaw) - 1) * 100;
    const benchCagr = (Math.pow(benchGrowth, 1 / yearsRaw) - 1) * 100;
    const volExpected = Math.sqrt(434 / 299) * Math.sqrt(252);
    const teExpected = Math.sqrt(134 / 299) * Math.sqrt(252);

    expect(r.alphaPct).toBeCloseTo(75.6, 5);

    expect(r.betaPct).toBeCloseTo(125, 5);

    expect(r.downsideCapturePct).toBeCloseTo(50, 5);
    expect(r.upsideCapturePct).toBeCloseTo(200, 5);
    expect(r.trackingErrorPct).toBeCloseTo(r2(teExpected), 5);
    expect(r.volPct).toBeCloseTo(r2(volExpected), 5);
    expect(r.totalReturnPct).toBeCloseTo(r2((fundGrowth - 1) * 100), 5);
    expect(r.cagrPct).toBeCloseTo(r2(fundCagr), 5);
    expect(r.trackingDifferencePct).toBeCloseTo(r2(fundCagr - benchCagr), 5);

    expect(r.sharpe).toBeCloseTo(r2((fundCagr - 6.5) / volExpected), 5);

    const marDaily = 6.5 / 252;
    const ddAnnual = Math.sqrt((Math.pow(-0.5 - marDaily, 2) + Math.pow(-0.6 - marDaily, 2)) / 3) * Math.sqrt(252);
    expect(r.sortino).toBeCloseTo(r2((fundCagr - 6.5) / ddAnnual), 5);

    expect(r.coverage.commonPoints).toBe(301);
    expect(r.coverage.fundPoints).toBe(301);
    expect(r.coverage.benchPoints).toBe(301);
    expect(r.coverage.windowYears).toBeCloseTo(0.82, 5);

    expect(r.notes).toHaveLength(0);

    expect(r.maxDrawdownPct).toBeCloseTo((0.995 * 0.994 - 1) * 100, 2);
  });

  test("flat NAV + flat bench → zero vol/TE/TD, null-safe beta/alpha/captures", () => {
    const dates = fromCycle("2023-01-01", 10, Array<number>(299).fill(0));
    const r = computeFundRiskMetrics({
      fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: dates.map((d) => ({ dateKey: d.dateKey, close: 1000 })),
      riskFreePct: 6.5,
    });
    expect(r.volPct).toBe(0);
    expect(r.cagrPct).toBe(0);
    expect(r.totalReturnPct).toBe(0);
    expect(r.maxDrawdownPct).toBe(0);
    expect(r.trackingErrorPct).toBe(0);
    expect(r.trackingDifferencePct).toBe(0);
    expect(r.betaPct).toBeNull();
    expect(r.alphaPct).toBeNull();
    expect(r.sharpe).toBeNull();
    expect(r.downsideCapturePct).toBeNull();
    expect(r.upsideCapturePct).toBeNull();
    expect(r.notes.length).toBeGreaterThanOrEqual(4);
    expect(r.notes.some((n) => n.includes("flat"))).toBe(true);
  });

  test("a fund that doubles in 365 daily steps vs a flat bench → CAGR ≈ 100%, captures null", () => {
    const step = Math.pow(2, 1 / 365) - 1;
    const fund = fromCycle("2023-01-01", 100, Array<number>(365).fill(step));
    const r = computeFundRiskMetrics({
      fundNav: fund.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: fund.map((d) => ({ dateKey: d.dateKey, close: 2000 })),
      riskFreePct: null,
    });
    expect(r.totalReturnPct).toBeCloseTo(100, 5);
    expect(r.cagrPct).toBeCloseTo(100.09, 1);
    expect(r.volPct).toBe(0);
    expect(r.maxDrawdownPct).toBe(0);
    expect(r.trackingDifferencePct).toBeCloseTo(r.cagrPct!, 5);
    expect(r.trackingErrorPct).toBe(0);
    expect(r.upsideCapturePct).toBeNull();
    expect(r.sharpe).toBeNull();
    expect(r.notes.some((n) => n.includes("risk-free"))).toBe(true);
  });

  test("short windows refuse everything, with the reason in notes", () => {
    const dates = fromCycle("2023-01-01", 10, Array<number>(99).fill(0.001));
    const r = computeFundRiskMetrics({
      fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: dates.map((d) => ({ dateKey: d.dateKey, close: 100 })),
      riskFreePct: 6.5,
    });
    expect(
      [r.totalReturnPct, r.cagrPct, r.volPct, r.sharpe, r.sortino, r.maxDrawdownPct, r.alphaPct, r.betaPct, r.trackingErrorPct, r.trackingDifferencePct, r.downsideCapturePct, r.upsideCapturePct].every(
        (v) => v === null,
      ),
    ).toBe(true);
    expect(r.notes.some((n) => n.includes("250"))).toBe(true);
    expect(r.coverage.commonPoints).toBe(100);
    expect(r.coverage.windowYears).toBeCloseTo(0.27, 5);
  });

  test("missing / non-overlapping benchmark → honest nulls with notes", () => {
    const fund = fromCycle("2023-01-01", 10, Array<number>(300).fill(0.001));
    const noBench = computeFundRiskMetrics({ fundNav: fund.map((d) => ({ dateKey: d.dateKey, nav: d.value })), bench: [] });
    expect(noBench.coverage.commonPoints).toBe(0);
    expect(noBench.coverage.benchPoints).toBe(0);
    expect(noBench.cagrPct).toBeNull();
    expect(noBench.notes.some((n) => n.includes("benchmark"))).toBe(true);

    const disjoint = computeFundRiskMetrics({
      fundNav: fund.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: fromCycle("2024-06-01", 5000, Array<number>(300).fill(0.001)).map((d) => ({ dateKey: d.dateKey, close: d.value })),
    });
    expect(disjoint.coverage.commonPoints).toBe(0);
    expect(disjoint.volPct).toBeNull();
    expect(disjoint.notes.some((n) => n.includes("do not overlap"))).toBe(true);
  });

  test("capture + alpha/beta gates fire independently (20 down days < 30 → downside, alpha and beta null; upside computed)", () => {

    const benchCycle = [...Array<number>(14).fill(0.01), -0.01];
    const fundCycle = [...Array<number>(14).fill(0.005), -0.005];
    const benchSeries = fromCycle("2023-01-01", 1000, repeatCycle(benchCycle, 20));
    const fundSeries = fromCycle("2023-01-01", 100, repeatCycle(fundCycle, 20));
    const r = computeFundRiskMetrics({
      fundNav: fundSeries.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: benchSeries.map((d) => ({ dateKey: d.dateKey, close: d.value })),
      riskFreePct: 6.5,
    });
    expect(r.downsideCapturePct).toBeNull();
    expect(r.betaPct).toBeNull();
    expect(r.alphaPct).toBeNull();
    expect(r.notes.some((n) => n.includes("20 benchmark-down days"))).toBe(true);
    expect(r.notes.some((n) => n.includes("alpha and beta abstain"))).toBe(true);
    expect(r.upsideCapturePct).toBeCloseTo(50, 5);

  });

  test("no risk-free rate → Sharpe abstains; Sortino falls back to a 0% MAR (stated)", () => {
    const r = cycleFixture(null);
    expect(r.sharpe).toBeNull();
    expect(r.notes.some((n) => n.includes("Sharpe abstains"))).toBe(true);
    expect(r.notes.some((n) => n.includes("0% MAR"))).toBe(true);

    const yearsRaw = 300 / 365.25;
    const fundCagr = (Math.pow(Math.pow(1.02 * 0.995 * 0.994, 100), 1 / yearsRaw) - 1) * 100;
    const ddAnnual = Math.sqrt((0.25 + 0.36) / 3) * Math.sqrt(252);
    expect(r.sortino).toBeCloseTo(r2(fundCagr / ddAnnual), 5);
  });

  test("input order and duplicate dateKeys are cleaned (sort + last-wins dedupe)", () => {
    const benchSeries = fromCycle("2023-01-01", 1000, repeatCycle([0.01, -0.01, 0], 100));
    const fundSeries = fromCycle("2023-01-01", 100, repeatCycle([0.02, -0.005, -0.006], 100));
    const fund = fundSeries.map((d) => ({ dateKey: d.dateKey, nav: d.value }));
    const bench = benchSeries.map((d) => ({ dateKey: d.dateKey, close: d.value }));

    const scrambled = computeFundRiskMetrics({
      fundNav: [...fund].reverse().concat([{ dateKey: fund[0]!.dateKey, nav: fund[0]!.nav }]),
      bench: [...bench].reverse(),
      riskFreePct: 6.5,
    });
    expect(scrambled.betaPct).toBeCloseTo(125, 5);
    expect(scrambled.coverage.commonPoints).toBe(301);
    expect(scrambled.coverage.fundPoints).toBe(301);
    expect(scrambled.coverage.benchPoints).toBe(301);
  });

  test("the engine's own self-test is green", () => {
    const st = fundRiskMetricsSelfTest();
    expect(st.allPass).toBe(true);
    const failed = st.checks.filter((x) => !x.pass).map((x) => `${x.fn}: expected ${x.expected}, got ${x.actual}`);
    if (failed.length > 0) console.error("self-test failures:", failed);
  });
});

describe("fund-risk-metrics — Wave 4 K: the information ratio", () => {
  test("the cycle fixture: IR = annualised active mean ÷ TE — hand-derived 75.6/TE", () => {
    const r = cycleFixture(6.5);

    const teExpected = Math.sqrt(134 / 299) * Math.sqrt(252);
    expect(r.informationRatio).toBeCloseTo(r2(75.6 / teExpected), 5);

    expect(r.informationRatio!).toBeGreaterThan(0);

    expect(r.notes).toHaveLength(0);
  });

  test("zero tracking error (the fund IS the benchmark) → IR abstains, x/0 named", () => {
    const dates = fromCycle("2023-01-01", 10, Array<number>(299).fill(0));
    const r = computeFundRiskMetrics({
      fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: dates.map((d) => ({ dateKey: d.dateKey, close: 1000 })),
      riskFreePct: null,
    });
    expect(r.trackingErrorPct).toBe(0);
    expect(r.informationRatio).toBeNull();
    expect(r.notes.some((n) => n.includes("the information ratio is x/0 and abstains"))).toBe(true);
  });

  test("short window (TE undefined) → IR abstains with it (the field contract: no TE, no IR)", () => {
    const dates = fromCycle("2023-01-01", 10, Array<number>(99).fill(0.001));
    const r = computeFundRiskMetrics({
      fundNav: dates.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: dates.map((d) => ({ dateKey: d.dateKey, close: 100 })),
      riskFreePct: null,
    });
    expect(r.trackingErrorPct).toBeNull();
    expect(r.informationRatio).toBeNull();
  });

  test("a laggard fund: every active return negative → IR < 0", () => {

    const benchSeries = fromCycle("2023-01-01", 1000, repeatCycle([0.01, -0.01, 0], 100));
    const fundSeries = fromCycle("2023-01-01", 100, repeatCycle([0.004, -0.02, -0.001], 100));
    const r = computeFundRiskMetrics({
      fundNav: fundSeries.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: benchSeries.map((d) => ({ dateKey: d.dateKey, close: d.value })),
      riskFreePct: null,
    });
    expect(r.informationRatio!).toBeLessThan(0);
  });
});

describe("fund-risk-metrics — Wave 4 K: monthsUnderwaterOf (pure)", () => {
  const nav = (ym: string, v: number) => ({ dateKey: ym, nav: v });

  test("strictly rising month-end marks → 0 (the latest month IS the running peak)", () => {
    expect(monthsUnderwaterOf([nav("2026-01-31", 100), nav("2026-02-28", 110), nav("2026-03-31", 120)])).toBe(0);
  });

  test("peak then three trailing below-peak months → 3", () => {

    expect(
      monthsUnderwaterOf([
        nav("2026-01-31", 100),
        nav("2026-02-28", 110),
        nav("2026-03-31", 120),
        nav("2026-04-30", 115),
        nav("2026-05-31", 112),
        nav("2026-06-30", 118),
      ]),
    ).toBe(3);
  });

  test("a NEW HIGH at the end resets the walk → 0 (a new high is not underwater)", () => {
    expect(
      monthsUnderwaterOf([nav("2026-01-31", 100), nav("2026-02-28", 120), nav("2026-03-31", 115), nav("2026-04-30", 125)]),
    ).toBe(0);
  });

  test("an equal-to-peak mark is NOT underwater (strictly below only)", () => {

    expect(
      monthsUnderwaterOf([nav("2026-01-31", 100), nav("2026-02-28", 120), nav("2026-03-31", 115), nav("2026-04-30", 120)]),
    ).toBe(0);
  });

  test("the month-end mark is the LAST clean NAV of each month (mid-month prints never win)", () => {
    expect(
      monthsUnderwaterOf([
        nav("2026-01-15", 100),
        nav("2026-01-31", 110),
        nav("2026-02-14", 130),
        nav("2026-02-28", 105),
        nav("2026-03-31", 104),
      ]),
    ).toBe(2);
  });

  test("fewer than 2 month marks → null (a one-month history has no underwater story)", () => {
    expect(monthsUnderwaterOf([nav("2026-01-31", 100)])).toBeNull();
    expect(monthsUnderwaterOf([])).toBeNull();
  });

  test("junk rows never enter: bad dates, non-positive/NaN NAVs dropped; unsorted input still works", () => {
    const read = monthsUnderwaterOf([
      nav("2026-04-30", 118),
      { dateKey: "garbage", nav: 999 },
      nav("2026-03-31", 120),
      nav("2026-02-28", 110),
      nav("2026-01-31", 100),
      nav("2026-05-31", 0),
      nav("2026-05-31", Number.NaN),
    ]);

    expect(read).toBe(1);
  });

  test("never throws on hostile shapes", () => {
    expect(monthsUnderwaterOf(null as unknown as ReadonlyArray<{ dateKey: string; nav?: number | null }>)).toBeNull();
    expect(monthsUnderwaterOf([null as unknown as { dateKey: string; nav: number }])).toBeNull();
  });
});

describe("fund-risk-metrics — Wave 4 K: monthsUnderwater inside the engine result", () => {
  test("the rising cycle fixture → 0 (the fund is at its high)", () => {
    const r = cycleFixture(6.5);
    expect(r.monthsUnderwater).toBe(0);
  });

  test("a fund that peaks then bleeds: the trailing below-peak months count exactly", () => {

    const rows: Array<{ dateKey: string; nav: number }> = [];
    const t0 = Date.parse("2023-01-01T00:00:00Z");
    for (let i = 0; i <= 400; i++) {
      const v = i <= 359 ? 100 + (100 * i) / 359 : 200 - 0.3 * (i - 359);
      rows.push({ dateKey: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10), nav: Number(v.toFixed(6)) });
    }
    const r = computeFundRiskMetrics({
      fundNav: rows,
      bench: rows.map((d) => ({ dateKey: d.dateKey, close: 1000 })),
      riskFreePct: null,
    });
    expect(r.monthsUnderwater).toBe(2);
  });

  test("a short NAV history (even with a benchmark) → monthsUnderwater null when < 2 month marks", () => {
    const rows = fromCycle("2023-01-01", 100, Array<number>(25).fill(0.001));
    const r = computeFundRiskMetrics({
      fundNav: rows.map((d) => ({ dateKey: d.dateKey, nav: d.value })),
      bench: rows.map((d) => ({ dateKey: d.dateKey, close: 1000 })),
      riskFreePct: null,
    });
    expect(r.monthsUnderwater).toBeNull();
  });
});
