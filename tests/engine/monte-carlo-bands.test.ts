import { describe, expect, test } from "bun:test";
import {
  mulberry32,
  simulateForwardPaths,
  describeDistribution,
} from "@/lib/engine/monte-carlo-bands";

describe("mulberry32 — the terminal's ONE deterministic PRNG", () => {
  test("the canonical reference sequence for seed 42", () => {

    const rng = mulberry32(42);
    const out = [rng(), rng(), rng(), rng(), rng()];
    expect(out[0]).toBeCloseTo(0.6011037519201636, 15);
    expect(out[1]).toBeCloseTo(0.44829055899754167, 15);
    expect(out[2]).toBeCloseTo(0.8524657934904099, 15);
    expect(out[3]).toBeCloseTo(0.6697340414393693, 15);
    expect(out[4]).toBeCloseTo(0.17481389874592423, 15);
  });

  test("every draw in [0, 1); distinct seeds → distinct streams", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const aVals: number[] = [];
    for (let i = 0; i < 200; i++) {
      const v = a();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      aVals.push(v);
    }
    const bFirst = b();
    expect(aVals.slice(0, 200)).not.toContain(bFirst);
  });
});

describe("simulateForwardPaths — the deterministic distribution", () => {
  test("reproducibility: the same seed → the byte-identical result object", () => {
    const opts = { driftAnnualPct: 15, volAnnualPct: 25, paths: 2000, seed: 7 } as const;
    const a = simulateForwardPaths(opts);
    const b = simulateForwardPaths(opts);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  test("the seed-7 pin: p50 ≈ 15.28 with strictly ordered quantiles and a sane pLoss", () => {

    const mc = simulateForwardPaths({ driftAnnualPct: 15, volAnnualPct: 25, paths: 5000, seed: 7 })!;
    expect(mc.p50Pct).toBeCloseTo(15.27695068419842, 8);
    expect(mc.p10Pct).toBeCloseTo(-10.344, 2);
    expect(mc.p90Pct).toBeCloseTo(48.741, 2);
    expect(mc.pLoss).toBeCloseTo(0.233, 4);
    expect(mc.p10Pct).toBeLessThan(mc.p25Pct!);
    expect(mc.p25Pct).toBeLessThan(mc.p50Pct);
    expect(mc.p50Pct).toBeLessThan(mc.p75Pct!);
    expect(mc.p75Pct).toBeLessThan(mc.p90Pct);
    expect(mc.minPct).toBeLessThan(mc.p10Pct);
    expect(mc.maxPct).toBeGreaterThan(mc.p90Pct);
    expect(mc.paths).toBe(5000);

    for (const v of Object.values(mc)) expect(Number.isFinite(v)).toBe(true);
  });

  test("fat tails present: t₅ innovations leave POSITIVE excess kurtosis at wide vol", () => {

    const fat = simulateForwardPaths({ driftAnnualPct: 0, volAnnualPct: 60, paths: 5000, seed: 3 })!;
    expect(fat.excessKurtosis).toBeGreaterThan(3);
    expect(fat.excessKurtosis).toBeCloseTo(6.3413, 2);
  });

  test("the jump layer: 12 jumps/yr at −10% each drags the mean deep negative; the same seed without jumps sits at ~0", () => {

    const withJumps = simulateForwardPaths({
      driftAnnualPct: 0, volAnnualPct: 1, paths: 3000, seed: 5,
      jumps: { intensityPerYear: 12, meanPct: -10, stdevPct: 2 },
    })!;
    const noJumps = simulateForwardPaths({ driftAnnualPct: 0, volAnnualPct: 1, paths: 3000, seed: 5 })!;
    expect(withJumps.meanPct).toBeCloseTo(-68.318, 2);
    expect(Math.abs(noJumps.meanPct)).toBeLessThan(1);
    expect(withJumps.p90Pct).toBeLessThan(0);
  });

  test("one month, one path-scale sanity: months=1 at drift 0 → tight near-zero spread", () => {

    const mc = simulateForwardPaths({ driftAnnualPct: 0, volAnnualPct: 10, months: 1, paths: 5000, seed: 11 })!;
    expect(mc.p50Pct).toBeCloseTo(0, 1);
    expect(mc.p10Pct).toBeGreaterThan(-5);
    expect(mc.p10Pct).toBeLessThan(-2.5);
    expect(mc.p90Pct).toBeGreaterThan(2.5);
    expect(mc.p90Pct).toBeLessThan(5);
  });
});

describe("simulateForwardPaths — the guard battery (null-honest)", () => {
  test("vol outside (0, 200] → null", () => {
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 0 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: -5 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 250 })).toBeNull();
  });

  test("drift outside [−95, 200] → null", () => {
    expect(simulateForwardPaths({ driftAnnualPct: -99, volAnnualPct: 20 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 250, volAnnualPct: 20 })).toBeNull();
  });

  test("months outside [1, 24] or non-integer → null", () => {
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, months: 0 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, months: 25 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, months: 1.5 })).toBeNull();
  });

  test("paths outside [1000, 100000] or non-integer → null", () => {
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, paths: 999 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, paths: 200000 })).toBeNull();
  });

  test("dof outside [2, 50] or non-integer → null", () => {
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, dof: 1 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, dof: 60 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, dof: 5.5 })).toBeNull();
  });

  test("junk jumps → null; junk numerics → null", () => {
    expect(
      simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, jumps: { intensityPerYear: 61, meanPct: -10, stdevPct: 2 } }),
    ).toBeNull();
    expect(
      simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, jumps: { intensityPerYear: 12, meanPct: -60, stdevPct: 2 } }),
    ).toBeNull();
    expect(
      simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, jumps: { intensityPerYear: 12, meanPct: -10, stdevPct: 0 } }),
    ).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: Number.NaN, volAnnualPct: 20 })).toBeNull();
    expect(simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe("describeDistribution — the ONE stats definition (Rule 25.2)", () => {
  test("the [1..20] uniform: every percentile hand-derived (type-7)", () => {

    const seq: number[] = [];
    for (let i = 1; i <= 20; i++) seq.push(i);
    const d = describeDistribution(seq)!;
    expect(d.p10Pct).toBeCloseTo(2.9, 12);
    expect(d.p25Pct).toBeCloseTo(5.75, 12);
    expect(d.p50Pct).toBeCloseTo(10.5, 12);
    expect(d.p75Pct).toBeCloseTo(15.25, 12);
    expect(d.p90Pct).toBeCloseTo(18.1, 12);
    expect(d.pLoss).toBe(0);
    expect(d.meanPct).toBeCloseTo(10.5, 12);
    expect(d.stdevPct).toBeCloseTo(5.916079783099616, 12);
    expect(d.skewness).toBeCloseTo(0, 12);
    expect(d.excessKurtosis).toBeCloseTo(-1.2, 12);
    expect(d.minPct).toBe(1);
    expect(d.maxPct).toBe(20);
    expect(d.paths).toBe(20);
  });

  test("pLoss over a half-negative sample: [−5..−1, 1..5] → 0.5", () => {
    const seq: number[] = [];
    for (let i = 1; i <= 5; i++) seq.push(-i, i);
    const d = describeDistribution(seq)!;
    expect(d.pLoss).toBeCloseTo(0.5, 12);
  });

  test("null-honesty: < 10 values, empty, all-junk → null", () => {
    expect(describeDistribution([])).toBeNull();
    expect(describeDistribution([1, 2, 3])).toBeNull();
    expect(describeDistribution([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeNull();
    expect(describeDistribution([1, null, 2, Number.NaN, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as Array<number | null>)).not.toBeNull();
    expect(describeDistribution(new Array(15).fill(Number.NaN))).toBeNull();
  });
});

describe("simulateForwardPaths — the C11 input-uncertainty layer", () => {
  test("byte-compat: absent inputUncertainty → the EXACT legacy stream (no blocks, no extra draws)", () => {

    const base = simulateForwardPaths({ driftAnnualPct: 15, volAnnualPct: 25, paths: 5000, seed: 7 })!;
    expect(base.p50Pct).toBeCloseTo(15.27695068419842, 8);
    expect(base.p10Pct).toBeCloseTo(-10.344, 2);
    expect(base.p90Pct).toBeCloseTo(48.741, 2);
    expect(base.pLoss).toBeCloseTo(0.233, 4);
    expect(base.paramVarianceSharePct).toBeUndefined();
    expect(base.inputUncertainty).toBeUndefined();

    const asNull = simulateForwardPaths({ driftAnnualPct: 15, volAnnualPct: 25, paths: 5000, seed: 7, inputUncertainty: null })!;
    expect(JSON.stringify(asNull)).toBe(JSON.stringify(base));
  });

  test("the blocked design: 20 blocks × floor(paths/20); the result reports the ACTUAL count", () => {
    const res = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 30,
      paths: 10000,
      seed: 42,
      inputUncertainty: { driftSigmaAnnualPct: 4.5 },
    })!;
    expect(res).not.toBeNull();
    expect(res.paths).toBe(10000);
    expect(res.inputUncertainty).toEqual({ driftSigmaAnnualPct: 4.5, volRelSigma: 0 });

    const again = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 30,
      paths: 10000,
      seed: 42,
      inputUncertainty: { driftSigmaAnnualPct: 4.5 },
    })!;
    expect(again.paramVarianceSharePct).toBe(res.paramVarianceSharePct);
    expect(again.p50Pct).toBe(res.p50Pct);
  });

  test("drift uncertainty WIDENS the distribution honestly (p10 lower, p90 higher, share > 0)", () => {
    const point = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7 })!;
    const uncertain = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 20,
      seed: 7,
      inputUncertainty: { driftSigmaAnnualPct: 9 },
    })!;
    expect(uncertain.p10Pct).toBeLessThan(point.p10Pct);
    expect(uncertain.p90Pct).toBeGreaterThan(point.p90Pct);
    expect(uncertain.stdevPct).toBeGreaterThan(point.stdevPct);
    expect(uncertain.paramVarianceSharePct!).toBeGreaterThan(0);
    expect(uncertain.paramVarianceSharePct!).toBeLessThanOrEqual(100);

    expect(uncertain.paramVarianceSharePct!).toBeGreaterThan(5);
  });

  test("a tiny drift σ converges toward the point-input simulation", () => {
    const point = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7 })!;
    const tiny = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 20,
      seed: 7,
      inputUncertainty: { driftSigmaAnnualPct: 0.01 },
    })!;
    expect(tiny.paramVarianceSharePct!).toBeLessThan(1);
    expect(Math.abs(tiny.p50Pct - point.p50Pct)).toBeLessThan(1);
  });

  test("the vol channel: volRelSigma > 0 widens further; guards reject out-of-band σ", () => {
    const driftOnly = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 20,
      seed: 7,
      inputUncertainty: { driftSigmaAnnualPct: 5 },
    })!;
    const withVol = simulateForwardPaths({
      driftAnnualPct: 10,
      volAnnualPct: 20,
      seed: 7,
      inputUncertainty: { driftSigmaAnnualPct: 5, volRelSigma: 0.3 },
    })!;
    expect(withVol.stdevPct).toBeGreaterThan(driftOnly.stdevPct);
    expect(withVol.inputUncertainty).toEqual({ driftSigmaAnnualPct: 5, volRelSigma: 0.3 });

    const bad1 = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7, inputUncertainty: { driftSigmaAnnualPct: 0 } })!;
    const bad2 = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7, inputUncertainty: { driftSigmaAnnualPct: 75 } })!;
    const bad3 = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7, inputUncertainty: { driftSigmaAnnualPct: 5, volRelSigma: 1.5 } })!;
    for (const b of [bad1, bad2, bad3]) {
      expect(b.paramVarianceSharePct).toBeUndefined();
      expect(b.p10Pct).toBe(point0.p10Pct);
    }
  });

  test("a drawn drift is clamped to the engine's own bounds (−95..200), never NaN", () => {

    const res = simulateForwardPaths({
      driftAnnualPct: 190,
      volAnnualPct: 30,
      seed: 3,
      inputUncertainty: { driftSigmaAnnualPct: 50 },
    })!;
    expect(Number.isFinite(res.p50Pct)).toBe(true);
    expect(Number.isFinite(res.stdevPct)).toBe(true);

    const res2 = simulateForwardPaths({
      driftAnnualPct: -90,
      volAnnualPct: 30,
      seed: 3,
      inputUncertainty: { driftSigmaAnnualPct: 50 },
    })!;
    expect(Number.isFinite(res2.p50Pct)).toBe(true);
  });
});

const point0 = simulateForwardPaths({ driftAnnualPct: 10, volAnnualPct: 20, seed: 7 })!;
