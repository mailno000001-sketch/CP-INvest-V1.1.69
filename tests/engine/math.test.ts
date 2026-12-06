import { describe, expect, test } from "bun:test";
import {
  safeDiv,
  avg2,
  cagr,
  mean,
  stdev,
  median,
  countDefined,
  clamp,
  roundTo,
  yoyGrowth,
  bandScore,
  inverseBandScore,
  sumDefined,
  prevAdjacent,
  weightedAvg,
} from "../../src/lib/engine/math";

describe("safeDiv", () => {
  test("divides normally", () => {
    expect(safeDiv(10, 4)).toBe(2.5);
    expect(safeDiv(-6, 3)).toBe(-2);
    expect(safeDiv(0, 5)).toBe(0);
  });
  test("null / undefined inputs propagate to null", () => {
    expect(safeDiv(null, 4)).toBeNull();
    expect(safeDiv(10, null)).toBeNull();
    expect(safeDiv(undefined, 2)).toBeNull();
    expect(safeDiv(3, undefined)).toBeNull();
    expect(safeDiv(null, null)).toBeNull();
  });
  test("zero (or ~zero) divisor returns null, never Infinity/NaN", () => {
    expect(safeDiv(10, 0)).toBeNull();
    expect(safeDiv(10, 1e-12)).toBeNull();
    expect(safeDiv(0, 0)).toBeNull();
  });
});

describe("avg2", () => {
  test("averages two defined values", () => {
    expect(avg2(10, 20)).toBe(15);
    expect(avg2(-4, 4)).toBe(0);
  });
  test("one missing side falls back to the other (documented balance-sheet-average convention)", () => {
    expect(avg2(null, 20)).toBe(20);
    expect(avg2(10, null)).toBe(10);
    expect(avg2(undefined, 7)).toBe(7);
  });
  test("both missing → null", () => {
    expect(avg2(null, null)).toBeNull();
  });
});

describe("cagr (geometric, percent)", () => {
  test("computes geometric CAGR over whole years", () => {

    expect(cagr(100, 200, 10)).toBeCloseTo(7.17734, 4);

    expect(cagr(100, 110, 1)).toBeCloseTo(10, 6);

    expect(cagr(50, 50, 7)).toBeCloseTo(0, 6);
  });
  test("null endpoints or non-positive years → null", () => {
    expect(cagr(null, 200, 10)).toBeNull();
    expect(cagr(100, null, 10)).toBeNull();
    expect(cagr(100, 200, 0)).toBeNull();
    expect(cagr(100, 200, -3)).toBeNull();
  });
  test("non-positive start or end → null (CAGR not meaningful for sign changes / losses)", () => {
    expect(cagr(0, 200, 10)).toBeNull();
    expect(cagr(-100, 200, 10)).toBeNull();
    expect(cagr(100, -50, 5)).toBeNull();
    expect(cagr(100, 0, 5)).toBeNull();
  });
});

describe("mean / stdev / median / countDefined / sumDefined", () => {
  test("mean of defined values; nulls skipped; empty → null", () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(mean([1, null, 3, undefined])).toBe(2);
    expect(mean([null, undefined])).toBeNull();
    expect(mean([])).toBeNull();
  });
  test("stdev is population stdev of defined values", () => {
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 6);
    expect(stdev([5, 5, 5])).toBe(0);
    expect(stdev([null, 5, 5])).toBe(0);
  });
  test("stdev requires ≥ 2 points", () => {
    expect(stdev([3])).toBeNull();
    expect(stdev([null, undefined])).toBeNull();
  });
  test("median: odd count → middle; even count → mean of two middles; nulls skipped", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([10, null, 2, undefined, 6])).toBe(6);
    expect(median([])).toBeNull();
    expect(median([null])).toBeNull();
  });
  test("median does not mutate the input array", () => {
    const input = [3, 1, 2];
    median(input);
    expect(input).toEqual([3, 1, 2]);
  });
  test("countDefined counts non-null non-undefined", () => {
    expect(countDefined([1, null, 2, undefined, 3])).toBe(3);
    expect(countDefined([])).toBe(0);
    expect(countDefined([null])).toBe(0);
  });
  test("sumDefined sums defined values; empty → null (not 0 — nothing was measured)", () => {
    expect(sumDefined([1, 2, 3])).toBe(6);
    expect(sumDefined([1, null, 3])).toBe(4);
    expect(sumDefined([])).toBeNull();
    expect(sumDefined([null, undefined])).toBeNull();
  });
});

describe("clamp / roundTo", () => {
  test("clamp bounds into [lo, hi]", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(99, 0, 10)).toBe(10);
  });
  test("roundTo is null-safe and rounds to dp decimals", () => {
    expect(roundTo(3.14159, 2)).toBe(3.14);
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(null)).toBeNull();
    expect(roundTo(undefined, 3)).toBeNull();
    expect(roundTo(1.005, 2)).toBe(1.0);
  });
});

describe("yoyGrowth", () => {
  test("computes (curr/prev − 1) × 100", () => {
    expect(yoyGrowth(100, 115)).toBeCloseTo(15, 6);
    expect(yoyGrowth(100, 90)).toBeCloseTo(-10, 6);
    expect(yoyGrowth(50, 50)).toBeCloseTo(0, 6);
  });
  test("null inputs → null", () => {
    expect(yoyGrowth(null, 110)).toBeNull();
    expect(yoyGrowth(100, null)).toBeNull();
  });
  test("prev ≤ 0 → null (growth from zero/negative base is not meaningful)", () => {
    expect(yoyGrowth(0, 110)).toBeNull();
    expect(yoyGrowth(-10, 110)).toBeNull();
  });
});

describe("bandScore (linear, clamped, null-safe)", () => {
  test("anchors: low → 0, high → max", () => {
    expect(bandScore(10, 10, 30, 20)).toBe(0);
    expect(bandScore(30, 10, 30, 20)).toBe(20);
    expect(bandScore(20, 10, 30, 20)).toBe(10);
  });
  test("clamps beyond the anchors", () => {
    expect(bandScore(5, 10, 30, 20)).toBe(0);
    expect(bandScore(60, 10, 30, 20)).toBe(20);
  });
  test("null value → null (no guess)", () => {
    expect(bandScore(null, 10, 30, 20)).toBeNull();
    expect(bandScore(undefined, 10, 30, 20)).toBeNull();
  });
  test("degenerate band (high == low) → null", () => {
    expect(bandScore(15, 10, 10, 20)).toBeNull();
  });
  test("v4.16.8: inverted anchors (low > high) mirror the band — low anchor earns max", () => {

    expect(bandScore(15, 20, 10, 25)).toBe(12.5);
    expect(bandScore(20, 20, 10, 25)).toBe(0);
    expect(bandScore(10, 20, 10, 25)).toBe(25);
  });
});

describe("inverseBandScore (higher is worse)", () => {
  test("low earns full marks, high earns zero", () => {
    expect(inverseBandScore(0.1, 0.1, 1.6, 8)).toBeCloseTo(8, 6);
    expect(inverseBandScore(1.6, 0.1, 1.6, 8)).toBeCloseTo(0, 6);
    expect(inverseBandScore(0.85, 0.1, 1.6, 8)).toBeCloseTo(4, 6);
  });
  test("clamps beyond anchors", () => {
    expect(inverseBandScore(-1, 0.1, 1.6, 8)).toBeCloseTo(8, 6);
    expect(inverseBandScore(9, 0.1, 1.6, 8)).toBeCloseTo(0, 6);
  });
  test("null → null", () => {
    expect(inverseBandScore(null, 0.1, 1.6, 8)).toBeNull();
  });
});

describe("prevAdjacent (strict adjacent fiscal year)", () => {
  const rows = [
    { year: 2021, v: "a" },
    { year: 2022, v: "b" },
    { year: 2025, v: "c" },
    { year: 2026, v: "d" },
  ];

  test("returns the previous row when it is exactly the prior fiscal year", () => {
    expect(prevAdjacent(rows, 1)?.v).toBe("a");
    expect(prevAdjacent(rows, 3)?.v).toBe("c");
  });
  test("a missing fiscal year in between → undefined (a 2-year-old row is NEVER 'prior year')", () => {
    expect(prevAdjacent(rows, 2)).toBeUndefined();
  });
  test("index 0 (first row) has no predecessor", () => {
    expect(prevAdjacent(rows, 0)).toBeUndefined();
  });
  test("negative index is defensive-undefined", () => {
    expect(prevAdjacent(rows, -1)).toBeUndefined();
  });
  test("works on any T shape carrying a year (generic)", () => {
    const fancy = [{ year: 2024, extra: 1 }, { year: 2025, extra: 2 }];
    expect(prevAdjacent(fancy, 1)?.extra).toBe(1);
  });
  test("single-row history: no YoY comparisons are fabricated", () => {
    expect(prevAdjacent([{ year: 2025, v: "only" }], 0)).toBeUndefined();
  });
});

