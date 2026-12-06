import { describe, expect, test } from "bun:test";
import {
  decayWeightedMean,
  decayWeights,
  huberLocation,
  madScale,
  robustZ,
  trimmedMean,
  tukeyFences,
  winsorize,
  HUBER_CONVERGENCE,
  HUBER_K_DEFAULT,
  HUBER_MAX_ITER,
  MAD_CONSISTENCY_CONSTANT,
  TRIM_MAX_PCT,
  TUKEY_K_DEFAULT,
} from "../../src/lib/engine/robust-statistics";

describe("robust-statistics — the documented constants", () => {
  test("MAD 1.4826 = 1/Φ⁻¹(3/4) (the σ-consistency constant), Huber k 1.345 (95% efficiency), Tukey k 1.5 (inner fences)", () => {

    expect(MAD_CONSISTENCY_CONSTANT).toBe(1.4826);

    expect(HUBER_K_DEFAULT).toBe(1.345);

    expect(TUKEY_K_DEFAULT).toBe(1.5);

    expect(HUBER_MAX_ITER).toBe(20);
    expect(HUBER_CONVERGENCE).toBe(1e-9);

    expect(TRIM_MAX_PCT).toBe(45);
  });
});

describe("winsorize — clamp to the type-7 percentiles (hand-computed)", () => {
  test("the pinned example: [1,2,3,4,100] @20/80 → [1.8, 2, 3, 4, 23.2]", () => {

    const w = winsorize([1, 2, 3, 4, 100], 20, 80);
    expect(w).toHaveLength(5);
    expect(w[0]).toBeCloseTo(1.8, 10);
    expect(w[1]).toBe(2);
    expect(w[2]).toBe(3);
    expect(w[3]).toBe(4);
    expect(w[4]).toBeCloseTo(23.2, 10);
  });

  test("the defaults are 5/95: [1,2,3,4,100] → [1.2, 2, 3, 4, 80.8]", () => {

    const w = winsorize([1, 2, 3, 4, 100]);
    expect(w[0]).toBeCloseTo(1.2, 10);
    expect(w[4]).toBeCloseTo(80.8, 10);
  });

  test("swapped percentiles are normalized (80/20 behaves as 20/80 — min/max, never a collapsed range)", () => {
    expect(winsorize([1, 2, 3, 4, 100], 80, 20)).toEqual(winsorize([1, 2, 3, 4, 100], 20, 80));
  });

  test("null-honesty: < 3 finite values → []; junk entries are dropped, the finite survivors keep their order", () => {

    expect(winsorize([null, 1, Number.NaN, 2, 3, 4, 100, Number.POSITIVE_INFINITY], 20, 80)).toEqual(
      winsorize([1, 2, 3, 4, 100], 20, 80)
    );
    expect(winsorize([1, 2])).toEqual([]);
    expect(winsorize([])).toEqual([]);
    expect(winsorize([null, Number.NaN, Number.POSITIVE_INFINITY])).toEqual([]);
  });
});

describe("tukeyFences — Q1 − k·IQR / Q3 + k·IQR (hand-computed)", () => {
  test("the pinned example: [1,2,3,4,100] → fences −1 / +7 (Q1 2, Q3 4, IQR 2)", () => {

    const f = tukeyFences([1, 2, 3, 4, 100])!;
    expect(f.lo).toBe(-1);
    expect(f.hi).toBe(7);
    expect(100).toBeGreaterThan(f.hi);
  });

  test("the classic textbook sample: [2,4,4,4,5,5,5,8] → fences 2.5 / 6.5 (Q1 4, Q3 5)", () => {

    const f = tukeyFences([2, 4, 4, 4, 5, 5, 5, 8])!;
    expect(f.lo).toBe(2.5);
    expect(f.hi).toBe(6.5);
    expect(2).toBeLessThan(f.lo);
    expect(8).toBeGreaterThan(f.hi);
  });

  test("a custom k widens the fences linearly: k = 3 on [1,2,3,4,100] → −4 / +10", () => {
    const f = tukeyFences([1, 2, 3, 4, 100], 3)!;
    expect(f.lo).toBe(-4);
    expect(f.hi).toBe(10);
  });

  test("null-honesty: < 4 finite values → null; junk dropped", () => {
    expect(tukeyFences([1, 2, 3])).toBeNull();
    expect(tukeyFences([])).toBeNull();
    expect(tukeyFences([null, Number.NaN, undefined])).toBeNull();
    expect(tukeyFences([1, 2, Number.NaN, 4, 100])).toEqual(tukeyFences([1, 2, 4, 100]));
  });
});

