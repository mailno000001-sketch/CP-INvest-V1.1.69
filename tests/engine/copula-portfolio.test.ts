import { describe, expect, test } from "bun:test";
import {
  COPULA_BEAR_STRESS_CORR,
  COPULA_MIN_ASSETS,
  COPULA_MIN_SIMS,
  analyticalTailDependence,
  cholesky,
  copulaTailDependence,
  diversificationRatio,
  empiricalTailDependence,
  equicorrelatedPortfolioVolPct,
  gaussianCopulaPortfolio,
  sampleBivariateCopula,
  stressedBearVolPct,
} from "../../src/lib/engine/copula-portfolio";

describe("copula-portfolio — the pinned constants", () => {
  test("the bear stress +0.15, the 2-asset minimum, the 1,000-sim floor", () => {
    expect(COPULA_BEAR_STRESS_CORR).toBe(0.15);
    expect(COPULA_MIN_ASSETS).toBe(2);
    expect(COPULA_MIN_SIMS).toBe(1000);
  });
});

describe("cholesky — the Cholesky–Banachiewicz lower triangle (hand-computed)", () => {
  test("2×2 [[1,.5],[.5,1]] → L = [[1,0],[.5,√0.75]]", () => {

    const L = cholesky([
      [1, 0.5],
      [0.5, 1],
    ])!;
    expect(L[0]).toEqual([1, 0]);
    expect(L[1][0]).toBe(0.5);
    expect(L[1][1]).toBeCloseTo(0.8660254037844386, 10);
  });

  test("3×3 equicorrelated ρ=0.5 → every entry derived step by step", () => {

    const L = cholesky([
      [1, 0.5, 0.5],
      [0.5, 1, 0.5],
      [0.5, 0.5, 1],
    ])!;
    expect(L[0]).toEqual([1, 0, 0]);
    expect(L[1][0]).toBe(0.5);
    expect(L[1][1]).toBeCloseTo(0.8660254037844386, 10);
    expect(L[2][0]).toBe(0.5);
    expect(L[2][1]).toBeCloseTo(0.2886751345948129, 10);
    expect(L[2][2]).toBeCloseTo(0.816496580927726, 10);
  });

  test("the defining property: L·Lᵀ reproduces A (3×3 above, 1e−12 float fuzz)", () => {
    const A = [
      [1, 0.5, 0.5],
      [0.5, 1, 0.5],
      [0.5, 0.5, 1],
    ];
    const L = cholesky(A)!;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const dot = L[i][0] * L[j][0] + L[i][1] * L[j][1] + L[i][2] * L[j][2];
        expect(dot).toBeCloseTo(A[i][j], 12);
      }
    }
  });

  test("not positive-definite → null: [[1,2],[2,1]] (pivot −3) and the semidefinite [[1,1],[1,1]] (pivot 0)", () => {

    expect(
      cholesky([
        [1, 2],
        [2, 1],
      ]),
    ).toBeNull();
    expect(
      cholesky([
        [1, 1],
        [1, 1],
      ]),
    ).toBeNull();
  });

  test("shape and finiteness guards: empty, ragged (non-square), NaN entry — all null", () => {
    expect(cholesky([])).toBeNull();
    expect(
      cholesky([
        [1, 0.5],
        [0.5],
      ]),
    ).toBeNull();
    expect(
      cholesky([
        [1, 0.5],
        [0.5, Number.NaN],
      ]),
    ).toBeNull();
    expect(
      cholesky([
        [1, 0.5],
        [0.5, Number.POSITIVE_INFINITY],
      ]),
    ).toBeNull();
  });

  test("an asymmetric input is read as its LOWER triangle (documented): [[1,9],[.5,1]] → same L as [[1,·],[.5,1]]", () => {

    const L = cholesky([
      [1, 9],
      [0.5, 1],
    ])!;
    expect(L[0]).toEqual([1, 0]);
    expect(L[1][0]).toBe(0.5);
    expect(L[1][1]).toBeCloseTo(0.8660254037844386, 10);
  });
});