describe("weightedAvg — weight-normalised mean (the ONE definition, everywhere)", () => {
  test("basic weighted mean: (10×76 + 5×56)/15 = 69.33… (kernel stays UNROUNDED)", () => {
    const v = weightedAvg([
      { w: 10, v: 76 },
      { w: 5, v: 56 },
    ]);
    expect(v).toBeCloseTo(69.333333, 5);
  });
  test("single item returns its value", () => {
    expect(weightedAvg([{ w: 3, v: 42 }])).toBe(42);
  });
  test("zero / negative weights are ignored", () => {
    expect(weightedAvg([{ w: 0, v: 99 }, { w: -2, v: 50 }, { w: 1, v: 10 }])).toBe(10);
  });
  test("all-zero weights → null (no division by zero)", () => {
    expect(weightedAvg([{ w: 0, v: 5 }, { w: 0, v: 6 }])).toBeNull();
  });
  test("empty input → null", () => {
    expect(weightedAvg([])).toBeNull();
  });
  test("weights need not be percentages (1.5 and 0.5 work the same)", () => {
    expect(weightedAvg([{ w: 1.5, v: 20 }, { w: 0.5, v: 40 }])).toBeCloseTo(25, 10);
  });
});

import { pctChange, geoMeanPct, percentile, zscore } from "../../src/lib/engine/math";

describe("pctChange", () => {
  test("200 → 250 = +25%", () => {
    expect(pctChange(200, 250)).toBe(25);
  });
  test("negative change", () => {
    expect(pctChange(250, 200)).toBeCloseTo(-20, 10);
  });
  test("null propagates", () => {
    expect(pctChange(null, 250)).toBeNull();
    expect(pctChange(200, undefined)).toBeNull();
  });
  test("start ≤ 0 → null (undefined change from zero)", () => {
    expect(pctChange(0, 250)).toBeNull();
    expect(pctChange(-5, 250)).toBeNull();
  });
});

describe("geoMeanPct", () => {
  test("equal rates return that rate", () => {
    expect(geoMeanPct([10, 10, 10])).toBeCloseTo(10, 10);
  });
  test("compounding average < arithmetic average", () => {
    const g = geoMeanPct([10, 21]) as number;
    expect(g).toBeCloseTo(15.368973, 4);
    expect(g).toBeLessThan(15.5);
  });
  test("nulls are skipped, not zeroed", () => {
    expect(geoMeanPct([10, null, 10])).toBeCloseTo(10, 10);
  });
  test("a −100% (total wipe-out) breaks the chain → null", () => {
    expect(geoMeanPct([10, -100])).toBeNull();
  });
  test("empty → null", () => {
    expect(geoMeanPct([])).toBeNull();
  });
});

describe("percentile", () => {
  test("p50 of odd set = median", () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
  });
  test("p50 of even set = mean of middles", () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
  });
  test("linear interpolation between ranks", () => {
    expect(percentile([10, 20, 30], 90)).toBe(28);
    expect(percentile([10, 20, 30], 10)).toBe(12);
  });
  test("p clamps into [0, 100]", () => {
    expect(percentile([10, 20, 30], 500)).toBe(30);
    expect(percentile([10, 20, 30], -10)).toBe(10);
  });
  test("nulls skipped; empty → null; single value → itself", () => {
    expect(percentile([null, 7, undefined], 50)).toBe(7);
    expect(percentile([], 50)).toBeNull();
    expect(percentile([42], 90)).toBe(42);
  });
});

describe("zscore", () => {
  test("(30 − 20) / 5 = 2", () => {
    expect(zscore(30, 20, 5)).toBe(2);
  });
  test("below the mean is negative", () => {
    expect(zscore(10, 20, 5)).toBe(-2);
  });
  test("σ = 0 (no dispersion) → null", () => {
    expect(zscore(30, 20, 0)).toBeNull();
  });
  test("null inputs propagate", () => {
    expect(zscore(null, 20, 5)).toBeNull();
    expect(zscore(30, null, 5)).toBeNull();
    expect(zscore(30, 20, null)).toBeNull();
  });
});

import {
  sampleStdev,
  variance,
  covariance,
  correlation,
  beta,
  logReturns,
  annualizedVolPct,
  maxDrawdownPct,
  sma,
  ema,
  rsi,
  linregTrend,
  rangePositionPct,
  sharpe,
  downsideDeviation,
  sortino,
  xirr,
  sipFutureValue,
  sipForGoal,
  doublingTimeYears,
  realReturnPct,
  mathSelfTest,
} from "../../src/lib/engine/math";

import {
  treynorRatio,
  calmarRatio,
  jensenAlpha,
  trackingError,
  informationRatio,
  historicalVaRPct,
  cvarPct,
  omegaRatio,
  ulcerIndex,
  skewness,
  excessKurtosis,
  macd,
  bollingerBands,
  atr,
  stochasticPctK,
  rocPct,
  ewmaVolPct,
  timeWeightedReturn,
} from "../../src/lib/engine/math";

describe("sampleStdev (n−1)", () => {
  test("s [1,2,3,4] = √(5/3) ≈ 1.29099", () => {
    expect(sampleStdev([1, 2, 3, 4])).toBeCloseTo(1.2909944487, 9);
  });
  test("nulls are skipped, not zeroed", () => {

    expect(sampleStdev([1, null, 2, undefined])).toBeCloseTo(Math.sqrt(0.5), 9);
  });
  test("sample σ is larger than population σ", () => {
    expect(sampleStdev([1, 2, 3, 4])).toBeGreaterThan(1.25 ** 0.5);
  });
  test("< 2 defined points → null", () => {
    expect(sampleStdev([5])).toBeNull();
    expect(sampleStdev([null, undefined])).toBeNull();
    expect(sampleStdev([])).toBeNull();
  });
});

describe("variance (population)", () => {
  test("σ² [1,2,3,4] = 1.25", () => {
    expect(variance([1, 2, 3, 4])).toBeCloseTo(1.25, 10);
  });
  test("identical values → 0 (dispersion exists, it is zero)", () => {
    expect(variance([5, 5, 5])).toBe(0);
  });
  test("nulls skipped", () => {
    expect(variance([1, null, 2])).toBeCloseTo(0.25, 10);
  });
  test("< 2 defined points → null", () => {
    expect(variance([7])).toBeNull();
    expect(variance([null, null])).toBeNull();
  });
});

describe("covariance (pairwise-aligned, population)", () => {
  test("cov [1,2,3] vs [2,4,6] = 4/3", () => {
    expect(covariance([1, 2, 3], [2, 4, 6])).toBeCloseTo(4 / 3, 9);
  });
  test("negative co-movement gives negative covariance", () => {
    expect(covariance([1, 2, 3], [3, 2, 1])).toBeCloseTo(-2 / 3, 9);
  });
  test("pairs are dropped when EITHER side is missing (no re-pairing)", () => {

    expect(covariance([1, 2, null], [3, null, 5])).toBeNull();

    expect(covariance([1, null, 5], [3, 4, 2])).toBeCloseTo(-1, 9);
  });
  test("length mismatch zips to the shorter length", () => {
    expect(covariance([1, 2, 3], [2, 4])).toBeCloseTo(1 / 2, 9);
  });
  test("< 2 pairs → null", () => {
    expect(covariance([1, 5], [2])).toBeNull();
    expect(covariance([], [])).toBeNull();
  });
});

