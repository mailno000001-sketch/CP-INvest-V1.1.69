import { describe, expect, test } from "bun:test";
import { rebalancingBonus, RB_CORR_TOL, RB_PSD_TOL, RB_WEIGHT_SUM_TOL } from "../../src/lib/engine/rebalancing-bonus";
import { mulberry32 } from "../../src/lib/engine/monte-carlo-bands";

describe("REBALANCING BONUS — constants (pinned)", () => {
  test("the percent weight-sum floor and the two numerical tolerances", () => {
    expect(RB_WEIGHT_SUM_TOL).toBe(1);
    expect(RB_CORR_TOL).toBe(1e-10);
    expect(RB_PSD_TOL).toBe(1e-8);
  });
});

describe("REBALANCING BONUS — the two-asset uncorrelated case (the classic 50/50)", () => {
  test("w = [50,50]%, σ = [20,20]%, ρ = 0 → bonus = 1.0%/yr EXACT, 100 bps, Herf = 2", () => {

    const r = rebalancingBonus(
      [
        { name: "Equity", annualVolPct: 20, weightPct: 50 },
        { name: "Gold", annualVolPct: 20, weightPct: 50 },
      ],
      [
        [1, 0],
        [0, 1],
      ],
    )!;
    expect(r).not.toBeNull();
    expect(r.expectedAnnualBonusPct).toBeCloseTo(1.0, 12);
    expect(r.bonusBps).toBeCloseTo(100, 10);
    expect(r.herfindahlEffectiveN).toBeCloseTo(2, 12);

    expect(r.perAssetContribution.map((c) => c.name)).toEqual(["Equity", "Gold"]);
    expect(r.perAssetContribution[0]!.bonusPct).toBeCloseTo(0.5, 12);
    expect(r.perAssetContribution[1]!.bonusPct).toBeCloseTo(0.5, 12);
    expect(r.perAssetContribution.reduce((s, c) => s + c.bonusPct, 0)).toBeCloseTo(1.0, 12);

    expect(r.note).toContain("½·(Σᵢwᵢσᵢ² − wᵀΣw) = ½·(0.040000 − 0.020000) = 1.0000%/yr (100.0 bps)");
    expect(r.note).toContain("Herfindahl effective N = 2.000");
  });

  test("unequal vols scale it: [30,10]% at 50/50, ρ = 0 → bonus = ½(0.05 − 0.025) = 1.25%/yr", () => {

    const r = rebalancingBonus(
      [
        { name: "A", annualVolPct: 30, weightPct: 50 },
        { name: "B", annualVolPct: 10, weightPct: 50 },
      ],
      [
        [1, 0],
        [0, 1],
      ],
    )!;
    expect(r.expectedAnnualBonusPct).toBeCloseTo(1.25, 12);
    expect(r.bonusBps).toBeCloseTo(125, 10);
  });
});

describe("REBALANCING BONUS — the equal-vol 50/50 pair's closed form bonus = (1−ρ)%", () => {
  test("ρ ∈ {0, 0.5, 0.9, 0.999} → {1.0, 0.5, 0.1, 0.001}%/yr (the hand formula)", () => {

    for (const [rho, expectedPct] of [
      [0, 1.0],
      [0.5, 0.5],
      [0.9, 0.1],
      [0.999, 0.001],
    ] as Array<[number, number]>) {
      const r = rebalancingBonus(
        [
          { name: "A", annualVolPct: 20, weightPct: 50 },
          { name: "B", annualVolPct: 20, weightPct: 50 },
        ],
        [
          [1, rho],
          [rho, 1],
        ],
      )!;
      expect(r.expectedAnnualBonusPct).toBeCloseTo(expectedPct, 10);
    }
  });

  test("a near-perfectly-correlated pair harvests ≈ 0: ρ = 0.999 → 0.1 bps, ρ = 0.9999 → 0.01 bps", () => {

    const near = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 50 },
        { name: "B", annualVolPct: 20, weightPct: 50 },
      ],
      [
        [1, 0.999],
        [0.999, 1],
      ],
    )!;
    expect(near.expectedAnnualBonusPct).toBeCloseTo(0.001, 12);
    expect(near.bonusBps).toBeCloseTo(0.1, 10);
    expect(near.expectedAnnualBonusPct).toBeGreaterThan(0);
    const nearer = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 50 },
        { name: "B", annualVolPct: 20, weightPct: 50 },
      ],
      [
        [1, 0.9999],
        [0.9999, 1],
      ],
    )!;
    expect(nearer.expectedAnnualBonusPct).toBeCloseTo(0.0001, 12);
    expect(nearer.bonusBps).toBeLessThan(near.bonusBps);
  });
});

