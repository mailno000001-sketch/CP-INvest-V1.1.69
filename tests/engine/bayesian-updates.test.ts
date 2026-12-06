import { describe, expect, test } from "bun:test";
import {
  bayesianModelAverage,
  empiricalBayesShrinkage,
  jamesSteinShrinkage,
  posteriorUpdate,
  precisionWeightedBlend,
  pearsonCorrelation,
  meanAbsPairwiseCorrelation,
  effectiveBreadth,
  hierarchicalGrowthPosterior,
  precisionEnsembleFactors,
  JAMES_STEIN_MIN_K,
  PRECISION_FACTOR_MAX,
  PRECISION_FACTOR_MIN,
  PRECISION_VARIANCE_FLOOR,
} from "../../src/lib/engine/bayesian-updates";

describe("bayesian-updates — the documented constants", () => {
  test("James–Stein needs k ≥ 3 (the theorem's own condition — Stein 1961)", () => {

    expect(JAMES_STEIN_MIN_K).toBe(3);
  });
});

describe("empiricalBayesShrinkage — w = n/(n + priorStrength) (hand-computed)", () => {
  test("the pinned example: estimate 30, prior 10, n 5, strength 20 → w = 0.2 → 14", () => {

    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 5, priorStrength: 20 })).toBe(14);
  });

  test("n = 0 is the pure prior (no evidence, the prior stands): → 10", () => {

    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 0, priorStrength: 20 })).toBe(10);
  });

  test("n → ∞ lets the data speak: n = 100000 → within 0.002% of the estimate", () => {

    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 100000, priorStrength: 20 })).toBeCloseTo(29.996, 3);
  });

  test("THE SIBLING PIN: priorStrength 20 reproduces event-tilt-calibration's own worked example (prior +4, empirical +1.2, n 18 → 2.6737)", () => {

    expect(empiricalBayesShrinkage({ estimate: 1.2, prior: 4, n: 18, priorStrength: 20 })).toBeCloseTo(2.673684, 6);
  });

  test("null-honesty: junk estimate/prior/n, negative n, non-positive/non-finite strength → null", () => {
    expect(empiricalBayesShrinkage({ estimate: null, prior: 10, n: 5, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: Number.NaN, prior: 10, n: 5, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: Number.POSITIVE_INFINITY, prior: 10, n: 5, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: null, n: 5, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: null, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: -1, priorStrength: 20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 5, priorStrength: 0 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 5, priorStrength: -20 })).toBeNull();
    expect(empiricalBayesShrinkage({ estimate: 30, prior: 10, n: 5, priorStrength: Number.NaN })).toBeNull();
  });
});