describe("correlation (Pearson)", () => {
  test("perfect positive → 1", () => {
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 9);
  });
  test("perfect negative → −1", () => {
    expect(correlation([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 9);
  });
  test("orthogonal deviations → exactly 0", () => {

    expect(correlation([1, 2, 3, 4], [1, -1, -1, 1])).toBeCloseTo(0, 9);
  });
  test("flat series (variance ≈ 0) → null — no co-movement information", () => {
    expect(correlation([1, 2, 3], [5, 5, 5])).toBeNull();
    expect(correlation([5, 5, 5], [1, 2, 3])).toBeNull();
  });
  test("< 3 pairs → null", () => {
    expect(correlation([1, 2], [2, 4])).toBeNull();
  });
  test("nulls drop pairs, never bridge them", () => {

    expect(correlation([1, 2, null, 3, 4], [2, null, 9, 6, 8])).toBeCloseTo(1, 9);
  });
});

describe("beta (cov(xs, mkt)/var(mkt))", () => {
  test("beta [2,4,6,8] vs [1,2,3,4] = 2 (stock moves twice the market)", () => {
    expect(beta([2, 4, 6, 8], [1, 2, 3, 4])).toBeCloseTo(2, 9);
  });
  test("beta of the market vs itself = 1", () => {
    expect(beta([1, 2, 3, 4], [1, 2, 3, 4])).toBeCloseTo(1, 9);
  });
  test("flat market (var ≈ 0) → null", () => {
    expect(beta([2, 4, 6, 8], [5, 5, 5, 5])).toBeNull();
  });
  test("pairwise alignment: missing index drops the pair", () => {

    expect(beta([2, null, null, 8], [1, 3, 3, 4])).toBeCloseTo(2, 9);
  });
  test("< 2 pairs → null", () => {
    expect(beta([1], [2])).toBeNull();
  });
});

describe("logReturns (consecutive defined pairs)", () => {
  test("[100, 110] → [ln(1.1)]", () => {
    const r = logReturns([100, 110]);
    expect(r).toHaveLength(1);
    expect(r[0]).toBeCloseTo(0.0953101798, 9);
  });
  test("multi-step chain", () => {
    const r = logReturns([100, 110, 121]);
    expect(r).toHaveLength(2);
    expect(r[1]).toBeCloseTo(Math.log(1.1), 9);
  });
  test("a null BREAKS the pair — skipped, not bridged", () => {
    expect(logReturns([100, null, 110])).toEqual([]);

    expect(logReturns([100, 110, null, 120])).toHaveLength(1);
  });
  test("empty / single price → [] (never null, never fabricated)", () => {
    expect(logReturns([])).toEqual([]);
    expect(logReturns([100])).toEqual([]);
    expect(logReturns([null, undefined])).toEqual([]);
  });
  test("non-positive prices break the pair (logs need positive prices)", () => {
    expect(logReturns([100, 0])).toEqual([]);
    expect(logReturns([100, -5])).toEqual([]);
  });
});

describe("annualizedVolPct", () => {
  test("σ = 0.01 daily, 252 periods → 15.8745% annualised", () => {
    expect(annualizedVolPct(0.01)).toBeCloseTo(15.8745078664, 9);
  });
  test("custom periodsPerYear (monthly σ, 12 periods)", () => {
    expect(annualizedVolPct(0.01, 12)).toBeCloseTo(3.4641016151, 9);
  });
  test("null / non-finite σ → null", () => {
    expect(annualizedVolPct(null)).toBeNull();
    expect(annualizedVolPct(undefined)).toBeNull();
    expect(annualizedVolPct(Number.NaN)).toBeNull();
    expect(annualizedVolPct(Number.POSITIVE_INFINITY)).toBeNull();
  });
  test("invalid periodsPerYear → null", () => {
    expect(annualizedVolPct(0.01, 0)).toBeNull();
    expect(annualizedVolPct(0.01, -252)).toBeNull();
  });
});

describe("maxDrawdownPct", () => {
  test("[100, 120, 60, 90] → −50 (peak 120, trough 60)", () => {
    expect(maxDrawdownPct([100, 120, 60, 90])).toBeCloseTo(-50, 9);
  });
  test("all-rising series → 0 (drawdown is never positive)", () => {
    expect(maxDrawdownPct([10, 11, 12, 13])).toBe(0);
  });
  test("nulls are skipped BEFORE pairing — the series compacts", () => {
    expect(maxDrawdownPct([100, null, 50])).toBeCloseTo(-50, 9);
  });
  test("< 2 defined prices → null", () => {
    expect(maxDrawdownPct([100])).toBeNull();
    expect(maxDrawdownPct([])).toBeNull();
    expect(maxDrawdownPct([null, null])).toBeNull();
  });
  test("drawdowns compound across multiple troughs — the WORST wins", () => {

    expect(maxDrawdownPct([100, 80, 120, 84])).toBeCloseTo(-30, 9);
  });
});

describe("sma (window over consecutive defined values)", () => {
  test("sma([1,2,3,4,5], 3) → [null, null, 2, 3, 4]", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  test("a null inside the window breaks it — never bridged", () => {
    expect(sma([1, 2, null, 3, 4], 2)).toEqual([null, 1.5, null, null, 3.5]);
  });
  test("window n = 1 is the identity (over defined values)", () => {
    expect(sma([1, 2, 3, 4, 5], 1)).toEqual([1, 2, 3, 4, 5]);
  });
  test("n ≤ 0 → all-null array of the same length", () => {
    expect(sma([1, 2, 3], 0)).toEqual([null, null, null]);
    expect(sma([1, 2, 3], -5)).toEqual([null, null, null]);
  });
  test("window longer than the series → all null", () => {
    expect(sma([1, 2, 3], 10)).toEqual([null, null, null]);
  });
});

describe("ema (α = 2/(n+1), first defined value seeds)", () => {
  test("ema([1,2,3], 2) → [1, 5/3, 23/9]", () => {
    const r = ema([1, 2, 3], 2);
    expect(r).toHaveLength(3);
    expect(r[0]).toBe(1);
    expect(r[1]).toBeCloseTo(5 / 3, 9);
    expect(r[2]).toBeCloseTo(23 / 9, 9);
  });
  test("span 3 → α = 0.5", () => {
    const r = ema([1, 2, 3], 3);
    expect(r[1]).toBeCloseTo(1.5, 9);
    expect(r[2]).toBeCloseTo(2.25, 9);
  });
  test("null entries pause the series — output null there", () => {
    expect(ema([1, null, 3], 2)[1]).toBeNull();
    expect(ema([null, 2, 4], 2)[0]).toBeNull();
  });
  test("state persists across a pause — the series is never re-seeded", () => {

    expect(ema([1, null, 3], 2)[2]).toBeCloseTo(7 / 3, 9);

    expect(ema([null, 2, 4], 2)[2]).toBeCloseTo(10 / 3, 9);
  });
  test("n ≤ 0 → all-null array", () => {
    expect(ema([1, 2, 3], 0)).toEqual([null, null, null]);
    expect(ema([1, 2, 3], -2)).toEqual([null, null, null]);
  });
});

describe("rsi (Wilder)", () => {
  test("15 rising prices [1..15], default period 14 → RSI 100 (avgLoss ≈ 0)", () => {
    expect(rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])).toBeCloseTo(100, 9);
  });
  test("strictly alternating 1,2,1,2… → gains = losses → RSI exactly 50", () => {
    expect(rsi([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1])).toBeCloseTo(50, 9);
  });
  test("15 falling prices → RSI 0 (avgGain = 0)", () => {
    expect(rsi([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])).toBeCloseTo(0, 9);
  });
  test("hand-computed Wilder smoothing, period 2: [10,12,11,12,14] → 92.3077", () => {

    expect(rsi([10, 12, 11, 12, 14], 2)).toBeCloseTo(92.3076923077, 9);
  });
  test("< period+1 defined prices → null", () => {
    expect(rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])).toBeNull();
    expect(rsi([], 14)).toBeNull();
  });
  test("nulls break the consecutive-pair chain (same rule as logReturns)", () => {

    const withGap: (number | null)[] = [1, 2, 3, 4, 5, 6, 7, null, 9, 10, 11, 12, 13, 14, 15];
    expect(rsi(withGap, 14)).toBeNull();
  });
  test("invalid period → null", () => {
    expect(rsi([1, 2, 3], 0)).toBeNull();
    expect(rsi([1, 2, 3], -14)).toBeNull();
  });
});

describe("linregTrend (least squares)", () => {
  test("perfect line [(0,1),(1,3),(2,5)] → slope 2, intercept 1, r² 1", () => {
    const fit = linregTrend([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]);
    expect(fit).not.toBeNull();
    expect(fit!.slope).toBeCloseTo(2, 9);
    expect(fit!.intercept).toBeCloseTo(1, 9);
    expect(fit!.r2).toBeCloseTo(1, 9);
  });
  test("noisy line [(0,1),(1,3),(2,4)] → slope 1.5, r² 27/28", () => {
    const fit = linregTrend([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 4 }]);
    expect(fit!.slope).toBeCloseTo(1.5, 9);
    expect(fit!.intercept).toBeCloseTo(7 / 6, 9);
    expect(fit!.r2).toBeCloseTo(27 / 28, 9);
  });
  test("flat y (SST ≈ 0) → r² 0 per kernel contract", () => {
    const fit = linregTrend([{ x: 0, y: 5 }, { x: 1, y: 5 }, { x: 2, y: 5 }]);
    expect(fit!.slope).toBeCloseTo(0, 9);
    expect(fit!.r2).toBe(0);
  });
  test("< 2 points → null", () => {
    expect(linregTrend([])).toBeNull();
    expect(linregTrend([{ x: 1, y: 2 }])).toBeNull();
  });
  test("all x identical → null (slope undefined)", () => {
    expect(linregTrend([{ x: 2, y: 1 }, { x: 2, y: 3 }])).toBeNull();
  });
  test("non-finite points are dropped before fitting", () => {
    const fit = linregTrend([{ x: 0, y: 1 }, { x: Number.NaN, y: 99 }, { x: 1, y: 3 }, { x: 2, y: 5 }]);
    expect(fit!.slope).toBeCloseTo(2, 9);
  });
});

describe("rangePositionPct", () => {
  test("150 in [100, 200] → 50", () => {
    expect(rangePositionPct(150, 100, 200)).toBe(50);
  });
  test("clamps to [0, 100] beyond the range", () => {
    expect(rangePositionPct(250, 100, 200)).toBe(100);
    expect(rangePositionPct(50, 100, 200)).toBe(0);
  });
  test("null / non-finite inputs → null", () => {
    expect(rangePositionPct(null, 100, 200)).toBeNull();
    expect(rangePositionPct(150, null, 200)).toBeNull();
    expect(rangePositionPct(150, 100, null)).toBeNull();
    expect(rangePositionPct(Number.NaN, 100, 200)).toBeNull();
  });
  test("degenerate range high ≤ low → null", () => {
    expect(rangePositionPct(150, 200, 100)).toBeNull();
    expect(rangePositionPct(150, 100, 100)).toBeNull();
  });
});