describe("REBALANCING BONUS — the three-asset ρ = 0.5 case (all hand arithmetic)", () => {
  const ASSETS = [
    { name: "Stocks", annualVolPct: 20, weightPct: 50 },
    { name: "Bonds", annualVolPct: 30, weightPct: 30 },
    { name: "Commodities", annualVolPct: 25, weightPct: 20 },
  ];
  const RHO = [
    [1, 0.5, 0.5],
    [0.5, 1, 0.5],
    [0.5, 0.5, 1],
  ];

  test("drain 0.0595, wᵀΣw 0.0391 → bonus = 1.02%/yr = 102 bps", () => {

    const r = rebalancingBonus(ASSETS, RHO)!;
    expect(r).not.toBeNull();
    expect(r.expectedAnnualBonusPct).toBeCloseTo(1.02, 12);
    expect(r.bonusBps).toBeCloseTo(102, 10);
    expect(r.note).toContain("½·(0.059500 − 0.039100) = 1.0200%/yr (102.0 bps)");
  });

  test("Herfindahl = 1/(0.25+0.09+0.04) = 1/0.38 = 50/19 ≈ 2.6315789", () => {
    const r = rebalancingBonus(ASSETS, RHO)!;
    expect(r.herfindahlEffectiveN).toBeCloseTo(50 / 19, 12);
    expect(r.herfindahlEffectiveN).toBeCloseTo(2.631578947368, 9);
    expect(r.note).toContain("Herfindahl effective N = 2.632");
  });

  test("per-asset contributions [0.15, 0.6075, 0.2625]% sum to 1.02% EXACTLY", () => {

    const r = rebalancingBonus(ASSETS, RHO)!;
    expect(r.perAssetContribution.map((c) => c.name)).toEqual(["Stocks", "Bonds", "Commodities"]);
    expect(r.perAssetContribution[0]!.bonusPct).toBeCloseTo(0.15, 12);
    expect(r.perAssetContribution[1]!.bonusPct).toBeCloseTo(0.6075, 12);
    expect(r.perAssetContribution[2]!.bonusPct).toBeCloseTo(0.2625, 12);
    const total = r.perAssetContribution.reduce((s, c) => s + c.bonusPct, 0);
    expect(total).toBeCloseTo(r.expectedAnnualBonusPct, 12);
  });
});

describe("REBALANCING BONUS — Herfindahl effective N (the concentration companion)", () => {
  const TWO = [
    [1, 0],
    [0, 1],
  ];

  test("four equal weights → exactly 4; [70,30] → 1/(0.49+0.09) = 50/29 = 1.7241379…", () => {

    const four = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 25 },
        { name: "B", annualVolPct: 20, weightPct: 25 },
        { name: "C", annualVolPct: 20, weightPct: 25 },
        { name: "D", annualVolPct: 20, weightPct: 25 },
      ],
      [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
    )!;
    expect(four.herfindahlEffectiveN).toBeCloseTo(4, 12);
    const split = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 70 },
        { name: "B", annualVolPct: 20, weightPct: 30 },
      ],
      TWO,
    )!;
    expect(split.herfindahlEffectiveN).toBeCloseTo(50 / 29, 12);
    expect(split.herfindahlEffectiveN).toBeCloseTo(1.724137931034, 9);

    const nineOne = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 90 },
        { name: "B", annualVolPct: 20, weightPct: 10 },
      ],
      TWO,
    )!;
    expect(nineOne.herfindahlEffectiveN).toBeCloseTo(50 / 41, 12);
    expect(nineOne.herfindahlEffectiveN).toBeLessThan(split.herfindahlEffectiveN);
  });

  test("a 95/5 book harvests almost nothing no matter the vols (the honest read)", () => {

    const r = rebalancingBonus(
      [
        { name: "A", annualVolPct: 20, weightPct: 95 },
        { name: "B", annualVolPct: 20, weightPct: 5 },
      ],
      TWO,
    )!;
    expect(r.expectedAnnualBonusPct).toBeCloseTo(0.19, 12);
    expect(r.herfindahlEffectiveN).toBeCloseTo(1 / (0.9025 + 0.0025), 12);
  });
});

describe("REBALANCING BONUS — the long-only bound (seeded, the ONE PRNG)", () => {
  test("300 seeded books: bonus ≥ 0, attribution sums, Herfindahl ∈ [1, n]", () => {

    const rand = mulberry32(4242);
    const normal = () => Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
    for (let trial = 0; trial < 300; trial++) {
      const n = 2 + Math.floor(rand() * 3);
      const raw = Array.from({ length: n }, () => 1 + rand());
      const sum = raw.reduce((s, x) => s + x, 0);
      const assets = raw.map((x, i) => ({
        name: `S${i}`,
        annualVolPct: 5 + 40 * rand(),
        weightPct: (100 * x) / sum,
      }));

      const partial = assets.slice(0, -1).reduce((s, a) => s + a.weightPct, 0);
      assets[n - 1]!.weightPct = 100 - partial;

      const B = Array.from({ length: n }, () => Array.from({ length: n + 2 }, () => normal()));
      const gram = B.map((bi, _i) => B.map((bj, _j) => bi.reduce((s, bik, k) => s + bik * bj[k]!, 0)));
      const rho = gram.map((gi, i) => gi.map((gij, j) => (i === j ? 1 : gij / Math.sqrt(gram[i]![i]! * gram[j]![j]!))));
      const r = rebalancingBonus(assets, rho);
      expect(r).not.toBeNull();
      expect(r!.expectedAnnualBonusPct).toBeGreaterThanOrEqual(0);
      expect(r!.herfindahlEffectiveN).toBeGreaterThanOrEqual(1);
      expect(r!.herfindahlEffectiveN).toBeLessThanOrEqual(n);
      const attribution = r!.perAssetContribution.reduce((s, c) => s + c.bonusPct, 0);
      expect(Math.abs(attribution - r!.expectedAnnualBonusPct)).toBeLessThan(1e-10);
    }
  });

  test("a SHORT sleeve flips the sign: [120, −20]% uncorrelated → −1.56%/yr, with the caveat named", () => {

    const r = rebalancingBonus(
      [
        { name: "Long", annualVolPct: 20, weightPct: 120 },
        { name: "Short", annualVolPct: 30, weightPct: -20 },
      ],
      [
        [1, 0],
        [0, 1],
      ],
    )!;
    expect(r.expectedAnnualBonusPct).toBeCloseTo(-1.56, 12);
    expect(r.bonusBps).toBeCloseTo(-156, 10);
    expect(r.note).toContain("LONG-ONLY CAVEAT");
  });
});

