import { describe, expect, test } from "bun:test";
import {
  cleanseCorrelation,
  ledoitWolfShrinkage,
  marchenkoPasturEdge,
  LW_MIN_N,
  LW_MIN_T,
} from "../../src/lib/engine/correlation-cleansing";
import { mulberry32 } from "../../src/lib/engine/monte-carlo-bands";
import { correlation, mean, sampleStdev } from "../../src/lib/engine/math";
import { jacobiEigenvalues } from "../../src/lib/engine/factor-correlation";

function seededNormals(seed: number): () => number {
  const rand = mulberry32(seed);
  return () => Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
}

function noisePanel(T: number, N: number, seed: number): number[][] {
  const g = seededNormals(seed);
  return Array.from({ length: T }, () => Array.from({ length: N }, () => g()));
}

function blockPanel(): number[][] {
  const signs = {
    A: [1, 1, -1, -1],
    B: [1, -1, -1, -1],
    C: [1, -1, -1, 1],
  } as const;
  return Array.from({ length: 36 }, (_, t) => {
    const b = Math.floor(t / 9);
    return [signs.A[b]!, signs.B[b]!, signs.C[b]!];
  });
}

function orthogonalPanel(): number[][] {
  return Array.from({ length: 36 }, (_, t) => {
    const m = t % 4;
    const X = [1, -1, 1, -1];
    const Y = [1, 1, -1, -1];
    const Z = [1, -1, -1, 1];
    return [X[m]!, Y[m]!, Z[m]!];
  });
}

function factorPanel(): number[][] {
  const loads = [0.9, 0.8, 0.7, 0.6, 0.5];
  const gf = seededNormals(11);
  const gn = seededNormals(10011);
  return Array.from({ length: 120 }, () => {
    const f = gf();
    return loads.map((l) => l * f + 0.2 * gn());
  });
}

describe("CORRELATION CLEANSING — constants + the Marchenko-Pastur edge (exact)", () => {
  test("floors pinned: T ≥ 36 (three years monthly), N ≥ 3", () => {
    expect(LW_MIN_T).toBe(36);
    expect(LW_MIN_N).toBe(3);
  });

  test("marchenkoPasturEdge(0.25) = {0.25, 2.25} EXACTLY; q = 1 → {0, 4}", () => {

    const edge = marchenkoPasturEdge(0.25)!;
    expect(edge).not.toBeNull();
    expect(edge.lambdaMinus).toBe(0.25);
    expect(edge.lambdaPlus).toBe(2.25);

    const one = marchenkoPasturEdge(1)!;
    expect(one.lambdaMinus).toBe(0);
    expect(one.lambdaPlus).toBe(4);

    expect(marchenkoPasturEdge(0.04)!.lambdaPlus).toBeLessThan(marchenkoPasturEdge(0.25)!.lambdaPlus);
  });

  test("a non-finite or non-positive q is a caller bug — refused, never numbered", () => {
    expect(marchenkoPasturEdge(0)).toBeNull();
    expect(marchenkoPasturEdge(-0.1)).toBeNull();
    expect(marchenkoPasturEdge(Number.NaN)).toBeNull();
    expect(marchenkoPasturEdge(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("CORRELATION CLEANSING — Ledoit-Wolf on the hand-derived 3×36 block design", () => {
  test("the sample correlations: r_AB = r_BC = 1/√3 (B's mean is −1/2!), r_AC = 0", () => {

    const r = cleanseCorrelation(blockPanel())!;
    expect(r.original[0]![1]).toBeCloseTo(1 / Math.sqrt(3), 12);
    expect(r.original[1]![2]).toBeCloseTo(1 / Math.sqrt(3), 12);
    expect(r.original[0]![2]).toBe(0);
    expect(r.original[0]![0]).toBe(1);
    expect(r.original[1]![1]).toBe(1);
  });

  test("δ = 22063/186624 ≈ 0.118222 and shrunk r_AB = (1−δ)/√3 ≈ 0.509095 — hand fractions", () => {

    const lw = ledoitWolfShrinkage(blockPanel())!;
    expect(lw).not.toBeNull();
    expect(lw.target).toBe("identity");
    expect(lw.intensity).toBeGreaterThanOrEqual(0);
    expect(lw.intensity).toBeLessThanOrEqual(1);
    expect(lw.intensity).toBeCloseTo(22063 / 186624, 12);
    expect(lw.shrunk[0]![1]).toBeCloseTo((1 - 22063 / 186624) / Math.sqrt(3), 12);
    expect(lw.shrunk[1]![2]).toBeCloseTo((1 - 22063 / 186624) / Math.sqrt(3), 12);

    expect(lw.shrunk[0]![2]).toBe(0);

    for (let i = 0; i < 3; i++) expect(lw.shrunk[i]![i]).toBeCloseTo(1, 15);
  });

  test("BRUTE-FORCE cross-check: the paper's direct outer-product b̂² gives the same δ (to the ulp)", () => {

    const panel = blockPanel();
    const T = 36;
    const N = 3;
    const cols = [0, 1, 2].map((j) => panel.map((row) => row[j]!));
    const z = cols.map((c) => {
      const m = mean(c)!;
      const sd = sampleStdev(c)!;
      return c.map((v) => (v - m) / sd);
    });

    const S = Array.from({ length: N }, (_, i) =>
      Array.from({ length: N }, (_, j) => z[i]!.reduce((s, v, t) => s + v * z[j]![t]!, 0) / (T - 1)),
    );
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        expect(S[i]![j]).toBeCloseTo(correlation(cols[i]!, cols[j]!)!, 12);
      }
    }

    let b2Direct = 0;
    for (let t = 0; t < T; t++) {
      let acc = 0;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) acc += (z[i]![t]! * z[j]![t]! - S[i]![j]!) ** 2;
      }
      b2Direct += acc / N;
    }
    b2Direct /= T * T;
    let d2Direct = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) d2Direct += (S[i]![j]! - (i === j ? 1 : 0)) ** 2;
    }
    d2Direct /= N;
    const deltaDirect = Math.min(1, Math.max(0, b2Direct / d2Direct));
    const engine = ledoitWolfShrinkage(panel)!;
    expect(deltaDirect).toBeCloseTo(22063 / 186624, 12);
    expect(engine.intensity).toBeCloseTo(deltaDirect, 12);
  });

  test("the orthogonal design: S = I exactly → d̂² = 0 → δ = 0, shrunk = I", () => {

    const lw = ledoitWolfShrinkage(orthogonalPanel())!;
    expect(lw.intensity).toBe(0);
    expect(lw.shrunk).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
  });
});