describe("sharpe (annualised, per-period percents)", () => {
  test("mean 1%, rf 0%, σ 2% → (0.5)×√252 ≈ 7.9373", () => {
    expect(sharpe(1, 0, 2)).toBeCloseTo(7.9372539332, 9);
  });
  test("risk-free rate subtracts from the mean", () => {
    expect(sharpe(1, 0.5, 2)).toBeCloseTo(0.25 * Math.sqrt(252), 9);
  });
  test("custom periodsPerYear", () => {
    expect(sharpe(1, 0, 2, 12)).toBeCloseTo(Math.sqrt(3), 9);
  });
  test("σ ≈ 0 → null (risk-free ratio undefined)", () => {
    expect(sharpe(1, 0, 0)).toBeNull();
  });
  test("null inputs → null", () => {
    expect(sharpe(null, 0, 2)).toBeNull();
    expect(sharpe(1, null, 2)).toBeNull();
    expect(sharpe(1, 0, null)).toBeNull();
  });
});

describe("downsideDeviation (target LPM₂: √E[min(r − target, 0)²])", () => {
  test("[5, −3, 4, −2] vs 0 → √3.25 ≈ 1.80278", () => {
    expect(downsideDeviation([5, -3, 4, -2])).toBeCloseTo(1.8027756377, 9);
  });
  test("divides by ALL periods, not just downside periods", () => {

    expect(downsideDeviation([5, -3, 4, -2], 1)).toBeCloseTo(2.5, 9);
  });
  test("regression: LPM₂, never mean-subtracted σ (old bug understated risk ~28%)", () => {

    expect(downsideDeviation([5, -3, 4, -2])).not.toBeCloseTo(1.2990381057, 6);
  });
  test("all-positive returns → 0 (shortfalls all zero)", () => {
    expect(downsideDeviation([1, 2, 3])).toBe(0);
  });
  test("nulls skipped; < 2 defined returns → null", () => {
    expect(downsideDeviation([5, null, -3, 4, undefined, -2])).toBeCloseTo(1.8027756377, 9);
    expect(downsideDeviation([7])).toBeNull();
    expect(downsideDeviation([])).toBeNull();
  });
});

describe("sortino (annualised)", () => {
  test("mean 1%, rf 0%, σ↓ 1.299, 252 → ≈ 12.2202", () => {
    expect(sortino(1, 0, Math.sqrt(1.6875))).toBeCloseTo(12.2202018532, 9);
  });
  test("risk-free subtracts; custom periods honoured", () => {
    expect(sortino(1, 1, 2)).toBeCloseTo(0, 9);
    expect(sortino(1, 0, 2, 12)).toBeCloseTo(Math.sqrt(3), 9);
  });
  test("σ↓ ≈ 0 → null", () => {
    expect(sortino(1, 0, 0)).toBeNull();
  });
  test("null inputs → null", () => {
    expect(sortino(null, 0, 2)).toBeNull();
    expect(sortino(1, null, 2)).toBeNull();
    expect(sortino(1, 0, null)).toBeNull();
  });
});

describe("xirr (money-weighted annual return)", () => {
  test("−100 on 2024-01-01, +110 on 2025-01-01 → ≈ 9.9714%/yr (366 days, actual/365)", () => {
    const r = xirr([{ dateKey: "2024-01-01", amount: -100 }, { dateKey: "2025-01-01", amount: 110 }]);
    expect(r).not.toBeNull();
    expect(r!).toBeCloseTo(9.9713585934, 6);
  });
  test("the returned rate actually zeroes the NPV", () => {
    const flows = [
      { dateKey: "2024-01-01", amount: -1000 },
      { dateKey: "2024-07-01", amount: -1000 },
      { dateKey: "2025-01-01", amount: 2100 },
    ];
    const r = xirr(flows)!;
    const t0 = Date.parse("2024-01-01T00:00:00Z");
    const npv = flows.reduce(
      (s, f) => s + f.amount / Math.pow(1 + r / 100, (Date.parse(`${f.dateKey}T00:00:00Z`) - t0) / (365 * 86400000)),
      0
    );
    expect(Math.abs(npv)).toBeLessThan(1e-7 * 3100);
  });
  test("multiple outflows and inflows (classic SIP-style XIRR)", () => {
    const r = xirr([
      { dateKey: "2020-01-01", amount: -100000 },
      { dateKey: "2021-01-01", amount: -100000 },
      { dateKey: "2022-01-01", amount: 250000 },
    ]);
    expect(r).not.toBeNull();
    expect(r!).toBeGreaterThan(10);
    expect(r!).toBeLessThan(30);
  });
  test("needs ≥ 1 outflow AND ≥ 1 inflow → else null", () => {
    expect(xirr([{ dateKey: "2024-01-01", amount: 100 }, { dateKey: "2025-01-01", amount: 110 }])).toBeNull();
    expect(xirr([{ dateKey: "2024-01-01", amount: -100 }, { dateKey: "2025-01-01", amount: -110 }])).toBeNull();
    expect(xirr([])).toBeNull();
  });
  test("all flows on one date → null (no time span, no annual rate)", () => {
    expect(xirr([{ dateKey: "2024-01-01", amount: -100 }, { dateKey: "2024-01-01", amount: 110 }])).toBeNull();
  });
  test("junk flows (bad date, NaN, zero amount) are skipped", () => {
    const r = xirr([
      { dateKey: "not-a-date", amount: -500 },
      { dateKey: "2024-01-01", amount: Number.NaN },
      { dateKey: "2024-01-01", amount: 0 },
      { dateKey: "2024-01-01", amount: -100 },
      { dateKey: "2025-01-01", amount: 110 },
    ]);
    expect(r).toBeCloseTo(9.9713585934, 6);
  });
  test("deterministic: the guess never changes the answer", () => {
    const flows = [{ dateKey: "2024-01-01", amount: -100 }, { dateKey: "2025-01-01", amount: 110 }];
    const a = xirr(flows);
    const b = xirr(flows, 0.9);
    const c = xirr(flows, -0.5);
    expect(b).toBeCloseTo(a!, 6);
    expect(c).toBeCloseTo(a!, 6);
  });
});

describe("sipFutureValue (annuity-due, monthly compounding)", () => {
  test("₹10,000/mo, 12% p.a., 1y → ₹128,093.28", () => {
    expect(sipFutureValue(10000, 12, 1)).toBeCloseTo(128093.2804332894, 4);
  });
  test("0% rate → plain sum of deposits", () => {
    expect(sipFutureValue(10000, 0, 1)).toBeCloseTo(120000, 6);
    expect(sipFutureValue(10000, 0, 5)).toBeCloseTo(600000, 6);
  });
  test("annual step-up lifts the second year only", () => {

    expect(sipFutureValue(10000, 12, 1, 10)).toBeCloseTo(sipFutureValue(10000, 12, 1)!, 6);

    expect(sipFutureValue(10000, 12, 2, 10)).toBeCloseTo(285241.3230605625, 3);

    expect(sipFutureValue(10000, 12, 2, 10)!).toBeGreaterThan(sipFutureValue(10000, 12, 2)!);
  });
  test("monthly ≤ 0 / years ≤ 0 / rate ≤ −100 → null", () => {
    expect(sipFutureValue(0, 12, 1)).toBeNull();
    expect(sipFutureValue(-100, 12, 1)).toBeNull();
    expect(sipFutureValue(10000, 12, 0)).toBeNull();
    expect(sipFutureValue(10000, 12, -2)).toBeNull();
    expect(sipFutureValue(10000, -100, 1)).toBeNull();
    expect(sipFutureValue(10000, -150, 1)).toBeNull();
  });
  test("non-finite inputs → null", () => {
    expect(sipFutureValue(Number.NaN, 12, 1)).toBeNull();
    expect(sipFutureValue(10000, Number.POSITIVE_INFINITY, 1)).toBeNull();
    expect(sipFutureValue(10000, 12, Number.NaN)).toBeNull();
  });
});

describe("sipForGoal (constant monthly for a target corpus)", () => {
  test("₹10,00,000 at 0% over 5y → ₹16,666.67/month", () => {
    expect(sipForGoal(1000000, 0, 5)).toBeCloseTo(1000000 / 60, 6);
  });
  test("is the exact inverse of sipFutureValue", () => {
    const fv = sipFutureValue(10000, 12, 1)!;
    expect(sipForGoal(fv, 12, 1)).toBeCloseTo(10000, 6);
    const fv5 = sipFutureValue(5000, 15, 5)!;
    expect(sipForGoal(fv5, 15, 5)).toBeCloseTo(5000, 6);
  });
  test("higher rate needs a smaller monthly amount", () => {
    expect(sipForGoal(1000000, 12, 5)!).toBeLessThan(sipForGoal(1000000, 0, 5)!);
  });
  test("target ≤ 0 / years ≤ 0 / rate ≤ −100 → null", () => {
    expect(sipForGoal(0, 12, 5)).toBeNull();
    expect(sipForGoal(-100, 12, 5)).toBeNull();
    expect(sipForGoal(1000000, 12, 0)).toBeNull();
    expect(sipForGoal(1000000, 12, -5)).toBeNull();
    expect(sipForGoal(1000000, -100, 5)).toBeNull();
  });
});