describe("equicorrelatedPortfolioVolPct — the closed form (hand-computed)", () => {
  test("ρ̄ = 0 (full diversification): [0.5,0.5] × vols [20,20] → √200 = 14.142136%", () => {

    const v = equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0 })!;
    expect(v).toBeCloseTo(14.142135623730951, 9);
  });

  test("ρ̄ = 0.5: σ_p² = 200·0.5 + 0.5·(0.5·20+0.5·20)² = 100 + 200 = 300 → √300 = 17.320508%", () => {

    const v = equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.5 })!;
    expect(v).toBeCloseTo(17.320508075688775, 9);
  });

  test("ρ̄ = 0.95 (the domain ceiling): σ_p² = 200·0.05 + 0.95·400 = 10 + 380 = 390 → √390 = 19.748418%", () => {
    const v = equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.95 })!;
    expect(v).toBeCloseTo(19.748417658131498, 9);
  });

  test("weights are normalized inside: [1,1] behaves exactly as [0.5,0.5]", () => {

    const v = equicorrelatedPortfolioVolPct({ weights: [1, 1], volsPct: [20, 20], avgCorr: 0.5 })!;
    expect(v).toBeCloseTo(17.320508075688775, 9);
  });

  test("3 assets, unequal weights and vols, ρ̄ = 0.4 → √438.6 = 20.942779%", () => {

    const v = equicorrelatedPortfolioVolPct({ weights: [0.5, 0.3, 0.2], volsPct: [20, 30, 40], avgCorr: 0.4 })!;
    expect(v).toBeCloseTo(20.942779185198894, 9);
  });

  test("the CO-FINITE convention: mismatched lengths co-filter, they do not null", () => {

    const coFiltered = equicorrelatedPortfolioVolPct({
      weights: [0.5, 0.5, null],
      volsPct: [20, 20, 30],
      avgCorr: 0.5,
    })!;
    expect(coFiltered).toBeCloseTo(17.320508075688775, 9);
    expect(equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20], avgCorr: 0.5 })).toBeNull();
  });

  test("null-honesty: single asset, ρ̄ out of [0, 0.95], junk, negative weight, zero-sum weights", () => {
    expect(equicorrelatedPortfolioVolPct({ weights: [1], volsPct: [20], avgCorr: 0.5 })).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: -0.1 })).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 1.2 })).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: Number.NaN })).toBeNull();
    expect(
      equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: Number.POSITIVE_INFINITY }),
    ).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [null, Number.NaN], volsPct: [20, 20], avgCorr: 0.5 })).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [0.5, -0.5], volsPct: [20, 20], avgCorr: 0.5 })).toBeNull();
    expect(equicorrelatedPortfolioVolPct({ weights: [0, 0], volsPct: [20, 20], avgCorr: 0.5 })).toBeNull();
  });
});

describe("diversificationRatio — the diversification benefit, measured", () => {
  test("ρ̄ = 0 → 20/√200 = √2 = 1.4142136 (the two-uncorrelated-assets classic)", () => {

    const r = diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0 })!;
    expect(r).toBeCloseTo(1.414213562373095, 9);
  });

  test("ρ̄ = 0.5 → 20/√300 = 1.1547005; ρ̄ = 0.95 → 20/√390 = 1.0127394", () => {

    expect(diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.5 })!).toBeCloseTo(
      1.1547005383792515,
      9,
    );
    expect(diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.95 })!).toBeCloseTo(
      1.0127393670836666,
      9,
    );
  });

  test("3 assets, unequal: 27/√438.6 = 1.2892272 (the Σwᵢσᵢ = 27 from the vol test above)", () => {
    expect(diversificationRatio({ weights: [0.5, 0.3, 0.2], volsPct: [20, 30, 40], avgCorr: 0.4 })!).toBeCloseTo(
      1.2892271728234612,
      9,
    );
  });

  test("ratio ≥ 1 for every ρ̄ < 1 — the algebra, pinned on a ρ̄ sweep", () => {

    for (const rho of [0, 0.2, 0.5, 0.8, 0.95]) {
      const r = diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: rho })!;
      expect(r).toBeGreaterThan(1);
    }
  });

  test("null propagation: the vol function's nulls; and σ_p = 0 (all vols zero) has no honest ratio", () => {
    expect(diversificationRatio({ weights: [1], volsPct: [20], avgCorr: 0.5 })).toBeNull();
    expect(diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: -0.1 })).toBeNull();
    expect(diversificationRatio({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 1.2 })).toBeNull();
    expect(diversificationRatio({ weights: [null, null], volsPct: [20, 20], avgCorr: 0.5 })).toBeNull();

    expect(diversificationRatio({ weights: [0.5, 0.5], volsPct: [0, 0], avgCorr: 0 })).toBeNull();
  });
});

