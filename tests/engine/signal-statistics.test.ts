import { describe, expect, test } from "bun:test";
import {
  NW_DEFAULT_MAX_LAG,
  BH_DEFAULT_Q,
  effectiveSampleSize,
  neweyWestTStat,
  benjaminiHochberg,
  expectedCalibrationError,
  pairedTTest,
  normalCdf,
  twoSidedPValueFromT,
  binomialZTest,
} from "../../src/lib/engine/signal-statistics";

const alternating20 = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 1 : -1));

const alternating8 = Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 1 : -1));

const trend12 = Array.from({ length: 12 }, (_, i) => i + 1);

describe("signal-statistics — the pinned constants", () => {
  test("NW default lag 5 · BH default q 0.10", () => {
    expect(NW_DEFAULT_MAX_LAG).toBe(5);
    expect(BH_DEFAULT_Q).toBe(0.1);
  });
});

describe("effectiveSampleSize — the AR(1)-equivalent n_eff (hand-computed)", () => {
  test("the alternating series n = 20 → n_eff = 30 exactly", () => {

    expect(effectiveSampleSize(alternating20)!).toBeCloseTo(30, 10);
  });

  test("the ρ̄ clamp: maxLag = 1 on the alternating series → ρ̄ = −1 clamped to −0.99 → n_eff = 3980", () => {

    expect(effectiveSampleSize(alternating20, 1)!).toBeCloseTo(3980, 6);
  });

  test("the trending series [1..12] → ρ̄ = 49/143, n_eff = 12·94/192 = 5.875 exactly", () => {

    expect(effectiveSampleSize(trend12)!).toBeCloseTo(5.875, 10);
  });

  test("null-honesty: n < 10, constant series, junk maxLag", () => {
    expect(effectiveSampleSize(alternating20.slice(0, 9))).toBeNull();
    expect(effectiveSampleSize(Array.from({ length: 20 }, () => 5))).toBeNull();
    expect(effectiveSampleSize(alternating20, 0)).toBeNull();
    expect(effectiveSampleSize(alternating20, Number.NaN)).toBeNull();
    expect(effectiveSampleSize([])).toBeNull();
  });
});

describe("neweyWestTStat — the Bartlett-kernel HAC t-stat (hand-computed)", () => {
  test("the alternating series n = 20, default lag → L = 2, S = 1/3, se = √(1/60), t = 0", () => {

    const r = neweyWestTStat(alternating20)!;
    expect(r.tStat).toBe(0);
    expect(r.se).toBeCloseTo(0.12909944, 7);
    expect(r.nEff).toBe(20);
    expect(r.meanIc).toBe(0);
    expect(r.n).toBe(20);
  });

  test("maxLag = 5 on the alternating series → S = 0 exactly → the degenerate null", () => {

    expect(neweyWestTStat(alternating20, 5)).toBeNull();
  });

  test("the trending series [1..12] → S = 29.75, se = 1.5745370, t = 4.1281978, nEff = 492/245", () => {

    const r = neweyWestTStat(trend12)!;
    expect(r.tStat).toBeCloseTo(4.1281978, 6);
    expect(r.se).toBeCloseTo(1.574537, 6);
    expect(r.nEff).toBeCloseTo(492 / 245, 6);
    expect(r.meanIc).toBe(6.5);
    expect(r.n).toBe(12);
  });

  test("n = 8 (below the ESS floor): the ?? n fallback → nEff = 8, se = √(1/24) = 0.2041241", () => {

    const r = neweyWestTStat(alternating8)!;
    expect(r.se).toBeCloseTo(0.20412415, 7);
    expect(r.tStat).toBe(0);
    expect(r.nEff).toBe(8);
    expect(r.n).toBe(8);
  });

  test("null-honesty: constant series, n < 8, junk maxLag", () => {
    expect(neweyWestTStat(Array.from({ length: 20 }, () => 3))).toBeNull();
    expect(neweyWestTStat(alternating20.slice(0, 7))).toBeNull();
    expect(neweyWestTStat(alternating20, 0)).toBeNull();
    expect(neweyWestTStat(alternating20, Number.NaN)).toBeNull();
    expect(neweyWestTStat([])).toBeNull();
  });
});