describe("doublingTimeYears", () => {
  test("10% → ln2/ln1.1 ≈ 7.2725", () => {
    expect(doublingTimeYears(10)).toBeCloseTo(7.2725408973, 9);
  });
  test("100% doubles in exactly 1 year", () => {
    expect(doublingTimeYears(100)).toBeCloseTo(1, 9);
  });
  test("the rule of 72 is an approximation, this is exact", () => {
    expect(doublingTimeYears(6)).toBeCloseTo(11.8956610459, 9);
  });
  test("rate ≤ 0 / null / non-finite → null", () => {
    expect(doublingTimeYears(0)).toBeNull();
    expect(doublingTimeYears(-10)).toBeNull();
    expect(doublingTimeYears(null)).toBeNull();
    expect(doublingTimeYears(undefined)).toBeNull();
    expect(doublingTimeYears(Number.NaN)).toBeNull();
  });
});

describe("realReturnPct", () => {
  test("10% nominal, 5% inflation → ≈ 4.7619%", () => {
    expect(realReturnPct(10, 5)).toBeCloseTo(4.7619047619, 9);
  });
  test("inflation equal to nominal → 0", () => {
    expect(realReturnPct(10, 10)).toBeCloseTo(0, 9);
  });
  test("high inflation can make the real return negative", () => {
    expect(realReturnPct(5, 10)).toBeCloseTo(-4.5454545455, 9);
  });
  test("null / non-finite → null", () => {
    expect(realReturnPct(null, 5)).toBeNull();
    expect(realReturnPct(10, undefined)).toBeNull();
    expect(realReturnPct(Number.NaN, 5)).toBeNull();
  });
  test("either input ≤ −100 → null (wipes out the base)", () => {
    expect(realReturnPct(-100, 5)).toBeNull();
    expect(realReturnPct(10, -100)).toBeNull();
  });
});

describe("treynorRatio ((R − rf)/β, systematic risk)", () => {
  test("(18% − 7%)/1.2 = 9.1667", () => {
    expect(treynorRatio(18, 1.2)).toBeCloseTo(9.166666666666668, 12);
  });
  test("custom risk-free: (18% − 5%)/1.5 = 8.6667", () => {
    expect(treynorRatio(18, 1.5, 5)).toBeCloseTo(8.666666666666666, 12);
  });
  test("β = 1 → the plain excess return", () => {
    expect(treynorRatio(12, 1, 7)).toBe(5);
  });
  test("β ≤ 0 / |β| < 1e-9 / missing → null (undefined slope)", () => {
    expect(treynorRatio(18, 0)).toBeNull();
    expect(treynorRatio(18, -1.2)).toBeNull();
    expect(treynorRatio(18, 1e-12)).toBeNull();
    expect(treynorRatio(null, 1.2)).toBeNull();
    expect(treynorRatio(Number.NaN, 1.2)).toBeNull();
  });
});

describe("calmarRatio (return / |max drawdown|)", () => {
  test("24% over a −12% drawdown → 2", () => {
    expect(calmarRatio(24, -12)).toBe(2);
  });
  test("either sign convention: a +12 DD input behaves the same (abs, documented)", () => {
    expect(calmarRatio(24, 12)).toBe(2);
  });
  test("18% over −36% → 0.5", () => {
    expect(calmarRatio(18, -36)).toBe(0.5);
  });
  test("DD 0 / ~0 / missing → null (undefined, never Infinity)", () => {
    expect(calmarRatio(24, 0)).toBeNull();
    expect(calmarRatio(24, 1e-12)).toBeNull();
    expect(calmarRatio(24, null)).toBeNull();
    expect(calmarRatio(null, -12)).toBeNull();
  });
});

describe("jensenAlpha (return above the CAPM line)", () => {
  test("15% portfolio, β 1.1, market 12%, rf 7% → +2.5", () => {
    expect(jensenAlpha(15, 1.1, 12)).toBeCloseTo(2.5, 12);
  });
  test("underperforming the line → negative alpha", () => {
    expect(jensenAlpha(8, 0.8, 12)).toBe(-3);
  });
  test("a portfolio exactly on the line → 0", () => {
    expect(jensenAlpha(12.5, 1.1, 12)).toBeCloseTo(0, 12);
  });
  test("any missing input → null", () => {
    expect(jensenAlpha(null, 1.1, 12)).toBeNull();
    expect(jensenAlpha(15, null, 12)).toBeNull();
    expect(jensenAlpha(15, 1.1, null)).toBeNull();
  });
});

describe("trackingError (sample σ of aligned active returns)", () => {
  test("diffs [1, 2, 1, 3] → σ(n−1) = 0.9574271078", () => {
    expect(trackingError([1, 2, 1, 3], [0, 0, 0, 0])).toBeCloseTo(0.9574271077563381, 12);
  });
  test("pairwise-drop: a null on EITHER side drops the index — never re-paired", () => {

    expect(trackingError([1, 2, null, 1, 3], [0, 0, 5, 0, 0])).toBeCloseTo(0.9574271077563381, 12);
  });
  test("identical series → 0", () => {
    expect(trackingError([3, 4, 5], [3, 4, 5])).toBe(0);
  });
  test("percent-in, percent-out: diffs [1, 2] → √0.5", () => {
    expect(trackingError([11, 12], [10, 10])).toBeCloseTo(Math.sqrt(0.5), 12);
  });
  test("< 2 aligned pairs → null (length mismatch keeps only the overlap)", () => {
    expect(trackingError([1, 2], [1])).toBeNull();
    expect(trackingError([1, null], [2, 3])).toBeNull();
    expect(trackingError([], [])).toBeNull();
  });
});

describe("informationRatio (active return / tracking error)", () => {
  test("(14% − 10%)/2 = 2", () => {
    expect(informationRatio(14, 10, 2)).toBe(2);
  });
  test("negative active return → negative IR", () => {
    expect(informationRatio(8, 10, 2)).toBe(-1);
  });
  test("TE 0 / ~0 / missing → null (ratio undefined)", () => {
    expect(informationRatio(14, 10, 0)).toBeNull();
    expect(informationRatio(14, 10, 1e-12)).toBeNull();
    expect(informationRatio(14, 10, null)).toBeNull();
    expect(informationRatio(null, 10, 2)).toBeNull();
    expect(informationRatio(14, null, 2)).toBeNull();
  });
});

describe("historicalVaRPct (historical percentile, loss number)", () => {
  const rets = [1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5];
  test("95% confidence → the 5th percentile = −2.775 (linear interpolation)", () => {
    expect(historicalVaRPct(rets)).toBeCloseTo(-2.775, 12);
  });
  test("90% confidence → the 10th percentile = −2.55", () => {
    expect(historicalVaRPct(rets, 90)).toBeCloseTo(-2.55, 12);
  });
  test("minimum sample: 5 returns, 95% → rank 0.2 interpolates to −4.8", () => {
    expect(historicalVaRPct([-5, -4, -3, -2, -1])).toBeCloseTo(-4.8, 12);
  });
  test("nulls are dropped before the percentile", () => {
    expect(historicalVaRPct([1, null, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5, undefined])).toBeCloseTo(-2.775, 12);
  });
  test("< 5 clean returns → null (no honest tail)", () => {
    expect(historicalVaRPct([1, 2, 3, 4])).toBeNull();
    expect(historicalVaRPct([])).toBeNull();
  });
  test("confidence outside [1, 99] → null", () => {
    expect(historicalVaRPct(rets, 0)).toBeNull();
    expect(historicalVaRPct(rets, 0.5)).toBeNull();
    expect(historicalVaRPct(rets, 100)).toBeNull();
    expect(historicalVaRPct(rets, Number.NaN)).toBeNull();
  });
});

describe("cvarPct (expected shortfall: tail mean)", () => {
  const rets = [1, -2, 0.5, -1, 2, -3, 0.8, -0.5, 1.5, -2.5];
  test("95%: tail [−3] → −3", () => {
    expect(cvarPct(rets)).toBeCloseTo(-3, 12);
  });
  test("70%: VaR = −1.3, tail [−3, −2.5, −2] → mean −2.5", () => {
    expect(cvarPct(rets, 70)).toBeCloseTo(-2.5, 12);
  });
  test("tail consistency: CVaR ≤ VaR at the same confidence", () => {
    expect(cvarPct(rets, 70)!).toBeLessThanOrEqual(historicalVaRPct(rets, 70)!);
    expect(cvarPct(rets)!).toBeLessThanOrEqual(historicalVaRPct(rets)!);
  });
  test("same honesty rules as VaR", () => {
    expect(cvarPct([1, 2, 3, 4])).toBeNull();
    expect(cvarPct(rets, 100)).toBeNull();
    expect(cvarPct([])).toBeNull();
  });
});