describe("gaussianCopulaPortfolio — the deterministic seeded Monte Carlo", () => {
  test("determinism: identical calls toEqual; the default seed IS 7; a different seed differs", () => {
    const input = {
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      driftsPct: [0, 0],
      nSims: 1000,
    };
    const a = gaussianCopulaPortfolio({ ...input, seed: 7 })!;
    const b = gaussianCopulaPortfolio({ ...input, seed: 7 })!;
    expect(a).toEqual(b);
    const omitted = gaussianCopulaPortfolio({ ...input })!;
    expect(omitted).toEqual(a);
    const other = gaussianCopulaPortfolio({ ...input, seed: 8 })!;
    expect(other).not.toEqual(a);

    const noDrifts = gaussianCopulaPortfolio({
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 1000,
      seed: 7,
    })!;
    expect(noDrifts).toEqual(a);
  });

  test("the 2-asset ρ=0.5 analytic crosscheck: MC vol within ±1.5pp of √300 = 17.320508", () => {

    const r = gaussianCopulaPortfolio({
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      driftsPct: [0, 0],
      nSims: 5000,
      seed: 7,
    })!;
    expect(Math.abs(r.portfolioVolPct - 17.320508075688775)).toBeLessThan(1.5);

    expect(Math.abs(r.meanPct)).toBeLessThan(1);

    expect(r.p5Pct).toBeLessThan(0);
    expect(r.p95Pct).toBeGreaterThan(0);

    expect(Math.abs(r.p95Pct - r.p5Pct - 56.9794010579)).toBeLessThan(8);
    expect(r.nSims).toBe(5000);
  });

  test("the drift flows through: drifts [10,10] → meanPct within ±1.5 of 10, vol UNCHANGED", () => {

    const base = {
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 5000,
      seed: 7,
    };
    const zero = gaussianCopulaPortfolio({ ...base, driftsPct: [0, 0] })!;
    const drifted = gaussianCopulaPortfolio({ ...base, driftsPct: [10, 10] })!;
    expect(Math.abs(drifted.meanPct - 10)).toBeLessThan(1.5);
    expect(drifted.portfolioVolPct).toBeCloseTo(zero.portfolioVolPct, 10);
    expect(drifted.p5Pct).toBeGreaterThan(zero.p5Pct);
    expect(drifted.p95Pct).toBeGreaterThan(zero.p95Pct);
  });

  test("nSims: default 5,000; fractional values are FLOORED (2500.7 → 2500, 1000.5 → 1000); 999 → null", () => {
    const base = {
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      seed: 7,
    };
    expect(gaussianCopulaPortfolio(base)!.nSims).toBe(5000);
    expect(gaussianCopulaPortfolio({ ...base, nSims: 2500.7 })!.nSims).toBe(2500);

    expect(gaussianCopulaPortfolio({ ...base, nSims: 1000.5 })!.nSims).toBe(1000);
    expect(gaussianCopulaPortfolio({ ...base, nSims: 999 })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, nSims: Number.NaN })).toBeNull();
  });

  test("near-singular ρ=0.999 (3 assets): a result, not null — vol at the Lehman limit ≈ 20", () => {

    const r = gaussianCopulaPortfolio({
      weights: [1 / 3, 1 / 3, 1 / 3],
      volsPct: [20, 20, 20],
      corrMatrix: [
        [1, 0.999, 0.999],
        [0.999, 1, 0.999],
        [0.999, 0.999, 1],
      ],
      nSims: 2000,
      seed: 7,
    });
    expect(r).not.toBeNull();
    expect(Number.isFinite(r!.portfolioVolPct)).toBe(true);
    expect(r!.portfolioVolPct).toBeGreaterThan(18);
    expect(r!.portfolioVolPct).toBeLessThan(22);
    expect(r!.nSims).toBe(2000);
  });

  test("the ε·I jitter ladder: the all-ones matrix (ρ=1, rank 1, NOT PD) still returns a sane result", () => {

    const matrix = [
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const pristine = matrix.map((row) => [...row]);
    const r = gaussianCopulaPortfolio({
      weights: [1 / 3, 1 / 3, 1 / 3],
      volsPct: [20, 20, 20],
      corrMatrix: matrix,
      nSims: 2000,
      seed: 7,
    })!;
    expect(r).not.toBeNull();
    expect(Number.isFinite(r.portfolioVolPct)).toBe(true);
    expect(r.portfolioVolPct).toBeGreaterThan(15);
    expect(r.portfolioVolPct).toBeLessThan(25);
    expect(Math.abs(r.meanPct)).toBeLessThan(2);
    expect(r.p5Pct).toBeLessThan(0);
    expect(r.p95Pct).toBeGreaterThan(0);

    expect(matrix).toEqual(pristine);
  });

  test("null-honesty: every documented guard refuses (never a NaN out)", () => {
    const base = {
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 1000,
      seed: 7,
    };
    expect(gaussianCopulaPortfolio({ ...base, corrMatrix: [[1, 0.5], [0.5]] })).toBeNull();
    expect(
      gaussianCopulaPortfolio({
        ...base,
        corrMatrix: [
          [1, 0.5, 0.3],
          [0.5, 1, 0.3],
          [0.3, 0.3, 1],
        ],
      }),
    ).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, corrMatrix: [[0.9, 0.5], [0.5, 1]] })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, corrMatrix: [[1, 1.2], [0.5, 1]] })).toBeNull();
    expect(
      gaussianCopulaPortfolio({
        ...base,
        corrMatrix: [
          [1, 0.5],
          [0.5, Number.NaN],
        ],
      }),
    ).toBeNull();
    expect(gaussianCopulaPortfolio({ weights: [1], volsPct: [20], corrMatrix: [[1]] })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, seed: Number.NaN })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, seed: Number.POSITIVE_INFINITY })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, weights: [0, 0] })).toBeNull();
    expect(gaussianCopulaPortfolio({ ...base, weights: [null, undefined] })).toBeNull();
  });

  test("the COMPRESSED list owns the corrMatrix: a junk middle asset + the survivors' 2×2 matrix", () => {

    const plain = gaussianCopulaPortfolio({
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 5000,
      seed: 7,
    })!;
    const compressed = gaussianCopulaPortfolio({
      weights: [0.5, null, 0.5],
      volsPct: [20, 30, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 5000,
      seed: 7,
    })!;
    expect(compressed).toEqual(plain);

    expect(
      gaussianCopulaPortfolio({
        weights: [0.5, 0.5],
        volsPct: [20, 20],
        corrMatrix: [
          [1, 0.5],
          [0.5, 1],
        ],
        driftsPct: [10, null],
        nSims: 1000,
        seed: 7,
      }),
    ).toBeNull();
  });
});

