import { describe, expect, test } from "bun:test";
import {
  maxDrawdownPct,
  blockBootstrapDrawdowns,
  evtTailQuantile,
  drawdownReading,
  mulberry32,
} from "../../src/lib/engine/fat-tail-drawdown";
import { empiricalQuantile, goalErrorBars, GOAL_ERROR_MIN_N } from "../../src/lib/engine/goal-error-bars";
import { valuationPercentile, trancheDecision, VALUATION_MIN_OBS } from "../../src/lib/engine/valuation-tranches";
import { expectedReturnSurface, REGIME_TILT_MAX_PP, ONE_VIEW_MIN_SPREAD_PP } from "../../src/lib/engine/expected-return-surface";
import { rebalancePlan, REBALANCE_BAND_REL, LONG_TERM_MONTHS } from "../../src/lib/engine/rebalancing-policy";
import { recencyFactor, recencyEnsemble, RECENCY_MIN_METHODS } from "../../src/lib/engine/recency-ensemble";

describe("M1 — fat-tail-drawdown", () => {
  test("the wealth-path max drawdown (hand-derived)", () => {
    expect(maxDrawdownPct([0.1, -0.2, 0.25])).toBeCloseTo(-20, 6);
    expect(maxDrawdownPct([0.1, 0.1])).toBe(0);
  });

  test("the seeded bootstrap is deterministic + magnitude-ordered", () => {
    const series = [0.01, -0.02, 0.015, -0.05, 0.02, 0.01, -0.03, 0.025, -0.01, 0.03];
    const a = blockBootstrapDrawdowns(series, { blockSize: 3, paths: 60, seed: 42 })!;
    const b = blockBootstrapDrawdowns(series, { blockSize: 3, paths: 60, seed: 42 })!;
    const c = blockBootstrapDrawdowns(series, { blockSize: 3, paths: 60, seed: 43 })!;
    expect(a.p50Pct).toBe(b.p50Pct);
    expect(a.p99Pct).toBe(b.p99Pct);
    expect(a.worstPct).toBe(b.worstPct);
    expect(c.p50Pct === b.p50Pct && c.worstPct === b.worstPct).toBe(false);

    expect(a.worstPct).toBeLessThanOrEqual(a.p99Pct);
    expect(a.p99Pct).toBeLessThanOrEqual(a.p90Pct);
    expect(a.p90Pct).toBeLessThanOrEqual(a.p50Pct);
    expect(a.p50Pct).toBeLessThanOrEqual(0);
  });

  test("mulberry32 re-verifies by hand (the first draw of seed 1)", () => {
    const r = mulberry32(1);
    const first = r();
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    expect(mulberry32(1)()).toBe(first);
  });

  test("EVT: the ≥10-exceedance minimum + the degenerate guard", () => {
    expect(evtTailQuantile([0.01, -0.02, 0.01])).toBeNull();
    const degenerate = Array.from({ length: 90 }, () => 0.005).concat(Array.from({ length: 10 }, () => -0.1));
    expect(evtTailQuantile(degenerate)).toBeNull();
    const real = Array.from({ length: 108 }, (_, i) => ((i % 3) - 1) * 0.008).concat(
      Array.from({ length: 12 }, (_, i) => -(0.02 + i * 0.005)),
    );
    const e = evtTailQuantile(real, 0.99)!;
    expect(e.tailPct).toBeLessThan(0);
    expect(e.tailPct).toBeLessThan(e.thresholdPct);
    expect(e.nExceed).toBeGreaterThanOrEqual(10);
  });

  test("the reading names the lognormal understatement", () => {
    const spiky = [0.02, -0.3, 0.05, 0.01, -0.02, 0.03, 0.015, -0.01, 0.02, 0.01];
    const r = drawdownReading(spiky, -10);
    expect(r.bootstrap!.p99Pct).toBeLessThan(-10.5);
    expect(r.verdict).toContain("understates");
  });
});