describe("benjaminiHochberg — the FDR control (hand-computed)", () => {
  test("the canonical pin: [0.01, 0.02, 0.03, 0.4, 0.5] @ q = 0.10 → threshold 0.03, rejected [T,T,T,F,F]", () => {

    const r = benjaminiHochberg({ pValues: [0.01, 0.02, 0.03, 0.4, 0.5], q: 0.1 })!;
    expect(r.rejected).toEqual([true, true, true, false, false]);
    expect(r.threshold).toBeCloseTo(0.03, 12);
    expect(r.anyRejected).toBe(true);
    expect(r.m).toBe(5);
  });

  test("nothing passes → threshold null, no rejections: [0.5, 0.6, 0.7] @ q = 0.10", () => {

    const r = benjaminiHochberg({ pValues: [0.5, 0.6, 0.7], q: 0.1 })!;
    expect(r.rejected).toEqual([false, false, false]);
    expect(r.threshold).toBeNull();
    expect(r.anyRejected).toBe(false);
    expect(r.m).toBe(3);
  });

  test("junk never enters the procedure and never gets rejected — output aligns to the ORIGINAL positions", () => {

    const r = benjaminiHochberg({ pValues: [0.01, null, 0.5] })!;
    expect(r.m).toBe(2);
    expect(r.threshold).toBeCloseTo(0.01, 12);
    expect(r.rejected).toEqual([true, false, false]);

    const r2 = benjaminiHochberg({ pValues: [0.01, 1.5, -0.2] })!;
    expect(r2.m).toBe(1);
    expect(r2.rejected).toEqual([true, false, false]);
  });

  test("the default q is 0.10: [0.09] alone → (1/1)·0.1 = 0.1 ≥ 0.09 → rejected", () => {
    const r = benjaminiHochberg({ pValues: [0.09] })!;
    expect(r.threshold).toBeCloseTo(0.09, 12);
    expect(r.rejected).toEqual([true]);
    expect(r.anyRejected).toBe(true);
  });

  test("null-honesty: empty, all-junk, q ∉ (0,1)", () => {
    expect(benjaminiHochberg({ pValues: [] })).toBeNull();
    expect(benjaminiHochberg({ pValues: [null, Number.NaN] })).toBeNull();
    expect(benjaminiHochberg({ pValues: [0.5], q: 0 })).toBeNull();
    expect(benjaminiHochberg({ pValues: [0.5], q: 1 })).toBeNull();
    expect(benjaminiHochberg({ pValues: [0.5], q: 1.5 })).toBeNull();
    expect(benjaminiHochberg({ pValues: [0.5], q: -0.1 })).toBeNull();
    expect(benjaminiHochberg({ pValues: [0.5], q: Number.NaN })).toBeNull();
  });
});

describe("expectedCalibrationError — grading the confidence tiers", () => {
  test("two equal bins: (0.7 vs 0.8) and (0.5 vs 0.4) at n = 50 each → ECE = 0.1", () => {

    const ece = expectedCalibrationError([
      { predictedP: 0.7, empiricalP: 0.8, n: 50 },
      { predictedP: 0.5, empiricalP: 0.4, n: 50 },
    ])!;
    expect(ece).toBeCloseTo(0.1, 10);
  });

  test("the weights are the evidence shares: 30/10 split with different gaps → 0.15", () => {

    const ece = expectedCalibrationError([
      { predictedP: 0.9, empiricalP: 0.8, n: 30 },
      { predictedP: 0.5, empiricalP: 0.2, n: 10 },
    ])!;
    expect(ece).toBeCloseTo(0.15, 10);
  });

  test("junk bins are skipped, never guessed: only the valid bin counts", () => {
    const ece = expectedCalibrationError([
      { predictedP: 0.7, empiricalP: 0.8, n: 50 },
      { predictedP: null, empiricalP: 0.4, n: 50 },
    ])!;
    expect(ece).toBeCloseTo(0.1, 10);
  });

  test("predicted/empirical are clamped into [0,1] defensively", () => {

    expect(expectedCalibrationError([{ predictedP: 1.2, empiricalP: -0.1, n: 10 }])!).toBeCloseTo(1, 10);
  });

  test("null-honesty: empty, zero evidence, negative-n bins are junk", () => {
    expect(expectedCalibrationError([])).toBeNull();
    expect(expectedCalibrationError([{ predictedP: 0.7, empiricalP: 0.8, n: 0 }])).toBeNull();

    expect(
      expectedCalibrationError([
        { predictedP: 0.7, empiricalP: 0.8, n: -5 },
        { predictedP: 0.5, empiricalP: 0.4, n: 50 },
      ])!,
    ).toBeCloseTo(0.1, 10);
  });
});

describe("pairedTTest — the champion/challenger promote gate", () => {
  test("diffs [1,2,3,4,5] → mean 3, s = √2.5, se = √0.5, t = 3√2 = 4.2426407, df 4", () => {

    const r = pairedTTest([1, 2, 3, 4, 5])!;
    expect(r.meanDiff).toBe(3);
    expect(r.se).toBeCloseTo(Math.SQRT1_2, 12);
    expect(r.t).toBeCloseTo(3 * Math.SQRT2, 12);
    expect(r.df).toBe(4);
  });

  test("junk differences are filtered, not fatal: [1, 2, null, NaN, 3, 4, 5] behaves as [1,2,3,4,5]", () => {
    const r = pairedTTest([1, 2, null, Number.NaN, 3, 4, 5])!;
    expect(r.t).toBeCloseTo(3 * Math.SQRT2, 12);
    expect(r.df).toBe(4);
  });

  test("null-honesty: n < 5, zero dispersion (identical differences)", () => {
    expect(pairedTTest([1, 2, 3, 4])).toBeNull();
    expect(pairedTTest([3, 3, 3, 3, 3])).toBeNull();
    expect(pairedTTest([])).toBeNull();
  });
});