describe("omegaRatio (gains vs losses above a threshold)", () => {
  test("[1, 2, −1, 3, −2] at 0% → 6/3 = 2", () => {
    expect(omegaRatio([1, 2, -1, 3, -2])).toBe(2);
  });
  test("threshold 1% → 3/5 = 0.6", () => {
    expect(omegaRatio([1, 2, -1, 3, -2], 1)).toBeCloseTo(0.6, 12);
  });
  test("threshold −1% → 9/1 = 9", () => {
    expect(omegaRatio([1, 2, -1, 3, -2], -1)).toBe(9);
  });
  test("balanced gains and losses → 1; all-losses → 0 (defined, not null)", () => {
    expect(omegaRatio([1, -1, 2, -2])).toBe(1);
    expect(omegaRatio([-1, -2])).toBe(0);
  });
  test("nulls are skipped, not zeroed", () => {
    expect(omegaRatio([1, null, -1])).toBe(1);
  });
  test("all gains → unbounded → honest null (never +Infinity)", () => {
    expect(omegaRatio([1, 2, 3])).toBeNull();
  });
  test("both sums 0 (pinned at the threshold) → null; single return → null", () => {
    expect(omegaRatio([0, 0])).toBeNull();
    expect(omegaRatio([5])).toBeNull();
  });
});

describe("ulcerIndex (root-mean-square of drawdowns)", () => {
  test("[100, 110, 99, 105, 90] → √(mean dd²) = 9.4998912564", () => {
    expect(ulcerIndex([100, 110, 99, 105, 90])).toBeCloseTo(9.4998912564459, 9);
  });
  test("all-rising series → 0 (defined, not null)", () => {
    expect(ulcerIndex([10, 11, 12, 13])).toBe(0);
  });
  test("nulls AND non-positive prices are dropped before pairing", () => {
    expect(ulcerIndex([100, null, 110, 99, 0, 105, 90])).toBeCloseTo(9.4998912564459, 9);
  });
  test("< 2 valid prices → null", () => {
    expect(ulcerIndex([100])).toBeNull();
    expect(ulcerIndex([null, null])).toBeNull();
  });
});

describe("skewness (sample, n−1 stdev)", () => {
  test("[2, 2, 3, 5] → √2 ≈ 1.4142", () => {
    expect(skewness([2, 2, 3, 5])).toBeCloseTo(Math.sqrt(2), 10);
  });
  test("symmetric sample → 0", () => {
    expect(skewness([1, 2, 3, 4, 5])).toBe(0);
  });
  test("mirror symmetry: skew(−x) = −skew(x)", () => {
    expect(skewness([-2, -2, -3, -5])).toBeCloseTo(-Math.sqrt(2), 10);
  });
  test("n < 3 → null; zero dispersion → null (symmetric-degenerate, honest)", () => {
    expect(skewness([1, 2])).toBeNull();
    expect(skewness([5, 5, 5])).toBeNull();
    expect(skewness([null, 1, 2])).toBeNull();
  });
});

describe("excessKurtosis (sample, 0 = normal)", () => {
  test("[2, 2, 3, 5] → 1.5", () => {
    expect(excessKurtosis([2, 2, 3, 5])).toBeCloseTo(1.5, 10);
  });
  test("[1, 2, 3, 4, 5] → −1.2 (light tails)", () => {
    expect(excessKurtosis([1, 2, 3, 4, 5])).toBeCloseTo(-1.2, 10);
  });
  test("n < 4 → null; zero dispersion → null", () => {
    expect(excessKurtosis([2, 2, 3])).toBeNull();
    expect(excessKurtosis([5, 5, 5, 5])).toBeNull();
  });
});

describe("macd (ema(fast) − ema(slow), signal = ema of macd)", () => {
  test("small case: prices 10..15, fast 2, slow 3, signal 2 (exact fractions 3661/7776, 5255/11664, 473/23328)", () => {
    const m = macd([10, 11, 12, 13, 14, 15], 2, 3, 2)!;
    expect(m.macd).toBeCloseTo(0.47080761316872427, 12);
    expect(m.signal).toBeCloseTo(0.4505315500685871, 12);
    expect(m.histogram).toBeCloseTo(0.020276063100137173, 12);
    expect(m.histogram).toBeCloseTo(m.macd! - m.signal!, 12);
  });
  test("default 12/26/9 over a 40-bar series (independently re-derived)", () => {
    const prices = [
      92, 101, 110, 119, 128, 117, 126, 135, 144, 153, 142, 151, 160, 169, 178, 167, 176, 185,
      194, 203, 192, 201, 210, 219, 228, 217, 226, 235, 244, 253, 242, 251, 260, 269, 278, 267,
      276, 285, 294, 303,
    ];
    const m = macd(prices)!;
    expect(m.macd).toBeCloseTo(33.024894790768144, 9);
    expect(m.signal).toBeCloseTo(31.216594100345745, 9);
    expect(m.histogram).toBeCloseTo(1.8083006904223993, 9);
    expect(m.histogram).toBeCloseTo(m.macd! - m.signal!, 9);
  });
  test("< slow + signal valid prices → null object (34 bars < 35; 3 bars < 5)", () => {
    const short = [
      92, 101, 110, 119, 128, 117, 126, 135, 144, 153, 142, 151, 160, 169, 178, 167, 176, 185,
      194, 203, 192, 201, 210, 219, 228, 217, 226, 235, 244, 253, 242, 251, 260, 269,
    ];
    expect(macd(short)).toBeNull();
    expect(macd([10, 11, 12], 2, 3, 2)).toBeNull();
  });
  test("null-pause: a trailing null price → last macd/signal/histogram null, object NOT null", () => {

    const m = macd([10, 11, null, 13, 14, 15, null], 2, 3, 2)!;
    expect(m).toEqual({ macd: null, signal: null, histogram: null });
  });
  test("invalid periods → null object", () => {
    expect(macd([10, 11, 12, 13, 14, 15], 0, 3, 2)).toBeNull();
    expect(macd([10, 11, 12, 13, 14, 15], 2, -1, 2)).toBeNull();
    expect(macd([10, 11, 12, 13, 14, 15], 2, 3, Number.NaN)).toBeNull();
  });
});