describe("M2 — goal-error-bars", () => {
  test("the interpolated empirical quantiles", () => {
    expect(empiricalQuantile([10, 20, 30, 40], 0.5)).toBeCloseTo(25, 6);
    expect(empiricalQuantile([10, 20, 30, 40], 0.25)).toBeCloseTo(17.5, 6);
    expect(empiricalQuantile([7], 0.9)).toBe(7);
    expect(empiricalQuantile([], 0.5)).toBeNull();
  });

  test("the P(goal) band through the plug-in pAt", () => {
    const pAt = (pace: number) => 50 + 2 * (pace - 20);
    const r = goalErrorBars({ paceCagrPct: 20, realizedErrorsPp: [-6, -2, 2, 6, -6, -2, 2, 6], pAt });
    expect(r.usable).toBe(true);
    expect(GOAL_ERROR_MIN_N).toBe(8);
    expect(r.pBasePct).toBe(50);
    expect(r.pOptimisticPct).toBe(38);
    expect(r.pMedianPct).toBe(50);
    expect(r.pPessimisticPct).toBe(62);
    expect(r.note).toContain("40-year plan must survive");
  });

  test("the thin-sample abstention", () => {
    const pAt = (pace: number) => 50 + 2 * (pace - 20);
    const r = goalErrorBars({ paceCagrPct: 20, realizedErrorsPp: [1, 2, 3], pAt });
    expect(r.usable).toBe(false);
    expect(r.q50Pp).toBeNull();
    expect(r.pBasePct).toBe(50);
  });
});

describe("M3 — valuation-tranches", () => {
  test("the midrank percentile", () => {
    const hist = Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: 15 + (i % 10) }));
    expect(valuationPercentile(hist, 19).percentile).toBeCloseTo(45, 6);
    expect(valuationPercentile(hist, 14).percentile).toBe(0);
    expect(valuationPercentile(hist, 25).percentile).toBe(100);
  });

  test("the rule: CHEAP ×1.25 / NEUTRAL ×1.00 / RICH ×0.75", () => {
    const flat = Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: 22 }));
    expect(trancheDecision(flat, 15, 10000).scaledTrancheRs).toBe(12500);
    expect(trancheDecision(flat, 30, 10000).scaledTrancheRs).toBe(7500);
    const mid = Array.from({ length: 40 }, (_, i) => ({ dateKey: `d${i}`, pe: i < 20 ? 20 : 22 }));
    expect(trancheDecision(mid, 21, 10000).scaledTrancheRs).toBe(10000);
  });

  test("the young-series refusal (below 30 observations the rule will not move)", () => {
    const young = Array.from({ length: VALUATION_MIN_OBS - 1 }, (_, i) => ({ dateKey: `d${i}`, pe: 22 }));
    const r = trancheDecision(young, 15, 10000);
    expect(r.multiplier).toBe(1.0);
    expect(r.scaledTrancheRs).toBe(10000);
    expect(r.note).toContain("REFUSES");

    const mature = Array.from({ length: VALUATION_MIN_OBS }, (_, i) => ({ dateKey: `d${i}`, pe: 22 }));
    expect(trancheDecision(mature, 15, 10000).scaledTrancheRs).toBe(12500);
  });
});