describe("normalCdf / twoSidedPValueFromT — the A–S 7.1.26 pair", () => {
  test("Φ(0) = 0.5 to within the A–S polynomial residue (5e−10, documented)", () => {

    expect(normalCdf(0)).toBeCloseTo(0.5, 8);
  });

  test("Φ(1.96) ≈ 0.9750021 with the A–S error bound pinned (6.9e−8 < 7.5e−8)", () => {

    const phi = normalCdf(1.96);
    expect(phi).toBeCloseTo(0.9750021, 6);
    expect(Math.abs(phi - 0.9750021049)).toBeLessThan(7.5e-8);
  });

  test("Φ(3.9) ≈ 0.9999518845 (A–S) vs the true 0.9999519037 — inside the bound", () => {
    const phi = normalCdf(3.9);
    expect(phi).toBeCloseTo(0.9999518845, 9);
    expect(Math.abs(phi - 0.9999519037)).toBeLessThan(7.5e-8);
  });

  test("exact odd symmetry: Φ(−1.96) = 1 − Φ(1.96)", () => {
    expect(normalCdf(-1.96)).toBeCloseTo(1 - normalCdf(1.96), 12);
  });

  test("two-sided p: p(0) ≈ 1, p(1.96) ≈ 0.0499957, monotone decreasing, df honestly unused", () => {
    expect(twoSidedPValueFromT(0)).toBeCloseTo(1, 8);
    expect(twoSidedPValueFromT(1.96)).toBeCloseTo(0.04999565, 7);
    expect(twoSidedPValueFromT(3.9)).toBeLessThan(twoSidedPValueFromT(1.96));
    expect(twoSidedPValueFromT(1.96)).toBeLessThan(twoSidedPValueFromT(0));
  });
});

describe("binomialZTest — the continuity-corrected one-proportion z", () => {
  test("the canonical pin: 70/100 → p̂c = 0.695, z = 0.195/0.05 = 3.9 exactly, p ≈ 9.6e−5", () => {

    const r = binomialZTest({ hits: 70, n: 100 })!;
    expect(r.z).toBeCloseTo(3.9, 10);
    expect(r.hitRate).toBeCloseTo(0.7, 12);
    expect(r.pValue).toBeCloseTo(9.6231e-5, 7);
    expect(Math.abs(r.pValue - 9.6193e-5)).toBeLessThan(1.5e-7);
  });

  test("the correction is symmetric toward p0: 30/100 → p̂c = 0.305, z = −3.9, same p", () => {
    const r = binomialZTest({ hits: 30, n: 100 })!;
    expect(r.z).toBeCloseTo(-3.9, 10);
    expect(r.pValue).toBeCloseTo(9.6231e-5, 7);
  });

  test("a custom p0: 60/100 vs p0 = 0.55 → p̂c = 0.595, z = 0.045/0.0497494 = 0.9045340", () => {

    const r = binomialZTest({ hits: 60, n: 100, p0: 0.55 })!;
    expect(r.z).toBeCloseTo(0.904534, 5);
    expect(r.hitRate).toBeCloseTo(0.6, 12);
  });

  test("the boundary hits: 0/100 and 100/100 → z = ∓9.9 (half a step from the rail)", () => {

    expect(binomialZTest({ hits: 0, n: 100 })!.z).toBeCloseTo(-9.9, 10);
    expect(binomialZTest({ hits: 100, n: 100 })!.z).toBeCloseTo(9.9, 10);
    expect(binomialZTest({ hits: 100, n: 100 })!.hitRate).toBe(1);
  });

  test("null-honesty: n < 10, hits outside [0, n], p0 ∉ (0,1), junk", () => {
    expect(binomialZTest({ hits: 70, n: 9 })).toBeNull();
    expect(binomialZTest({ hits: 101, n: 100 })).toBeNull();
    expect(binomialZTest({ hits: -1, n: 100 })).toBeNull();
    expect(binomialZTest({ hits: 70, n: 100, p0: 0 })).toBeNull();
    expect(binomialZTest({ hits: 70, n: 100, p0: 1 })).toBeNull();
    expect(binomialZTest({ hits: Number.NaN, n: 100 })).toBeNull();
    expect(binomialZTest({ hits: 70, n: Number.POSITIVE_INFINITY })).toBeNull();
  });
});