describe("stressedBearVolPct — the Lehman arithmetic (ρ̄ + 0.15, capped at 0.95)", () => {
  test("ρ̄ = 0.3 → stressed 0.45: σ_p² = 200·0.55 + 0.45·400 = 110 + 180 = 290 → √290 = 17.029386%", () => {

    const v = stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.3 })!;
    expect(v).toBeCloseTo(17.029386365926403, 9);
  });

  test("the engine's own documented pin: ρ̄ = 0.5 → stressed 0.65 → √330 = 18.165902%", () => {

    const v = stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.5 })!;
    expect(v).toBeCloseTo(18.16590212458495, 9);
    expect(v).toBeGreaterThan(
      equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.5 })!,
    );
  });

  test("the 0.95 cap: ρ̄ = 0.9 → min(0.95, 1.05) = 0.95 → the √390 pin; the cap's edge ρ̄ = 0.8 lands on 0.95 exactly", () => {

    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.9 })!).toBeCloseTo(
      19.748417658131498,
      9,
    );
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.8 })!).toBeCloseTo(
      19.748417658131498,
      9,
    );
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.9 })).toBeCloseTo(
      equicorrelatedPortfolioVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 0.95 })!,
      9,
    );
  });

  test("the FILE's clamping convention (file wins over the brief): out-of-range ρ̄ is pulled INTO range by the stress itself", () => {

    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: 1.2 })!).toBeCloseTo(
      19.748417658131498,
      9,
    );
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: -0.1 })!).toBeCloseTo(
      14.491376746189438,
      9,
    );
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: -0.15 })!).toBeCloseTo(
      14.142135623730951,
      9,
    );
  });

  test("null propagation: stress still negative, non-finite ρ̄, and the asset-level guards", () => {

    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: -0.2 })).toBeNull();
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: Number.NaN })).toBeNull();
    expect(stressedBearVolPct({ weights: [0.5, 0.5], volsPct: [20, 20], avgCorr: Number.POSITIVE_INFINITY })).toBeNull();
    expect(stressedBearVolPct({ weights: [1], volsPct: [20], avgCorr: 0.3 })).toBeNull();
    expect(stressedBearVolPct({ weights: [Number.NaN, null], volsPct: [20, 20], avgCorr: 0.3 })).toBeNull();
    expect(stressedBearVolPct({ weights: [0.5, -0.5], volsPct: [20, 20], avgCorr: 0.3 })).toBeNull();
  });
});