describe("bollingerBands (SMA ± k·σ, population)", () => {
  test("[10..100 step 10], n 5, k 2 → mid 80, bands 80 ± 2√200", () => {
    const b = bollingerBands([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5, 2)!;
    expect(b.mid).toBe(80);
    expect(b.upper).toBeCloseTo(108.2842712474619, 10);
    expect(b.lower).toBeCloseTo(51.7157287525381, 10);
  });
  test("σ is the POPULATION stdev (√200), not the sample (√250)", () => {
    const b = bollingerBands([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5, 2)!;
    expect(b.upper! - b.mid!).toBeCloseTo(2 * Math.sqrt(200), 12);
    expect(b.upper! - b.mid!).not.toBeCloseTo(2 * Math.sqrt(250), 6);
  });
  test("uses the LAST n valid closes (nulls compacted)", () => {
    const b = bollingerBands([10, null, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5)!;
    expect(b.mid).toBe(80);
  });
  test("flat window → σ = 0 is defined: all three bands equal", () => {
    const b = bollingerBands([10, 10, 10, 10], 4)!;
    expect(b.upper).toBe(10);
    expect(b.mid).toBe(10);
    expect(b.lower).toBe(10);
  });
  test("k scales the band width (k 1 → 80 + √200)", () => {
    const b = bollingerBands([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5, 1)!;
    expect(b.upper).toBeCloseTo(94.14213562373095, 10);
  });
  test("< n valid prices / n < 2 / non-finite k → null", () => {
    expect(bollingerBands([10, 20, 30], 5)).toBeNull();
    expect(bollingerBands([10, 20, 30], 1)).toBeNull();
    expect(bollingerBands([10, 20, 30], 2, Number.NaN)).toBeNull();
  });
});

describe("atr (close-TR, Wilder RMA)", () => {
  test("[10, 12, 11, 13, 12, 14] n 3 → seed 5/3, two RMA steps = 44/27", () => {
    expect(atr([10, 12, 11, 13, 12, 14], 3)).toBeCloseTo(44 / 27, 12);
  });
  test("[5, 7, 6, 8, 7] n 2 → 1.375", () => {
    expect(atr([5, 7, 6, 8, 7], 2)).toBe(1.375);
  });
  test("seed-only case: exactly n+1 closes → the mean of the n TRs = 5/3", () => {
    expect(atr([10, 12, 11, 13], 3)).toBeCloseTo(5 / 3, 12);
  });
  test("nulls compact before the TR pairing", () => {
    expect(atr([10, null, 12, 11, 13, 12, 14], 3)).toBeCloseTo(44 / 27, 12);
  });
  test("< n+1 valid closes / n < 1 → null", () => {
    expect(atr([10, 12, 11], 3)).toBeNull();
    expect(atr([10, 12], 0)).toBeNull();
  });
});

describe("stochasticPctK (close-window %K)", () => {
  test("[10, 20, 30, 25] n 3 → (25 − 20)/(30 − 20) = 50", () => {
    expect(stochasticPctK([10, 20, 30, 25], 3)).toBe(50);
  });
  test("closing at the window high → 100", () => {
    expect(stochasticPctK([10, 12, 14, 11, 13, 15], 4)).toBe(100);
  });
  test("near the low: [10, 20, 30, 22] n 3 → 20", () => {
    expect(stochasticPctK([10, 20, 30, 22], 3)).toBe(20);
  });
  test("uses the last n VALID closes", () => {
    expect(stochasticPctK([10, null, 20, 30, 25], 3)).toBe(50);
  });
  test("flat window (range 0) → null (undefined, honest)", () => {
    expect(stochasticPctK([10, 10, 10, 10], 4)).toBeNull();
  });
  test("< n valid closes / n < 1 → null", () => {
    expect(stochasticPctK([10, 20], 3)).toBeNull();
    expect(stochasticPctK([10, 20], 0)).toBeNull();
  });
});

describe("rocPct (rate of change over the compacted series)", () => {
  test("[100, 110, null, 121, 133.1] n 2 → 133.1/110 = 21% (the gap is not a bar)", () => {
    expect(rocPct([100, 110, null, 121, 133.1], 2)).toBeCloseTo(21, 10);
  });
  test("n 1 → 133.1/121 = 10%", () => {
    expect(rocPct([100, 110, null, 121, 133.1], 1)).toBeCloseTo(10, 10);
  });
  test("decline: [120, 100] n 1 → −16.67%", () => {
    expect(rocPct([120, 100], 1)).toBeCloseTo(-16.666666666666664, 10);
  });
  test("< n+1 valid prices / n < 1 / base ≤ 0 → null", () => {
    expect(rocPct([100, 110, 121], 3)).toBeNull();
    expect(rocPct([100, 110], 0)).toBeNull();
    expect(rocPct([0, 10], 1)).toBeNull();
  });
});

describe("ewmaVolPct (RiskMetrics EWMA, annualised %)", () => {
  test("returns [0.01, 0.02], λ 0.94 → 17.2441% annualised", () => {
    expect(ewmaVolPct([0.01, 0.02])).toBeCloseTo(17.2441294358399, 9);
  });
  test("three returns [0.01, −0.02, 0.015] → 17.7070%", () => {
    expect(ewmaVolPct([0.01, -0.02, 0.015])).toBeCloseTo(17.707015558811708, 9);
  });
  test("constant returns agree with annualizedVolPct (σ² stays r²)", () => {
    expect(ewmaVolPct([0.01, 0.01, 0.01])).toBeCloseTo(15.874507866387544, 9);
  });
  test("custom λ 0.9 → 18.0997%", () => {
    expect(ewmaVolPct([0.01, 0.02], 0.9)).toBeCloseTo(18.099723754798028, 9);
  });
  test("λ outside (0, 1) → null; < 2 clean returns → null", () => {
    expect(ewmaVolPct([0.01, 0.02], 0)).toBeNull();
    expect(ewmaVolPct([0.01, 0.02], 1)).toBeNull();
    expect(ewmaVolPct([0.01, 0.02], 1.5)).toBeNull();
    expect(ewmaVolPct([0.01, 0.02], -0.1)).toBeNull();
    expect(ewmaVolPct([0.01])).toBeNull();
    expect(ewmaVolPct([null, 0.01])).toBeNull();
  });
});

describe("timeWeightedReturn (chained sub-periods, nulls skipped)", () => {
  test("[10, −5, 20] → 1.1 × 0.95 × 1.2 = 1.254 → 25.4%", () => {
    expect(timeWeightedReturn([10, -5, 20])).toBeCloseTo(25.4, 10);
  });
  test("single sub-period → itself", () => {
    expect(timeWeightedReturn([10])).toBeCloseTo(10, 10);
  });
  test("missing entries are skipped, NOT treated as 0", () => {
    expect(timeWeightedReturn([10, null, -5])).toBeCloseTo(4.5, 10);
  });
  test("a −100% sub-period wipes the chain to an honest −100", () => {
    expect(timeWeightedReturn([-100, 50])).toBe(-100);
  });
  test("zero clean entries → null", () => {
    expect(timeWeightedReturn([])).toBeNull();
    expect(timeWeightedReturn([null, undefined])).toBeNull();
  });
});

describe("mathSelfTest (runtime self-audit)", () => {
  const r = mathSelfTest();
  test("every known-answer vector passes", () => {
    expect(r.failed).toBe(0);
    expect(r.allPass).toBe(true);
  });
  test("covers the whole kernel (≥ 120 formula checks after the v4.3 expansion)", () => {
    expect(r.formulas).toBeGreaterThanOrEqual(120);
    expect(r.formulas).toBe(r.checks.length);
  });
  test("every v4.2 formula has at least one known-answer check in the audit", () => {
    const audited = new Set(r.checks.map((c) => c.fn));
    for (const fn of [
      "sampleStdev", "variance", "covariance", "correlation", "beta", "logReturns",
      "annualizedVolPct", "maxDrawdownPct", "sma", "ema", "rsi", "linregTrend",
      "rangePositionPct", "sharpe", "downsideDeviation", "sortino", "xirr",
      "sipFutureValue", "sipForGoal", "doublingTimeYears", "realReturnPct",
    ]) {
      expect(audited.has(fn)).toBe(true);
    }
  });
  test("every v4.3 formula has at least one known-answer check in the audit", () => {
    const audited = new Set(r.checks.map((c) => c.fn));
    for (const fn of [
      "treynorRatio", "calmarRatio", "jensenAlpha", "trackingError", "informationRatio",
      "historicalVaRPct", "cvarPct", "omegaRatio", "ulcerIndex", "skewness",
      "excessKurtosis", "macd", "bollingerBands", "atr", "stochasticPctK",
      "rocPct", "ewmaVolPct", "timeWeightedReturn",
    ]) {
      expect(audited.has(fn)).toBe(true);
    }
  });
  test("deterministic — same verdicts on every call", () => {
    expect(JSON.stringify(mathSelfTest())).toBe(JSON.stringify(r));
  });
  test("a check carries its formula, input and both numbers", () => {
    const c = r.checks[0];
    expect(c.fn).toBe("safeDiv");
    expect(c.formula.length).toBeGreaterThan(0);
    expect(c.input.length).toBeGreaterThan(0);
    expect(c.expected).toBe(10);
    expect(c.actual).toBe(10);
    expect(c.pass).toBe(true);
  });
});

import {
  trueRange,
  atrOhlc,
  stochasticPercentD,
  adxDi,
  donchianChannel,
  keltnerChannel,
  vwapCumulative,
} from "../../src/lib/engine/math";

describe("trueRange (Wilder true range, one bar)", () => {
  test("prevClose null (first bar) → the h−l range only", () => {

    expect(trueRange(null, 100, 110, 90)).toBe(20);
  });
  test("intraday range dominates when the close gaps are small", () => {

    expect(trueRange(100, 105, 112, 98)).toBe(14);
  });
  test("a gap down makes |l−prevClose| the true range", () => {

    expect(trueRange(130, 105, 112, 98)).toBe(32);
  });
  test("the open never affects the result (accepted for bar-shape symmetry only)", () => {
    expect(trueRange(100, 0, 112, 98)).toBe(trueRange(100, 105, 112, 98));
  });
});

describe("atrOhlc (TRUE-range ATR, Wilder RMA)", () => {

  const bars5 = [
    { o: 10, h: 12, l: 8, c: 11 },
    { o: 11, h: 15, l: 10, c: 14 },
    { o: 14, h: 16, l: 13, c: 15 },
    { o: 15, h: 18, l: 14, c: 17 },
    { o: 17, h: 19, l: 16, c: 18 },
  ];
  test("hand-derived Wilder RMA over the true ranges (period 3)", () => {

    expect(atrOhlc(bars5, 3)).toBeCloseTo(11 / 3, 6);
  });
  test("null when bars.length < period + 1 (3 bars, period 3)", () => {
    expect(atrOhlc(bars5.slice(0, 3), 3)).toBeNull();
  });
  test("default period 14 needs 15 bars — 14 bars → null", () => {
    const flat14 = Array.from({ length: 14 }, () => ({ o: 100, h: 100, l: 100, c: 100 }));
    expect(atrOhlc(flat14)).toBeNull();
  });
  test("default period 14 over 15 flat bars → ATR exactly 0 (every TR is 0)", () => {
    const flat15 = Array.from({ length: 15 }, () => ({ o: 100, h: 100, l: 100, c: 100 }));
    expect(atrOhlc(flat15)).toBe(0);
  });
  test("period < 1 / non-finite → null", () => {
    expect(atrOhlc(bars5, 0)).toBeNull();
    expect(atrOhlc(bars5, Number.NaN)).toBeNull();
  });
  test("a corrupt bar (NaN h/l/c) is dropped — the ATR runs over the usable bars", () => {

    const withJunk = [
      bars5[0],
      bars5[1],
      { o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN },
      bars5[2],
      bars5[3],
      bars5[4],
    ];
    expect(atrOhlc(withJunk, 3)).toBeCloseTo(11 / 3, 6);
  });
  test("the TRUE-range ATR is wider than the v4.3 close-TR atr() on the same bars", () => {

    expect(atr([11, 14, 15, 17, 18], 3)).toBeCloseTo(5 / 3, 6);
    expect(atrOhlc(bars5, 3)).toBeCloseTo(11 / 3, 6);
  });
});

describe("stochasticPercentD (%K signal line)", () => {
  test("SMA of the last 3 %K values (default periodD)", () => {

    expect(stochasticPercentD([20, 40, 60])).toBe(40);
  });
  test("a null BEFORE the window is irrelevant — only the trailing window counts", () => {

    expect(stochasticPercentD([null, 10, 20, 30])).toBe(20);
  });
  test("a null INSIDE the trailing window → null (never bridged)", () => {
    expect(stochasticPercentD([10, null, 30])).toBeNull();
    expect(stochasticPercentD([10, 20, null])).toBeNull();
  });
  test("explicit periodD 5 averages the last five", () => {

    expect(stochasticPercentD([80, 60, 40, 20, 100], 5)).toBe(60);
  });
  test("fewer values than periodD → null", () => {
    expect(stochasticPercentD([10, 20, 30], 4)).toBeNull();
    expect(stochasticPercentD([], 3)).toBeNull();
  });
});

describe("adxDi (Wilder ADX / +DI / −DI)", () => {

  const bars4 = [
    { h: 10, l: 8, c: 9 },
    { h: 12, l: 9, c: 11 },
    { h: 11.5, l: 8.5, c: 10 },
    { h: 13, l: 9.5, c: 12 },
  ];
  test("hand-derived +DI / −DI / ADX at the 2×period minimum (period 2)", () => {

    const r = adxDi(bars4, 2);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.plusDi).toBeCloseTo(500 / 13, 6);
      expect(r.minusDi).toBeCloseTo(50 / 13, 6);
      expect(r.adx).toBeCloseTo(780 / 11, 6);
    }
  });
  test("one bar past the minimum: ADX takes a Wilder RMA step beyond its seed", () => {

    const r = adxDi([...bars4, { h: 14, l: 10, c: 13 }], 2);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.plusDi).toBeCloseTo(900 / 29, 6);
      expect(r.minusDi).toBeCloseTo(50 / 29, 6);
      expect(r.adx).toBeCloseTo(16760 / 209, 6);
    }
  });
  test("null when bars.length < 2×period", () => {
    expect(adxDi(bars4.slice(0, 3), 2)).toBeNull();
    expect(adxDi(bars4, 3)).toBeNull();
  });
  test("default period 14 needs 28 bars — 27 → null", () => {
    const bars = Array.from({ length: 27 }, (_, i) => ({ h: 10 + i, l: 5 + i, c: 7 + i }));
    expect(adxDi(bars)).toBeNull();
  });
  test("a completely flat market has no direction → honest null (smoothed TR = 0)", () => {

    const flat = Array.from({ length: 6 }, () => ({ h: 50, l: 50, c: 50 }));
    expect(adxDi(flat, 2)).toBeNull();
  });
});

