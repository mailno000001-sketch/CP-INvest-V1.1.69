import { describe, expect, test } from "bun:test";
import {
  fitGpdTail,
  hillEstimator,
  cornishFisherVaRPct,
  expectedShortfallPct,
  EVT_MIN_TAIL_OBS,
} from "@/lib/engine/evt-tails";

function gpdSample(): number[] {
  const rets: number[] = [];
  for (let i = 0; i < 15; i++) rets.push(-11);
  for (let i = 0; i < 5; i++) rets.push(-15);
  for (let i = 0; i < 40; i++) rets.push(-1);
  return rets;
}

describe("fitGpdTail — the POT/GPD method-of-moments fit", () => {
  test("the worked case: excesses 15×1 + 5×5 → ξ = −1/6, β = 7/3, the POT tails", () => {

    const fit = fitGpdTail(gpdSample(), 10)!;
    expect(fit.xi).toBeCloseTo(-1 / 6, 12);
    expect(fit.beta).toBeCloseTo(7 / 3, 12);
    expect(fit.tailP90Pct).toBeCloseTo(-12.545356477999622, 9);
    expect(fit.tailP99Pct).toBeCloseTo(-16.196042214574987, 9);
    expect(fit.nExceedances).toBe(20);
    expect(fit.thresholdPct).toBe(10);
    expect(fit.method).toBe("gpd-pot");
  });

  test("the tail is WORSE than the worst observed loss (the whole point of EVT)", () => {

    const fit = fitGpdTail(gpdSample(), 10)!;
    expect(fit.tailP99Pct).toBeLessThan(-15);
    expect(fit.tailP90Pct).toBeLessThan(-11);
  });

  test("the ξ clamp: a low-variance exceedance set clamps to the −0.2 floor", () => {

    const rets: number[] = [];
    for (let i = 0; i < 10; i++) rets.push(-13);
    for (let i = 0; i < 10; i++) rets.push(-16);
    for (let i = 0; i < 40; i++) rets.push(-1);
    const fit = fitGpdTail(rets, 10)!;
    expect(fit.xi).toBeCloseTo(-0.2, 12);
    expect(fit.beta).toBeCloseTo(5.4, 12);
  });

  test("constant exceedances (s² = 0) → null — no shape to estimate", () => {
    const rets: number[] = [];
    for (let i = 0; i < 30; i++) rets.push(-15);
    for (let i = 0; i < 30; i++) rets.push(-1);
    expect(fitGpdTail(rets, 10)).toBeNull();
  });

  test("null-honesty: < 20 exceedances, < 40 total returns, junk threshold", () => {
    const few: number[] = [];
    for (let i = 0; i < 10; i++) few.push(-15);
    for (let i = 0; i < 40; i++) few.push(-1);
    expect(fitGpdTail(few, 10)).toBeNull();
    expect(EVT_MIN_TAIL_OBS).toBe(20);
    expect(fitGpdTail(gdpSmall(), 10)).toBeNull();
    expect(fitGpdTail(gpdSample(), 0)).toBeNull();
    expect(fitGpdTail(gpdSample(), 51)).toBeNull();
    expect(fitGpdTail(gpdSample(), Number.NaN)).toBeNull();
  });
});

function gdpSmall(): number[] {
  const rets: number[] = [];
  for (let i = 0; i < 20; i++) rets.push(-15);
  for (let i = 0; i < 10; i++) rets.push(-1);
  return rets;
}

describe("hillEstimator — the tail index over the k largest", () => {
  test("the Zipf ladder [27720, 13860, …, 2520] (Pareto α=1) with k=10 → ξ̂ ≈ 0.8875", () => {

    const zipf: number[] = [];
    for (let i = 1; i <= 11; i++) zipf.push(27720 / i);
    expect(hillEstimator(zipf, 10)).toBeCloseTo(0.8874540154908189, 12);
  });

  test("guards: k < 10, k = n, non-positive losses, tiny samples → null", () => {
    const losses = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(hillEstimator(losses, 9)).toBeNull();
    expect(hillEstimator(losses, 30)).toBeNull();
    expect(hillEstimator([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5])).toBeNull();
    expect(hillEstimator([1, 2, 3])).toBeNull();
    expect(hillEstimator([5, 0, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])).toBeNull();
  });

  test("junk is dropped, never propagated", () => {
    const losses = [null, Number.NaN, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as Array<number | null>;

    expect(hillEstimator(losses)).toBeNull();
  });
});

describe("cornishFisherVaRPct — the skew/kurtosis-corrected quantile", () => {
  test("the symmetric reduction: S = 0, K = 0 → VaR = −z·σ exactly", () => {

    const sample: number[] = [3, -3];
    for (let i = 0; i < 22; i++) sample.push(i % 2 === 0 ? 1 : -1);
    expect(sample.length).toBe(24);
    const var99 = cornishFisherVaRPct(sample, 99)!;
    expect(var99).toBeCloseTo(-3.0033021916632845, 9);
  });

  test("negative skew makes the VaR WORSE (the CF correction bites)", () => {

    const symmetric: number[] = [3, -3];
    for (let i = 0; i < 22; i++) symmetric.push(i % 2 === 0 ? 1 : -1);
    const leftFat: number[] = [-3, -3, -3, 3];
    for (let i = 0; i < 20; i++) leftFat.push(i % 2 === 0 ? 1 : -1);
    const a = cornishFisherVaRPct(symmetric, 99)!;
    const b = cornishFisherVaRPct(leftFat, 99)!;
    expect(b).toBeLessThan(a);
  });

  test("guards: n < 20, confidence outside (90, 99.9], CF-grade tails", () => {
    const sample: number[] = [3, -3];
    for (let i = 0; i < 22; i++) sample.push(i % 2 === 0 ? 1 : -1);
    expect(cornishFisherVaRPct(sample.slice(0, 19), 99)).toBeNull();
    expect(cornishFisherVaRPct(sample, 90)).toBeNull();
    expect(cornishFisherVaRPct(sample, 99.95)).toBeNull();
    expect(cornishFisherVaRPct(sample, Number.NaN)).toBeNull();

    const wild: number[] = [-100];
    for (let i = 0; i < 30; i++) wild.push(1);
    expect(cornishFisherVaRPct(wild, 99)).toBeNull();
  });
});

describe("expectedShortfallPct — the empirical conditional tail mean", () => {
  test("[−1..−20]: the three hand-computed confidence levels", () => {

    const seq: number[] = [];
    for (let i = 1; i <= 20; i++) seq.push(-i);
    expect(expectedShortfallPct(seq, 97.5)).toBeCloseTo(-20, 12);
    expect(expectedShortfallPct(seq, 90)).toBeCloseTo(-19.5, 12);
    expect(expectedShortfallPct(seq, 80)).toBeCloseTo(-18.5, 12);
  });

  test("ES is at least as bad as the matching quantile (tail mean ≤ boundary)", () => {
    const seq: number[] = [];
    for (let i = 1; i <= 40; i++) seq.push(-i);
    const es = expectedShortfallPct(seq, 95)!;
    expect(es).toBeLessThanOrEqual(-38);
  });

  test("guards: n < 20, confidence outside (50, 99.9], nothing below the quantile", () => {
    expect(expectedShortfallPct([1, 2, 3], 97.5)).toBeNull();
    const seq: number[] = [];
    for (let i = 1; i <= 20; i++) seq.push(-i);
    expect(expectedShortfallPct(seq, 50)).toBeNull();
    expect(expectedShortfallPct(seq, 99.95)).toBeNull();

    expect(expectedShortfallPct(new Array(25).fill(5), 97.5)).toBeNull();
  });
});