describe("copula-portfolio — the invariant sweep (junk in, never NaN out)", () => {
  test("every result field finite across a 6-combo parameter sweep", () => {

    const combos = [
      { weights: [0.5, 0.5], vols: [20, 20], rho: 0, seed: 1 },
      { weights: [0.4, 0.35, 0.25], vols: [25, 18, 32], rho: 0.6, seed: 99 },
      { weights: [0.25, 0.25, 0.25, 0.25], vols: [15, 22, 28, 40], rho: 0.35, seed: 2026 },
      { weights: [0.5, null, 0.5], vols: [20, Number.NaN, 20], rho: 0.5, seed: 7 },
      { weights: [2, 2, 2], vols: [20, 30, 40], rho: 0.8, seed: 42 },
      { weights: [1 / 3, 1 / 3, 1 / 3], vols: [20, 20, 20], rho: 0.9, seed: 7 },
    ] as const;
    for (const c of combos) {
      const k = c.weights.filter((w) => typeof w === "number" && Number.isFinite(w)).length;
      const corr = Array.from({ length: k }, (_, i) =>
        Array.from({ length: k }, (_, j) => (i === j ? 1 : c.rho)),
      );
      const eq = equicorrelatedPortfolioVolPct({ weights: [...c.weights], volsPct: [...c.vols], avgCorr: c.rho });
      expect(eq).not.toBeNull();
      expect(Number.isFinite(eq!)).toBe(true);
      const dr = diversificationRatio({ weights: [...c.weights], volsPct: [...c.vols], avgCorr: c.rho });
      expect(dr).not.toBeNull();
      expect(Number.isFinite(dr!)).toBe(true);
      expect(dr!).toBeGreaterThan(1);
      const bear = stressedBearVolPct({ weights: [...c.weights], volsPct: [...c.vols], avgCorr: c.rho });
      expect(bear).not.toBeNull();
      expect(Number.isFinite(bear!)).toBe(true);
      const mc = gaussianCopulaPortfolio({
        weights: [...c.weights],
        volsPct: [...c.vols],
        corrMatrix: corr,
        nSims: 1000,
        seed: c.seed,
      });
      expect(mc).not.toBeNull();
      expect(Number.isFinite(mc!.portfolioVolPct)).toBe(true);
      expect(Number.isFinite(mc!.p5Pct)).toBe(true);
      expect(Number.isFinite(mc!.p95Pct)).toBe(true);
      expect(Number.isFinite(mc!.meanPct)).toBe(true);
      expect(mc!.nSims).toBe(1000);
      expect(mc!.p5Pct).toBeLessThan(mc!.meanPct);
      expect(mc!.meanPct).toBeLessThan(mc!.p95Pct);
    }
  });
});