describe("REBALANCING BONUS — null-honesty (structurally unusable → null)", () => {
  const TWO = [
    [1, 0],
    [0, 1],
  ];
  const TWO_ASSETS = [
    { name: "A", annualVolPct: 20, weightPct: 50 },
    { name: "B", annualVolPct: 20, weightPct: 50 },
  ];

  test("fewer than 2 assets → null", () => {
    expect(rebalancingBonus([{ name: "A", annualVolPct: 20, weightPct: 100 }], [[1]])).toBeNull();
    expect(rebalancingBonus([], [])).toBeNull();
  });

  test("junk vols and weights → null (never a repaired 0)", () => {
    expect(rebalancingBonus([{ name: "A", annualVolPct: 0, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO)).toBeNull();
    expect(rebalancingBonus([{ name: "A", annualVolPct: -5, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO)).toBeNull();
    expect(rebalancingBonus([{ name: "A", annualVolPct: Number.NaN, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO)).toBeNull();
    expect(
      rebalancingBonus([{ name: "A", annualVolPct: Number.POSITIVE_INFINITY, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO),
    ).toBeNull();

    expect(
      rebalancingBonus([{ name: "A", annualVolPct: 20, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 48.5 }], TWO),
    ).toBeNull();
    expect(
      rebalancingBonus([{ name: "A", annualVolPct: 20, weightPct: 80 }, { name: "B", annualVolPct: 20, weightPct: 40 }], TWO),
    ).toBeNull();
    expect(
      rebalancingBonus([{ name: "A", annualVolPct: 20, weightPct: Number.NaN }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO),
    ).toBeNull();
    expect(rebalancingBonus([{ name: "", annualVolPct: 20, weightPct: 50 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO)).toBeNull();

    expect(
      rebalancingBonus([{ name: "A", annualVolPct: 20, weightPct: 50.5 }, { name: "B", annualVolPct: 20, weightPct: 50 }], TWO),
    ).not.toBeNull();
  });

  test("bad correlation matrices → null: |ρ| ≥ 1 asserted, asymmetric, diagonal ≠ 1, wrong size", () => {

    expect(rebalancingBonus(TWO_ASSETS, [[1, 1], [1, 1]])).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, [[1, -1], [-1, 1]])).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, [[1, 0.3], [0.5, 1]])).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, [[0.9, 0], [0, 1]])).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, [[1, Number.NaN], [Number.NaN, 1]])).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, [[1, 0]])).toBeNull();
  });

  test("pairwise-valid ρ that assembles a NON-PSD covariance → null (the Jacobi gate)", () => {

    expect(
      rebalancingBonus(
        [
          { name: "A", annualVolPct: 20, weightPct: 40 },
          { name: "B", annualVolPct: 20, weightPct: 30 },
          { name: "C", annualVolPct: 20, weightPct: 30 },
        ],
        [
          [1, 0.9, 0.9],
          [0.9, 1, -0.2],
          [0.9, -0.2, 1],
        ],
      ),
    ).toBeNull();
  });

  test("null / non-array inputs → null, never a throw", () => {
    expect(rebalancingBonus(null as never, TWO)).toBeNull();
    expect(rebalancingBonus(undefined as never, TWO)).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, null as never)).toBeNull();
    expect(rebalancingBonus(TWO_ASSETS, undefined as never)).toBeNull();
  });
});

describe("REBALANCING BONUS — determinism", () => {
  test("same inputs twice → deep-equal output (no clock, no randomness)", () => {
    const assets = [
      { name: "A", annualVolPct: 20, weightPct: 50 },
      { name: "B", annualVolPct: 30, weightPct: 30 },
      { name: "C", annualVolPct: 25, weightPct: 20 },
    ];
    const rho = [
      [1, 0.5, 0.5],
      [0.5, 1, 0.5],
      [0.5, 0.5, 1],
    ];
    expect(rebalancingBonus(assets, rho)).toEqual(rebalancingBonus(assets, rho));
  });
});