describe("CORRELATION CLEANSING — the MP clip on PURE seeded noise (3 × T = 100)", () => {
  test("all eigenvalues below λ+ → the clip flattens to I; effective rank RISES to exactly 3", () => {

    const r = cleanseCorrelation(noisePanel(100, 3, 7))!;
    expect(r).not.toBeNull();

    expect(r.mpEdge.lambdaMinus).toBeCloseTo(0.683589838486, 12);
    expect(r.mpEdge.lambdaPlus).toBeCloseTo(1.376410161514, 12);

    const eigenvalues = [...jacobiEigenvalues(r.original)].sort((a, b) => b - a);
    expect(eigenvalues).toHaveLength(3);
    expect(eigenvalues[0]).toBeCloseTo(1.106052588733, 9);
    expect(eigenvalues[1]).toBeCloseTo(0.995460462202, 9);
    expect(eigenvalues[2]).toBeCloseTo(0.898486949065, 9);
    for (const l of eigenvalues) expect(l).toBeLessThan(r.mpEdge.lambdaPlus);

    expect(r.noiseEigenvalueFraction).toBe(1);

    expect(r.original[0]![1]).toBeCloseTo(-0.0527197092015, 12);
    expect(r.original[0]![2]).toBeCloseTo(0.0893310699209, 12);
    expect(r.original[1]![2]).toBeCloseTo(-0.00518858879975, 12);

    expect(r.cleansed[0]![0]).toBe(1);
    expect(r.cleansed[1]![1]).toBe(1);
    expect(r.cleansed[2]![2]).toBe(1);
    expect(Math.abs(r.cleansed[0]![1]!)).toBeLessThan(1e-12);
    expect(Math.abs(r.cleansed[0]![2]!)).toBeLessThan(1e-12);
    expect(Math.abs(r.cleansed[1]![2]!)).toBeLessThan(1e-12);
    for (const l of jacobiEigenvalues(r.cleansed)) expect(l).toBeCloseTo(1, 9);

    expect(r.effectiveRankBefore).toBeCloseTo(2.978581360508, 9);
    expect(r.effectiveRankBefore).toBeLessThan(3);
    expect(r.effectiveRankAfter).toBeCloseTo(3, 9);
    expect(r.effectiveRankAfter).toBeGreaterThan(r.effectiveRankBefore);

    expect(r.shrinkageIntensity).toBe(1);

    expect(r.note).toContain("3 of 3 eigenvalues (100.0%) below λ+");
    expect(r.note).toContain("replaced by their average 1.0000");
    expect(r.note).toContain("2.979 before → 3.000 after");
  });

  test("a different seed (mulberry32(42)) — same story, pinned: rank 2.986899745 → 3", () => {

    const r = cleanseCorrelation(noisePanel(100, 3, 42))!;
    expect(r.noiseEigenvalueFraction).toBe(1);
    expect(r.effectiveRankBefore).toBeCloseTo(2.986899745, 9);
    expect(r.effectiveRankAfter).toBeCloseTo(3, 9);
    expect(r.shrinkageIntensity).toBe(1);
  });
});