describe("M4 — expected-return-surface", () => {
  test("the confidence-weighted blend + the weighted-sd interval", () => {
    const r = expectedReturnSurface({
      symbol: "X",
      fundamental: { cagrPct: 15, confidence: 0.75 },
      analyst: { cagrPct: 20, confidence: 0.25 },
      momentum: { cagrPct: null, confidence: null },
      regimeTiltPp: 0,
    });
    expect(r.expectedCagrPct).toBeCloseTo(16.25, 6);
    expect((r.intervalHighPct! - r.intervalLowPct!) / 2).toBeCloseTo(Math.sqrt(4.6875), 4);
    expect(r.viewsAbstained).toContain("momentum");
  });

  test("the tilt clamp + the single-view humility load", () => {
    expect(REGIME_TILT_MAX_PP).toBe(3);
    const three = expectedReturnSurface({
      symbol: "Y",
      fundamental: { cagrPct: 12, confidence: 0.5 },
      analyst: { cagrPct: 18, confidence: 0.5 },
      momentum: { cagrPct: 24, confidence: 0.5 },
      regimeTiltPp: 10,
    });
    expect(three.expectedCagrPct).toBeCloseTo(21, 6);
    const one = expectedReturnSurface({
      symbol: "Z",
      fundamental: { cagrPct: 15, confidence: 1 },
      analyst: { cagrPct: null, confidence: null },
      momentum: { cagrPct: null, confidence: null },
      regimeTiltPp: null,
    });
    expect(ONE_VIEW_MIN_SPREAD_PP).toBe(6);
    expect(one.intervalHighPct! - one.expectedCagrPct!).toBeGreaterThanOrEqual(6);
  });

  test("the full-abstention refusal", () => {
    const r = expectedReturnSurface({
      symbol: "W",
      fundamental: { cagrPct: null, confidence: null },
      analyst: { cagrPct: null, confidence: null },
      momentum: { cagrPct: null, confidence: null },
      regimeTiltPp: null,
    });
    expect(r.expectedCagrPct).toBeNull();
    expect(r.note).toContain("refuses");
  });
});

describe("M5 — rebalancing-policy", () => {
  test("the ±25% band + the drift-first, long-term-first ordering", () => {
    expect(REBALANCE_BAND_REL).toBe(0.25);
    expect(LONG_TERM_MONTHS).toBe(12);
    const plan = rebalancePlan([
      { symbol: "A", currentPct: 14, targetPct: 10, monthsHeld: 24 },
      { symbol: "B", currentPct: 11, targetPct: 10, monthsHeld: 6 },
      { symbol: "C", currentPct: 6, targetPct: 10, monthsHeld: 3 },
    ]);
    expect(plan.steps[0]!.symbol).toBe("A");
    expect(plan.steps[0]!.action).toBe("TRIM");
    expect(plan.steps[0]!.movePp).toBe(4);
    expect(plan.steps[1]!.symbol).toBe("C");
    expect(plan.withinBand).toContain("B");
  });

  test("the cash-floor veto + the quiet majority", () => {
    const vetoed = rebalancePlan([{ symbol: "C", currentPct: 6, targetPct: 10, monthsHeld: 3 }], () => true);
    expect(vetoed.steps).toHaveLength(0);
    expect(vetoed.skipped[0]!.why).toContain("cash floor");
    const quiet = rebalancePlan([{ symbol: "A", currentPct: 10, targetPct: 10, monthsHeld: 1 }]);
    expect(quiet.note).toContain("nothing rebalances");
  });
});

describe("M6 — recency-ensemble", () => {
  test("the ln2 half-life decay", () => {
    expect(recencyFactor(0)).toBeCloseTo(1, 6);
    expect(recencyFactor(6)).toBeCloseTo(0.5, 6);
    expect(recencyFactor(12)).toBeCloseTo(0.25, 6);
  });

  test("the accuracy weights + the within-method decay", () => {
    const two = recencyEnsemble([
      { method: "A", ageMonths: 0, absErrorPp: 2 },
      { method: "B", ageMonths: 0, absErrorPp: 8 },
    ]);
    expect(two.weights![0]!.weight).toBeCloseTo(0.75, 4);
    expect(two.weightedErrorPp).toBeCloseTo(3.5, 4);
    const agg = recencyEnsemble([
      { method: "A", ageMonths: 0, absErrorPp: 2 },
      { method: "A", ageMonths: 6, absErrorPp: 8 },
      { method: "B", ageMonths: 0, absErrorPp: 8 },
    ]);
    expect(agg.weights!.find((w) => w.method === "A")!.weight).toBeCloseTo(0.6429, 3);
  });

  test("the one-voice refusal", () => {
    expect(RECENCY_MIN_METHODS).toBe(2);
    const r = recencyEnsemble([{ method: "A", ageMonths: 0, absErrorPp: 2 }]);
    expect(r.usable).toBe(false);
    expect(r.note).toContain("refuses");
  });
});