describe("jamesSteinShrinkage — the positive-part estimator (hand-computed)", () => {
  test("the pinned example: [10,20,30,40] toward 25 → c = 2/500 = 0.004, shrunk [10.06, 20.02, 29.98, 39.94]", () => {

    const r = jamesSteinShrinkage([10, 20, 30, 40], 25)!;
    expect(r.shrinkageFactor).toBe(0.004);
    expect(r.shrunk[0]).toBeCloseTo(10.06, 10);
    expect(r.shrunk[1]).toBeCloseTo(20.02, 10);
    expect(r.shrunk[2]).toBeCloseTo(29.98, 10);
    expect(r.shrunk[3]).toBeCloseTo(39.94, 10);
  });

  test("tight estimates shrink hard: [24,26,23,27] toward 25 → S = 10, c = 0.2, shrunk [24.2, 25.8, 23.4, 26.6]", () => {

    const r = jamesSteinShrinkage([24, 26, 23, 27], 25)!;
    expect(r.shrinkageFactor).toBe(0.2);
    expect(r.shrunk).toEqual([24.2, 25.8, 23.4, 26.6]);
  });

  test("the positive-part cap: S tiny → c clamps at 1 → everything collapses onto the prior (never flips past it)", () => {

    const r = jamesSteinShrinkage([25.1, 24.9, 25.05, 24.95], 25)!;
    expect(r.shrinkageFactor).toBe(1);
    expect(r.shrunk).toEqual([25, 25, 25, 25]);
  });

  test("S = 0 (every estimate IS the prior) → passthrough with c = 0", () => {
    const r = jamesSteinShrinkage([7, 7, 7], 7)!;
    expect(r.shrinkageFactor).toBe(0);
    expect(r.shrunk).toEqual([7, 7, 7]);
  });

  test("junk entries are dropped, k counts the FINITE estimates: [10, null, 20, NaN, 30] toward 25 → k 3, c = 1/275", () => {

    const r = jamesSteinShrinkage([10, null, 20, Number.NaN, 30], 25)!;
    expect(r.shrunk).toHaveLength(3);
    expect(r.shrinkageFactor).toBeCloseTo(0.0036363636363636364, 12);
    expect(r.shrunk[0]).toBeCloseTo(10.054545454545455, 10);
    expect(r.shrunk[1]).toBeCloseTo(20.018181818181817, 10);
    expect(r.shrunk[2]).toBeCloseTo(29.981818181818183, 10);
  });

  test("null-honesty: k < 3 → null (the theorem's condition); non-finite priorMean → null", () => {
    expect(jamesSteinShrinkage([10, 20], 25)).toBeNull();
    expect(jamesSteinShrinkage([10], 25)).toBeNull();
    expect(jamesSteinShrinkage([], 25)).toBeNull();
    expect(jamesSteinShrinkage([null, Number.NaN, undefined], 25)).toBeNull();
    expect(jamesSteinShrinkage([10, 20, 30], Number.NaN)).toBeNull();
    expect(jamesSteinShrinkage([10, 20, 30], Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("precisionWeightedBlend — wᵢ = 1/varᵢ (hand-computed)", () => {
  test("the pinned example: [{10, var 1}, {20, var 4}] → mean 12, variance 0.8, weights [0.8, 0.2]", () => {

    const r = precisionWeightedBlend([
      { value: 10, variance: 1 },
      { value: 20, variance: 4 },
    ])!;
    expect(r.mean).toBe(12);
    expect(r.variance).toBe(0.8);
    expect(r.weights[0]).toBeCloseTo(0.8, 12);
    expect(r.weights[1]).toBeCloseTo(0.2, 12);
    expect(r.weights.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
  });

  test("equal variances reduce to the plain mean: [{5,2},{7,2},{9,2}] → mean 7, variance 2/3, weights 1/3 each", () => {

    const r = precisionWeightedBlend([
      { value: 5, variance: 2 },
      { value: 7, variance: 2 },
      { value: 9, variance: 2 },
    ])!;
    expect(r.mean).toBe(7);
    expect(r.variance).toBeCloseTo(2 / 3, 12);
    for (const w of r.weights) expect(w).toBeCloseTo(1 / 3, 12);
  });

  test("invalid observations are excluded with weight 0, the array stays aligned", () => {

    const r = precisionWeightedBlend([
      { value: 10, variance: 1 },
      { value: null, variance: 1 },
      { value: 20, variance: 4 },
      { value: 30, variance: 0 },
    ])!;
    expect(r.mean).toBe(12);
    expect(r.weights).toEqual([0.8, 0, 0.2, 0]);
  });

  test("null-honesty: no valid observations → null", () => {
    expect(precisionWeightedBlend([])).toBeNull();
    expect(precisionWeightedBlend([{ value: null, variance: 1 }])).toBeNull();
    expect(precisionWeightedBlend([{ value: 10, variance: null }])).toBeNull();
    expect(precisionWeightedBlend([{ value: 10, variance: -1 }])).toBeNull();
    expect(precisionWeightedBlend([{ value: Number.NaN, variance: 1 }])).toBeNull();
  });
});

describe("posteriorUpdate — the Gaussian conjugate update (hand-computed)", () => {
  test("equal variances → the midpoint: prior (10, 4), obs (12, 4) → posterior (11, 2)", () => {

    const r = posteriorUpdate({ priorMean: 10, priorVar: 4, obsMean: 12, obsVar: 4 })!;
    expect(r.mean).toBe(11);
    expect(r.variance).toBe(2);
  });

  test("a tight observation dominates a loose prior: prior (0, 100), obs (10, 1) → (9.90099, 0.990099)", () => {

    const r = posteriorUpdate({ priorMean: 0, priorVar: 100, obsMean: 10, obsVar: 1 })!;
    expect(r.mean).toBeCloseTo(9.900990099009901, 12);
    expect(r.variance).toBeCloseTo(0.9900990099009901, 12);
  });

  test("null-honesty: non-finite inputs, or a non-positive variance on either side → null", () => {
    expect(posteriorUpdate({ priorMean: Number.NaN, priorVar: 4, obsMean: 12, obsVar: 4 })).toBeNull();
    expect(posteriorUpdate({ priorMean: 10, priorVar: Number.NaN, obsMean: 12, obsVar: 4 })).toBeNull();
    expect(posteriorUpdate({ priorMean: 10, priorVar: 4, obsMean: Number.POSITIVE_INFINITY, obsVar: 4 })).toBeNull();

    expect(posteriorUpdate({ priorMean: 10, priorVar: 0, obsMean: 12, obsVar: 4 })).toBeNull();
    expect(posteriorUpdate({ priorMean: 10, priorVar: 4, obsMean: 12, obsVar: -1 })).toBeNull();
  });
});

describe("bayesianModelAverage — softmax over logScores (hand-computed)", () => {
  test("the pinned example: logScores [−10, −20] → weights [0.9999546, 0.0000454]", () => {

    const r = bayesianModelAverage([{ logScore: -10 }, { logScore: -20 }])!;
    expect(r.weights[0]).toBeCloseTo(0.9999546021312976, 10);
    expect(r.weights[1]).toBeCloseTo(0.000045397868702434, 12);
    expect(r.weights.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
  });

  test("max-shift stability: [−50, −10000] produces clean weights, not 0/0 underflow", () => {

    const r = bayesianModelAverage([{ logScore: -50 }, { logScore: -10000 }])!;
    expect(r.weights[0]).toBeCloseTo(1, 10);
    expect(r.weights[1]).toBeLessThan(1e-10);
    expect(Number.isFinite(r.weights[1])).toBe(true);
  });

  test("equal logScores → equal weights: three models at −3 → 1/3 each", () => {
    const r = bayesianModelAverage([{ logScore: -3 }, { logScore: -3 }, { logScore: -3 }])!;
    for (const w of r.weights) expect(w).toBeCloseTo(1 / 3, 12);
  });

  test("non-finite logScores get weight 0 and stay aligned; fewer than 2 VALID models → null", () => {

    const r = bayesianModelAverage([
      { logScore: -10 },
      { logScore: -20 },
      { logScore: Number.NaN },
      { logScore: Number.NEGATIVE_INFINITY },
    ])!;
    expect(r.weights).toHaveLength(4);
    expect(r.weights[0]).toBeCloseTo(0.9999546021312976, 12);
    expect(r.weights[1]).toBeCloseTo(0.000045397868702434, 15);
    expect(r.weights[2]).toBe(0);
    expect(r.weights[3]).toBe(0);

    expect(bayesianModelAverage([{ logScore: -10 }, { logScore: Number.NaN }])).toBeNull();
    expect(bayesianModelAverage([{ logScore: Number.NEGATIVE_INFINITY }, { logScore: Number.NEGATIVE_INFINITY }])).toBeNull();
    expect(bayesianModelAverage([{ logScore: -10 }])).toBeNull();
    expect(bayesianModelAverage([])).toBeNull();
  });
});

describe("pearsonCorrelation (B5) — pairwise-complete, hand-computed", () => {
  test("a perfect line ⇒ exactly +1", () => {
    expect(pearsonCorrelation([1, 2, 3], [2, 4, 6])).toBe(1);
  });
  test("a perfect inverse line ⇒ exactly −1 (the sign survives — breadth uses |r|)", () => {
    expect(pearsonCorrelation([1, 2, 3], [6, 4, 2])).toBe(-1);
  });
  test("the classic worked example: [1,2,3,4,5] vs [2,4,5,4,5] ⇒ r = 0.7745966692", () => {

    expect(pearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 5, 4, 5])).toBeCloseTo(6 / Math.sqrt(60), 12);
  });
  test("pairwise-complete: nulls in either series drop that pair (never imputed)", () => {

    expect(pearsonCorrelation([1, 2, null], [1, null, 3])).toBeNull();

    expect(pearsonCorrelation([1, null, 2, 3], [2, 99, 4, 6])).toBe(1);
  });
  test("a constant series carries no correlation information (never ±Infinity)", () => {
    expect(pearsonCorrelation([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(pearsonCorrelation([1, 2, 3], [5, 5, 5])).toBeNull();
  });
  test("length mismatch ⇒ null (the alignment contract)", () => {
    expect(pearsonCorrelation([1, 2, 3], [1, 2])).toBeNull();
  });
});

describe("meanAbsPairwiseCorrelation (B5) — ρ̄ over every measurable pair", () => {
  test("identical series ⇒ ρ̄ = 1 (one judgment wearing two hats)", () => {
    expect(meanAbsPairwiseCorrelation([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]])).toBe(1);
  });
  test("inverted series ⇒ |r| = 1 — opposite sign is JUST as far from independent", () => {
    expect(meanAbsPairwiseCorrelation([[1, 2, 3, 4, 5], [5, 4, 3, 2, 1]])).toBe(1);
  });
  test("three series: the mean over the 3 measurable pairs (|1| + |0.7746| + |0.7746|)/3", () => {

    const rho = meanAbsPairwiseCorrelation([
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5],
      [2, 4, 5, 4, 5],
    ])!;
    expect(rho).toBeCloseTo((1 + 6 / Math.sqrt(60) + 6 / Math.sqrt(60)) / 3, 12);
  });
  test("fewer than 2 usable series ⇒ null; no measurable pair ⇒ null", () => {
    expect(meanAbsPairwiseCorrelation([[1, 2, 3]])).toBeNull();
    expect(meanAbsPairwiseCorrelation([])).toBeNull();

    expect(meanAbsPairwiseCorrelation([[1, 2, null], [1, null, 3]])).toBeNull();
  });
});

describe("effectiveBreadth (B5) — n_eff = k/(1 + (k−1)·ρ̄), hand-computed", () => {
  test("independent components (ρ̄ = 0) ⇒ the honest maximum k", () => {
    expect(effectiveBreadth(6, 0)).toBe(6);
    expect(effectiveBreadth(4, 0)).toBe(4);
  });
  test("fully-collapsed components (ρ̄ = 1) ⇒ ONE independent judgment", () => {
    expect(effectiveBreadth(6, 1)).toBe(1);
    expect(effectiveBreadth(4, 1)).toBe(1);
  });
  test("the hand cases: k 2, ρ̄ 0.5 ⇒ 4/3; k 4, ρ̄ 0.5 ⇒ 1.6; k 6, ρ̄ 0.8 ⇒ 6/5", () => {
    expect(effectiveBreadth(2, 0.5)).toBeCloseTo(4 / 3, 12);
    expect(effectiveBreadth(4, 0.5)).toBeCloseTo(1.6, 12);
    expect(effectiveBreadth(6, 0.8)).toBeCloseTo(1.2, 12);
  });
  test("the quality-pillar confession from the plan: 6 pillars at ρ̄ = 0.6 ⇒ 6/4 = 1.5", () => {
    expect(effectiveBreadth(6, 0.6)).toBeCloseTo(1.5, 12);
  });
  test("ρ̄ is clamped to [0, 1] (negative correlation never EXCEEDS k — conservative)", () => {
    expect(effectiveBreadth(4, -0.5)).toBe(4);
    expect(effectiveBreadth(4, 1.5)).toBe(1);
  });
  test("k < 2 or unmeasured ρ̄ ⇒ null — the caller omits the penalty entirely (never a guess)", () => {
    expect(effectiveBreadth(1, 0)).toBeNull();
    expect(effectiveBreadth(0, 0.5)).toBeNull();
    expect(effectiveBreadth(4, null)).toBeNull();
    expect(effectiveBreadth(null, 0.5)).toBeNull();
  });
});

describe("bayesian-updates · precisionEnsembleFactors (the C12 ONE definition)", () => {
  test("hand-derived pin: variances [4, 1] → factors [0.5, 2.0] (exactly the clamp edges)", () => {

    const res = precisionEnsembleFactors([4, 1]);
    expect(res).not.toBeNull();
    expect(res!.applied).toBe(true);
    expect(res!.factors[0]).toBeCloseTo(0.5, 10);
    expect(res!.factors[1]).toBeCloseTo(2.0, 10);
  });

  test("hand-derived pin: variances [2, 2] → both factors exactly 1 (equal precision)", () => {
    const res = precisionEnsembleFactors([2, 2]);
    expect(res!.applied).toBe(true);
    expect(res!.factors[0]).toBe(1);
    expect(res!.factors[1]).toBe(1);
  });

  test("scale-free: doubling every variance changes nothing", () => {
    const a = precisionEnsembleFactors([1, 3, 9])!;
    const b = precisionEnsembleFactors([2, 6, 18])!;
    expect(b.factors[0]).toBeCloseTo(a.factors[0], 10);
    expect(b.factors[1]).toBeCloseTo(a.factors[1], 10);
    expect(b.factors[2]).toBeCloseTo(a.factors[2], 10);
  });

  test("unmeasured members keep the neutral factor 1; a single measurement does not engage", () => {
    const one = precisionEnsembleFactors([4, null, null])!;
    expect(one.applied).toBe(false);
    expect(one.factors).toEqual([1, 1, 1]);
    const mixed = precisionEnsembleFactors([4, 1, null])!;
    expect(mixed.applied).toBe(true);
    expect(mixed.factors[2]).toBe(1);
  });

  test("the clamp: a 100:1 variance ratio still stops at [0.5, 2.0]", () => {
    const res = precisionEnsembleFactors([100, 1])!;
    expect(res.factors[0]).toBe(PRECISION_FACTOR_MIN);
    expect(res.factors[1]).toBe(PRECISION_FACTOR_MAX);
  });

  test("guards: empty → null; junk variances (0/NaN/negative) read as unmeasured", () => {
    expect(precisionEnsembleFactors([])).toBeNull();
    const res = precisionEnsembleFactors([0, Number.NaN, 4, 1])!;
    expect(res.applied).toBe(true);
    expect(res.factors[0]).toBe(1);
    expect(res.factors[1]).toBe(1);
    expect(PRECISION_VARIANCE_FLOOR).toBe(1e-6);
  });
});

describe("hierarchicalGrowthPosterior (T4.1) — market → sector → stock", () => {
  test("thin coverage leans on the sector: stock 30 (n=2) vs sector 12 (m=10) vs market 10 → posterior between, weights named", () => {

    const p = hierarchicalGrowthPosterior({
      stockEstimatePct: 30,
      stockNEstimators: 2,
      sectorMedianPct: 12,
      sectorCompanyCount: 10,
      marketMedianPct: 10,
      marketCompanyCount: 50,
    });
    expect(p).not.toBeNull();
    expect(p!.weights.stock).toBeCloseTo(0.2, 9);
    expect(p!.posteriorMeanPct).toBeCloseTo(14.615384615, 6);
    expect(p!.notes.some((n) => n.includes("20% stock"))).toBe(true);
  });

  test("heavy coverage stands alone: stock 20 (n=40) → wStock = 40/48 = 0.8333, posterior ≈ 0.8333×20 + 0.1667×anchor", () => {
    const p = hierarchicalGrowthPosterior({
      stockEstimatePct: 20,
      stockNEstimators: 40,
      sectorMedianPct: 12,
      sectorCompanyCount: 10,
      marketMedianPct: 10,
      marketCompanyCount: 50,
    });
    expect(p!.weights.stock).toBeCloseTo(40 / 48, 9);
    expect(p!.posteriorMeanPct).toBeGreaterThan(18);
    expect(p!.posteriorMeanPct).toBeLessThan(20);
  });

  test("the sd compounds disagreement + sector spread through the level weights (variance-weighted, hand-derived)", () => {

    const p = hierarchicalGrowthPosterior({
      stockEstimatePct: 30,
      stockNEstimators: 2,
      stockDisagreementPct: 10,
      sectorMedianPct: 12,
      sectorCompanyCount: 10,
      sectorSpreadPct: 5,
      marketMedianPct: 10,
      marketCompanyCount: 50,
    });
    expect(p!.posteriorSdPct).toBeCloseTo(Math.sqrt(20), 9);
  });

  test("no stock estimate → null; sector-only shrink when no market median; alone-note when neither level exists", () => {
    expect(hierarchicalGrowthPosterior({ stockEstimatePct: null, sectorMedianPct: 12, marketMedianPct: 10 })).toBeNull();
    const sectorOnly = hierarchicalGrowthPosterior({ stockEstimatePct: 30, stockNEstimators: 2, sectorMedianPct: 12 });
    expect(sectorOnly!.posteriorMeanPct).toBeCloseTo(0.2 * 30 + 0.8 * 12, 9);
    expect(sectorOnly!.notes.some((n) => n.includes("stops at the sector"))).toBe(true);
    const alone = hierarchicalGrowthPosterior({ stockEstimatePct: 30 });
    expect(alone!.posteriorMeanPct).toBe(30);
    expect(alone!.notes.some((n) => n.includes("alone"))).toBe(true);
  });
});