describe("CORRELATION CLEANSING — the planted factor SURVIVES (T = 120, N = 5)", () => {
  test("top eigenvalue 4.6885 > λ+ = 1.4499; noiseEigenvalueFraction = 4/5; rank ≈ 1.14", () => {

    const r = cleanseCorrelation(factorPanel())!;
    expect(r).not.toBeNull();
    expect(r.mpEdge.lambdaPlus).toBeCloseTo(1.449914957131, 12);
    const eigenvalues = [...jacobiEigenvalues(r.original)].sort((a, b) => b - a);
    expect(eigenvalues[0]).toBeCloseTo(4.688524744434, 9);
    expect(eigenvalues[0]).toBeGreaterThan(r.mpEdge.lambdaPlus);
    for (const l of eigenvalues.slice(1)) expect(l).toBeLessThan(r.mpEdge.lambdaPlus);

    expect(r.noiseEigenvalueFraction).toBeCloseTo(4 / 5, 12);

    expect(r.original[0]![1]).toBeCloseTo(0.954018174834, 12);
    expect(r.cleansed[0]![1]).toBeGreaterThan(0.9);

    expect(r.effectiveRankBefore).toBeCloseTo(1.135877030201, 9);

    expect(r.effectiveRankAfter).toBeCloseTo(1.136065713470, 9);

    expect(r.shrinkageIntensity).toBeCloseTo(0.018067307211, 9);
    expect(r.shrinkageIntensity).toBeLessThan(1);

    const cleansedEigs = [...jacobiEigenvalues(r.cleansed)].sort((a, b) => b - a);
    expect(cleansedEigs[0]).toBeCloseTo(4.688442994, 6);

    for (let i = 0; i < 5; i++) expect(r.cleansed[i]![i]).toBe(1);
  });
});

describe("CORRELATION CLEANSING — the block design through the full clip (structure survives)", () => {
  test("eigenvalues 1, 1±√(2/3): the top 1.8165 > λ+ = 1.6607 → noiseFrac = 2/3, rank 27/13", () => {

    const r = cleanseCorrelation(blockPanel())!;
    expect(r.mpEdge.lambdaPlus).toBeCloseTo(1.660683602523, 12);
    const eigenvalues = [...jacobiEigenvalues(r.original)].sort((a, b) => b - a);
    expect(eigenvalues[0]).toBeCloseTo(1 + Math.sqrt(2 / 3), 12);
    expect(eigenvalues[1]).toBeCloseTo(1, 12);
    expect(eigenvalues[2]).toBeCloseTo(1 - Math.sqrt(2 / 3), 12);
    expect(eigenvalues[0]).toBeGreaterThan(r.mpEdge.lambdaPlus);
    expect(eigenvalues[1]).toBeLessThan(r.mpEdge.lambdaPlus);
    expect(r.noiseEigenvalueFraction).toBeCloseTo(2 / 3, 12);
    expect(r.effectiveRankBefore).toBeCloseTo(27 / 13, 12);

    expect(r.effectiveRankAfter).toBeCloseTo(2.292292140690, 9);
    expect(r.effectiveRankAfter).toBeGreaterThan(r.effectiveRankBefore);

    expect(r.shrinkageIntensity).toBeCloseTo(22063 / 186624, 12);
    expect(r.note).toContain("2 of 3 eigenvalues (66.7%) below λ+");
  });

  test("the orthogonal design: nothing to clip (all eigenvalues 1 < λ+ = 1.6607), rank 3 → 3", () => {
    const r = cleanseCorrelation(orthogonalPanel())!;
    expect(r.noiseEigenvalueFraction).toBe(1);
    expect(r.effectiveRankBefore).toBe(3);
    expect(r.effectiveRankAfter).toBeCloseTo(3, 12);
    expect(r.cleansed).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(r.shrinkageIntensity).toBe(0);
  });
});