describe("donchianChannel (breakout channel)", () => {

  const bars8 = [
    { h: 50, l: 40 },
    { h: 45, l: 35 },
    { h: 48, l: 30 },
    { h: 44, l: 38 },
    { h: 46, l: 36 },
    { h: 42, l: 34 },
    { h: 47, l: 39 },
    { h: 49, l: 41 },
  ];
  test("upper/lower/mid of the LAST period bars — extremes outside the window are ignored", () => {

    const r = donchianChannel(bars8, 5);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.upper).toBe(49);
      expect(r.lower).toBe(34);
      expect(r.mid).toBeCloseTo(41.5, 6);
    }
  });
  test("a window covering the whole array uses the global extremes", () => {

    const r = donchianChannel(bars8, 8);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.upper).toBe(50);
      expect(r.lower).toBe(30);
      expect(r.mid).toBe(40);
    }
  });
  test("fewer bars than the period → null", () => {
    expect(donchianChannel(bars8.slice(0, 4), 5)).toBeNull();
  });
  test("default period 20: 19 bars → null; 20 flat bars → 10 / 5 / 7.5", () => {
    const flat = (n: number) => Array.from({ length: n }, () => ({ h: 10, l: 5 }));
    expect(donchianChannel(flat(19))).toBeNull();
    const r = donchianChannel(flat(20));
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.upper).toBe(10);
      expect(r.lower).toBe(5);
      expect(r.mid).toBeCloseTo(7.5, 6);
    }
  });
});

describe("keltnerChannel (EMA midline ± mult × ATR)", () => {
  test("hand-derived EMA(3) midline and mult-2 bands, ATR falling back to the latest non-null", () => {

    const r = keltnerChannel([10, 11, 12, 13], [null, null, 2, null], 3, 2);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.ema).toBeCloseTo(12.125, 6);
      expect(r.upper).toBeCloseTo(16.125, 6);
      expect(r.lower).toBeCloseTo(8.125, 6);
    }
  });
  test("defaults (period 20, mult 1.5) over a constant series — an EMA of a flat line is the line", () => {

    const closes = Array.from({ length: 25 }, () => 100);
    const atrSeries = [...Array.from({ length: 24 }, () => null), 3];
    const r = keltnerChannel(closes, atrSeries);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.ema).toBe(100);
      expect(r.upper).toBeCloseTo(104.5, 6);
      expect(r.lower).toBeCloseTo(95.5, 6);
    }
  });
  test("all-null ATR (or an empty one) → null — bands are never fabricated", () => {
    expect(keltnerChannel([10, 11, 12, 13], [null, null, null, null], 3, 2)).toBeNull();
    expect(keltnerChannel([10, 11, 12, 13], [], 3, 2)).toBeNull();

    expect(keltnerChannel([10, 11, 12, 13], [Number.NaN, null, null, null], 3, 2)).toBeNull();
  });
  test("fewer finite closes than the period → null", () => {
    expect(keltnerChannel([10, 11, 12, 13, 14], [1, 1, 1, 1, 1])).toBeNull();
    expect(keltnerChannel([10, 11], [1, 1], 3)).toBeNull();
  });
  test("an ATR series longer than the closes never leaks data beyond the close window", () => {

    const r = keltnerChannel([10, 11, 12, 13], [1, null, null, null, 99], 3);
    expect(r).not.toBeNull();
    if (r !== null) {
      expect(r.ema).toBeCloseTo(12.125, 6);
      expect(r.upper).toBeCloseTo(13.625, 6);
      expect(r.lower).toBeCloseTo(10.625, 6);
    }
  });
  test("a missing FINAL close leaves no midline at the window end → null", () => {

    expect(keltnerChannel([10, 11, 12, Number.NaN], [1, 1, 1, 1], 3, 2)).toBeNull();
  });
});

describe("vwapCumulative (daily-precision VWAP)", () => {

  const bars = [
    { h: 3, l: 6, c: 9, volume: 30, value: 300 },
    { h: 3, l: 6, c: 9, volume: 30, value: null },
    { h: 3, l: 6, c: 9, volume: null, value: null },
    { h: 11, l: 5, c: 9, volume: 0, value: 999 },
    { h: 12, l: 6, c: 9, volume: 20, value: 500 },
  ];
  test("value path, typical-price path and skips in one cumulative sum", () => {

    expect(vwapCumulative(bars)).toBeCloseTo(12.25, 6);
  });
  test("startIndex anchors the accumulation later in the array", () => {

    expect(vwapCumulative(bars, 4)).toBeCloseTo(25, 6);
  });
  test("a value without a volume is skipped — it cannot enter a volume-weighted average", () => {

    const r = vwapCumulative([
      { h: 1, l: 1, c: 1, volume: null, value: 500 },
      { h: 2, l: 2, c: 2, volume: 30, value: 300 },
    ]);
    expect(r).toBeCloseTo(10, 6);
  });
  test("the value key may be simply absent — the typical price takes over", () => {

    expect(vwapCumulative([{ h: 2, l: 4, c: 6, volume: 12 }])).toBeCloseTo(4, 6);
  });
  test("all volume missing (or zero/negative) → null — no fabricated price", () => {
    expect(vwapCumulative([])).toBeNull();
    expect(vwapCumulative([{ h: 1, l: 1, c: 1, volume: null, value: null }])).toBeNull();
    expect(vwapCumulative([{ h: 1, l: 1, c: 1, volume: null, value: 500 }])).toBeNull();
    expect(vwapCumulative([{ h: 1, l: 1, c: 1, volume: 0, value: 100 }])).toBeNull();
    expect(vwapCumulative([{ h: 1, l: 1, c: 1, volume: -5, value: 100 }])).toBeNull();
  });
  test("startIndex past the end of the array → null (nothing accumulated)", () => {
    expect(vwapCumulative(bars, 10)).toBeNull();
  });
});