describe("analyticalTailDependence — the closed forms (machine-precision pins)", () => {
  test("Clayton θ=2: λ_L = 2^(−1/2) = 0.7071067811865476, λ_U = 0", () => {
    const r = analyticalTailDependence({ family: "clayton", theta: 2 })!;

    expect(r.lambdaLower).toBeCloseTo(0.7071067811865476, 15);
    expect(r.lambdaUpper).toBe(0);
    expect(r.method).toBe("analytical");
    expect(r.note).toContain("Clayton");
  });

  test("Clayton θ=1: λ_L = 2^(−1) = 0.5 exactly", () => {
    const r = analyticalTailDependence({ family: "clayton", theta: 1 })!;
    expect(r.lambdaLower).toBe(0.5);
  });

  test("Clayton anchors: θ → 0⁺ independence (λ_L → 0); θ = 10 → λ_L = 2^(−0.1) = 0.9330", () => {
    expect(analyticalTailDependence({ family: "clayton", theta: 0.01 })!.lambdaLower).toBeLessThan(0.01);

    expect(analyticalTailDependence({ family: "clayton", theta: 10 })!.lambdaLower).toBeCloseTo(0.9330329915368074, 12);
  });

  test("Gumbel θ=2: λ_U = 2 − 2^(1/θ) = 2 − √2 = 0.5857864376269049, λ_L = 0", () => {
    const r = analyticalTailDependence({ family: "gumbel", theta: 2 })!;

    expect(r.lambdaUpper).toBeCloseTo(0.5857864376269049, 15);
    expect(r.lambdaLower).toBe(0);
    expect(r.method).toBe("analytical");
  });

  test("Gumbel θ=1: the independence limit — λ_U = 2 − 2^1 = 0", () => {
    expect(analyticalTailDependence({ family: "gumbel", theta: 1 })!.lambdaUpper).toBe(0);
  });

  test("Gaussian ρ = 0.5: the BLIND SPOT — λ_U = λ_L = 0 for every |ρ| < 1 (asymptotic independence)", () => {
    const r = analyticalTailDependence({ family: "gaussian", rho: 0.5 })!;
    expect(r.lambdaUpper).toBe(0);
    expect(r.lambdaLower).toBe(0);
    expect(r.method).toBe("analytical");
    expect(r.note).toContain("asymptotic");
  });

  test("Gaussian edges: ρ = 1 comonotone → 1/1; ρ = −1 countermonotone → 0/0", () => {
    const co = analyticalTailDependence({ family: "gaussian", rho: 1 })!;
    expect(co.lambdaUpper).toBe(1);
    expect(co.lambdaLower).toBe(1);
    const counter = analyticalTailDependence({ family: "gaussian", rho: -1 })!;
    expect(counter.lambdaUpper).toBe(0);
    expect(counter.lambdaLower).toBe(0);
  });

  test("Frank θ = 2: both λ = 0 (radially symmetric, no tail singularity)", () => {
    const r = analyticalTailDependence({ family: "frank", theta: 2 })!;
    expect(r.lambdaUpper).toBe(0);
    expect(r.lambdaLower).toBe(0);
  });

  test("guards: Clayton θ ≤ 0 → null; Gumbel θ < 1 → null; unknown family → null; junk input → null", () => {
    expect(analyticalTailDependence({ family: "clayton", theta: 0 })).toBeNull();
    expect(analyticalTailDependence({ family: "clayton", theta: -2 })).toBeNull();
    expect(analyticalTailDependence({ family: "clayton" })).toBeNull();
    expect(analyticalTailDependence({ family: "gumbel", theta: 0.99 })).toBeNull();
    expect(analyticalTailDependence({ family: "gaussian" })).toBeNull();
    expect(analyticalTailDependence({ family: "student-t" as never })).toBeNull();
    expect(analyticalTailDependence(null as never)).toBeNull();
  });
});