describe("trimmedMean — the symmetric cut (hand-computed)", () => {
  test("the pinned example: [1,2,3,4,100] @20% → 3 (one from each end)", () => {

    expect(trimmedMean([1, 2, 3, 4, 100], 20)).toBe(3);
  });

  test("the floor semantics: @10% on n=5 → floor(0.5) = 0 trimmed → the plain mean 22", () => {

    expect(trimmedMean([1, 2, 3, 4, 100], 10)).toBe(22);
  });

  test("a clean decile: [1..10] @20% → keep [3..8] → 5.5", () => {

    expect(trimmedMean([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 20)).toBe(5.5);
  });

  test("trimPct is clamped to [0, 45]: 200 behaves as 45, −10 behaves as 0", () => {

    expect(trimmedMean([1, 2, 3, 4, 100], 200)).toBe(3);

    expect(trimmedMean([1, 2, 3, 4, 100], -10)).toBe(22);
  });

  test("null-honesty: < 3 finite values → null; junk dropped before the cut", () => {
    expect(trimmedMean([1, 2])).toBeNull();
    expect(trimmedMean([])).toBeNull();
    expect(trimmedMean([null, Number.NaN, undefined])).toBeNull();

    expect(trimmedMean([1, Number.NaN, 3, 4, 100], 25)).toBe(3.5);
  });
});

describe("madScale — 1.4826 × median absolute deviation (hand-computed)", () => {
  test("the pinned example: [1,2,3,4,100] → 1.4826", () => {

    expect(madScale([1, 2, 3, 4, 100])).toBe(1.4826);
  });

  test("a symmetric sample: [1,3,5,7,9] → 1.4826 × 2 = 2.9652", () => {

    expect(madScale([1, 3, 5, 7, 9])).toBe(2.9652);
  });

  test("null-honesty: < 3 finite values → null; MAD = 0 (no dispersion) → null; junk dropped", () => {
    expect(madScale([1, 2])).toBeNull();
    expect(madScale([])).toBeNull();
    expect(madScale([null, Number.NaN])).toBeNull();

    expect(madScale([5, 5, 5])).toBeNull();
  });
});

describe("huberLocation — the M-estimator the outlier cannot drag", () => {
  test("the pinned contaminated example: [1,2,3,4,100] → exactly 3 (the mean is 22)", () => {

    expect(huberLocation([1, 2, 3, 4, 100])).toBeCloseTo(3, 12);

    expect(Math.abs(huberLocation([1, 2, 3, 4, 100])! - 22)).toBeGreaterThan(18);
  });

  test("the stdev-fallback path: [1,1,1,1,9] → 2.076 (MAD is 0, classical s = 3.2)", () => {

    expect(huberLocation([1, 1, 1, 1, 9])).toBeCloseTo(2.076, 4);
  });

  test("maxIter is honored: one pass from the median gives the first iterate 1.948435", () => {

    expect(huberLocation([1, 1, 1, 1, 9], 1.345, 1)).toBeCloseTo(1.948435, 4);
  });

  test("k → ∞ degenerates to the plain mean (all weights 1): [1,2,3,4,100] @k=100 → 22", () => {

    expect(huberLocation([1, 2, 3, 4, 100], 100)).toBe(22);
  });

  test("clean data: [1,2,3,4,5] → 3, the mean (nothing to be robust against)", () => {

    expect(huberLocation([1, 2, 3, 4, 5])).toBeCloseTo(3, 12);
  });

  test("null-honesty: < 3 finite values → null; zero-scale sample → null; junk dropped", () => {
    expect(huberLocation([])).toBeNull();
    expect(huberLocation([1, 2])).toBeNull();
    expect(huberLocation([null, Number.NaN, undefined])).toBeNull();

    expect(huberLocation([5, 5, 5])).toBeNull();

    expect(huberLocation([1, 2, 3, 4, 100], 0)).toBeCloseTo(3, 12);
  });
});

describe("decayWeights — 2^(−age/halfLife) (hand-computed)", () => {
  test("the pinned halving ladder: ages [0, 90, 180] @halfLife 90 → [1, 0.5, 0.25]", () => {

    expect(decayWeights([0, 90, 180], 90)).toEqual([1, 0.5, 0.25]);
  });

  test("a long age decays honestly: age 1000 @90 → 2^(−1000/90) ≈ 0.000452087", () => {

    expect(decayWeights([1000], 90)[0]).toBeCloseTo(0.0004520872618590287, 12);
  });

  test("missing/future/non-finite ages are the freshest case: weight 1", () => {

    expect(decayWeights([null, -5, Number.NaN], 90)).toEqual([1, 1, 1]);
  });

  test("the broken-half-life guard: halfLife ≤ 0 or non-finite → all weights 1 (no decay, never a division by zero)", () => {
    expect(decayWeights([10, 20, 30], 0)).toEqual([1, 1, 1]);
    expect(decayWeights([10, 20], -90)).toEqual([1, 1]);
    expect(decayWeights([10], Number.NaN)).toEqual([1]);
  });
});

describe("decayWeightedMean — Σ(wᵢxᵢ)/Σwᵢ over the co-finite pairs (hand-computed)", () => {
  test("the pinned example: values [10,20,30], ages [0,90,180] @90 → 15.714286", () => {

    expect(decayWeightedMean([10, 20, 30], [0, 90, 180], 90)).toBeCloseTo(15.714285714285714, 10);
  });

  test("the co-finite pair rule: a value without a finite age is DROPPED, not guessed", () => {

    expect(decayWeightedMean([10, null, 30], [0, 90, null], 90)).toBe(10);
  });

  test("length mismatch → null; zero usable pairs → null", () => {
    expect(decayWeightedMean([10, 20], [0], 90)).toBeNull();
    expect(decayWeightedMean([null, Number.NaN], [1, 2], 90)).toBeNull();
    expect(decayWeightedMean([], [], 90)).toBeNull();
  });

  test("a broken half-life degrades to the plain mean over the co-finite pairs (the decayWeights guard, reused)", () => {

    expect(decayWeightedMean([10, 20, 30], [0, 90, 180], 0)).toBe(20);
  });

  test("junk values are dropped even when their age is fresh: [NaN, 20], [0, 0] → 20", () => {
    expect(decayWeightedMean([Number.NaN, 20], [0, 0], 90)).toBe(20);
  });
});

describe("robustZ — (value − median)/madScale (hand-computed)", () => {
  test("the pinned inlier: robustZ(4, [1,2,3,4,100]) = 1/1.4826 ≈ 0.674491", () => {

    expect(robustZ(4, [1, 2, 3, 4, 100])).toBeCloseTo(0.6744907594765952, 12);

    expect(robustZ(1, [1, 2, 3, 4, 100])).toBeCloseTo(-1.3489815189531904, 12);
  });

  test("the outlier reads ~65 robust sigmas while the CLASSICAL z reads ~2 — the whole engine in one comparison", () => {

    expect(robustZ(100, [1, 2, 3, 4, 100])).toBeCloseTo(65.42560366922973, 8);
    const classical = (100 - 22) / Math.sqrt(7610 / 5);
    expect(classical).toBeCloseTo(1.999343, 5);
    expect(robustZ(100, [1, 2, 3, 4, 100])! / classical).toBeGreaterThan(30);
  });

  test("null-honesty: non-finite value, < 3 finite values, or a zero-MAD sample → null", () => {
    expect(robustZ(null, [1, 2, 3, 4, 100])).toBeNull();
    expect(robustZ(Number.NaN, [1, 2, 3, 4, 100])).toBeNull();
    expect(robustZ(Number.POSITIVE_INFINITY, [1, 2, 3, 4, 100])).toBeNull();
    expect(robustZ(4, [1, 2])).toBeNull();
    expect(robustZ(4, [])).toBeNull();

    expect(robustZ(5, [5, 5, 5])).toBeNull();
  });
});