describe("CORRELATION CLEANSING — floors and null-honesty", () => {
  test("T = 30 → null (the LW_MIN_T = 36 floor); T = 35 → null; T = 36 computes", () => {

    expect(ledoitWolfShrinkage(noisePanel(30, 3, 1))).toBeNull();
    expect(cleanseCorrelation(noisePanel(30, 3, 1))).toBeNull();
    expect(ledoitWolfShrinkage(noisePanel(35, 3, 1))).toBeNull();
    expect(cleanseCorrelation(noisePanel(35, 3, 1))).toBeNull();
    expect(ledoitWolfShrinkage(noisePanel(36, 3, 1))).not.toBeNull();
    expect(cleanseCorrelation(noisePanel(36, 3, 1))).not.toBeNull();
  });

  test("N = 2 → null (LW_MIN_N: one correlation number, no eigen-structure); N > T−2 → null", () => {
    expect(ledoitWolfShrinkage(noisePanel(60, 2, 3))).toBeNull();
    expect(cleanseCorrelation(noisePanel(60, 2, 3))).toBeNull();

    expect(ledoitWolfShrinkage(noisePanel(36, 35, 3))).toBeNull();
    expect(cleanseCorrelation(noisePanel(36, 35, 3))).toBeNull();
  });

  test("ragged / non-finite / empty / constant-column panels → null (never a fabricated 0)", () => {
    expect(ledoitWolfShrinkage([])).toBeNull();
    expect(cleanseCorrelation([])).toBeNull();
    expect(ledoitWolfShrinkage([[1, 2, 3], [4, 5]] as never)).toBeNull();
    expect(cleanseCorrelation([[1, 2, 3], [4, 5]] as never)).toBeNull();
    expect(ledoitWolfShrinkage([[1, 2, Number.NaN], [4, 5, 6]] as never)).toBeNull();
    expect(cleanseCorrelation([[1, 2, Number.NaN], [4, 5, 6]] as never)).toBeNull();

    const withFlat = Array.from({ length: 40 }, (_, t) => [t % 7, 5, (t % 5) + 1]);
    expect(ledoitWolfShrinkage(withFlat)).toBeNull();
    expect(cleanseCorrelation(withFlat)).toBeNull();
    expect(ledoitWolfShrinkage(undefined as never)).toBeNull();
    expect(cleanseCorrelation(undefined as never)).toBeNull();
  });

  test("the intensity is capped into [0,1] and the shrunk matrix stays a correlation matrix on every fixture", () => {

    for (const panel of [noisePanel(100, 3, 7), factorPanel(), blockPanel(), orthogonalPanel()]) {
      const lw = ledoitWolfShrinkage(panel)!;
      expect(lw.intensity).toBeGreaterThanOrEqual(0);
      expect(lw.intensity).toBeLessThanOrEqual(1);
      expect(lw.target).toBe("identity");
      for (let i = 0; i < lw.shrunk.length; i++) {
        expect(lw.shrunk[i]![i]).toBeCloseTo(1, 15);
        for (let j = 0; j < lw.shrunk.length; j++) {
          expect(lw.shrunk[i]![j]).toBeGreaterThanOrEqual(-1);
          expect(lw.shrunk[i]![j]).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe("CORRELATION CLEANSING — determinism", () => {
  test("same seeded panel twice → deep-equal output (pinned seeds, no clock, no randomness)", () => {
    const a = cleanseCorrelation(factorPanel());
    const b = cleanseCorrelation(factorPanel());
    expect(b).not.toBeNull();
    expect(a).toEqual(b);
    const x = ledoitWolfShrinkage(noisePanel(100, 3, 7));
    const y = ledoitWolfShrinkage(noisePanel(100, 3, 7));
    expect(x).toEqual(y);
  });
});