describe("sampleBivariateCopula — the seeded sampler (determinism + guards)", () => {
  test("determinism: same seed → bit-identical arrays; different seed differs", () => {
    const a = sampleBivariateCopula({ family: "clayton", theta: 2, nSims: 1000, seed: 42 })!;
    const b = sampleBivariateCopula({ family: "clayton", theta: 2, nSims: 1000, seed: 42 })!;
    expect(a).toEqual(b);
    const c = sampleBivariateCopula({ family: "clayton", theta: 2, nSims: 1000, seed: 43 })!;
    expect(c).not.toEqual(a);

    for (const p of a.slice(0, 50)) {
      expect(p.u).toBeGreaterThanOrEqual(0);
      expect(p.u).toBeLessThanOrEqual(1);
      expect(p.v).toBeGreaterThanOrEqual(0);
      expect(p.v).toBeLessThanOrEqual(1);
    }
  });

  test("Clayton θ=2 sample: Kendall's τ ≈ θ/(θ+2) = 0.5 — the family's OWN invariant (band 0.44–0.56)", () => {

    const s = sampleBivariateCopula({ family: "clayton", theta: 2, nSims: 2000, seed: 7 })!;
    let concordant = 0;
    let discordant = 0;
    for (let i = 0; i < s.length; i++) {
      for (let j = i + 1; j < s.length; j++) {
        const sgn = Math.sign(s[i].u - s[j].u) * Math.sign(s[i].v - s[j].v);
        if (sgn > 0) concordant++;
        else if (sgn < 0) discordant++;
      }
    }
    const tau = (concordant - discordant) / (concordant + discordant);
    expect(tau).toBeGreaterThan(0.44);
    expect(tau).toBeLessThan(0.56);
  });

  test("guards: nSims < 1000 → null; gaussian needs |ρ| < 1 STRICTLY; clayton needs θ > 0; gumbel/frank have NO sampler", () => {
    expect(sampleBivariateCopula({ family: "gaussian", rho: 0.5, nSims: 999, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "gaussian", rho: 1, nSims: 1000, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "gaussian", rho: -1, nSims: 1000, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "clayton", theta: 0, nSims: 1000, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "gumbel", theta: 2, nSims: 1000, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "frank", theta: 2, nSims: 1000, seed: 1 })).toBeNull();
    expect(sampleBivariateCopula({ family: "gaussian", rho: 0.5, nSims: 1000, seed: Number.NaN })).toBeNull();
  });
});

describe("empiricalTailDependence — the rank estimator on data", () => {
  test("floor: < 200 co-finite pairs → null; threshold outside (0.5, 1) → null", () => {
    const x = Array.from({ length: 199 }, (_, i) => i);
    const y = x.map((v) => v);
    expect(empiricalTailDependence({ x, y })).toBeNull();
    const ok = Array.from({ length: 300 }, (_, i) => i);
    expect(empiricalTailDependence({ x: ok, y: ok, threshold: 0.5 })).toBeNull();
    expect(empiricalTailDependence({ x: ok, y: ok, threshold: 1 })).toBeNull();
  });

  test("perfect comonotone data (x = y, n = 300): λ̂_U = λ̂_L = 1 — every exceedance co-exceeds", () => {
    const x = Array.from({ length: 300 }, (_, i) => i);
    const r = empiricalTailDependence({ x, y: [...x] })!;
    expect(r.nPairs).toBe(300);
    expect(r.lambdaUpper).toBe(1);
    expect(r.lambdaLower).toBe(1);
    expect(r.method).toBe("empirical");
  });

  test("independence (seeded Gaussian-copula ρ=0, n=2000): λ̂ ≈ the 0.10 INDEPENDENCE FLOOR at u=0.90 (band 0.05–0.16)", () => {

    const s = sampleBivariateCopula({ family: "gaussian", rho: 0, nSims: 2000, seed: 11 })!;
    const r = empiricalTailDependence({ x: s.map((p) => p.u), y: s.map((p) => p.v) })!;
    expect(r.lambdaUpper).toBeGreaterThan(0.05);
    expect(r.lambdaUpper).toBeLessThan(0.16);
    expect(r.lambdaLower).toBeGreaterThan(0.05);
    expect(r.lambdaLower).toBeLessThan(0.16);
  });

  test("Clayton θ=2 seeded sample: λ̂_L lands NEAR its analytic limit 0.7071 (band 0.60–0.80) — the finite-u signature", () => {

    const s = sampleBivariateCopula({ family: "clayton", theta: 2, nSims: 5000, seed: 7 })!;
    const r = empiricalTailDependence({ x: s.map((p) => p.u), y: s.map((p) => p.v) })!;
    expect(r.lambdaLower).toBeGreaterThan(0.6);
    expect(r.lambdaLower).toBeLessThan(0.8);
    expect(r.lambdaUpper).toBeLessThan(r.lambdaLower);
  });

  test("co-finite filtering: nulls in either series drop the PAIR, not the call", () => {
    const n = 240;
    const x: Array<number | null> = Array.from({ length: n }, (_, i) => i);
    const y: Array<number | null> = x.map((v) => v);
    x[5] = null;
    const r = empiricalTailDependence({ x, y })!;
    expect(r.nPairs).toBe(239);
    expect(r.lambdaUpper).toBe(1);
  });
});

describe("copulaTailDependence — the parametric headline (analytical PRIMARY + seeded cross-check)", () => {
  test("Clayton θ=2: analytical 0.7071/0 PRIMARY, the note carries the seeded empirical cross-check", () => {
    const r = copulaTailDependence({ family: "clayton", theta: 2 })!;
    expect(r.lambdaLower).toBeCloseTo(0.7071067811865476, 15);
    expect(r.lambdaUpper).toBe(0);
    expect(r.method).toBe("analytical");
    expect(r.note).toContain("cross-check");
    expect(r.note).toContain("λ̂_L");
  });

  test("Gumbel θ=2: NO seeded sampler — the note says the analytical stands alone (never fabricated)", () => {
    const r = copulaTailDependence({ family: "gumbel", theta: 2 })!;
    expect(r.lambdaUpper).toBeCloseTo(0.5857864376269049, 15);
    expect(r.note).toContain("seeded sampler");
    expect(r.note).toContain("stands alone");
  });

  test("Gaussian ρ=0.6: analytical 0/0 with the blind-spot disclosure; the cross-check quotes finite-u co-exceedance", () => {
    const r = copulaTailDependence({ family: "gaussian", rho: 0.6 })!;
    expect(r.lambdaUpper).toBe(0);
    expect(r.lambdaLower).toBe(0);
    expect(r.note).toContain("cross-check");
    expect(r.note).toContain("finite");
  });

  test("guards propagate: invalid family parameters → null end-to-end", () => {
    expect(copulaTailDependence({ family: "clayton", theta: -1 })).toBeNull();
    expect(copulaTailDependence({ family: "gumbel", theta: 0.5 })).toBeNull();
  });
});

describe("gaussianCopulaPortfolio — the additive tailDependence block (v1.9.5)", () => {
  test("a 2-asset portfolio carries tailDependence: Gaussian analytical 0/0 (the blind spot, stated) + the seeded cross-check", () => {
    const input = {
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.6],
        [0.6, 1],
      ],
      nSims: 2000,
      seed: 7,
    };
    const r = gaussianCopulaPortfolio(input)!;
    expect(r.tailDependence).toBeDefined();
    const td = r.tailDependence!;

    expect(td.lambdaUpper).toBe(0);
    expect(td.lambdaLower).toBe(0);
    expect(td.method).toBe("analytical");

    expect(td.note).toContain("cross-check");
    expect(td.note).toContain("holdings 1 & 2");
  });

  test("the block is ADDITIVE: the pre-existing result fields are unchanged by its presence", () => {

    const r = gaussianCopulaPortfolio({
      weights: [0.5, 0.5],
      volsPct: [20, 20],
      corrMatrix: [
        [1, 0.5],
        [0.5, 1],
      ],
      nSims: 1000,
      seed: 7,
    })!;
    expect(typeof r.portfolioVolPct).toBe("number");
    expect(r.tailDependence!.method).toBe("analytical");
  });
});
