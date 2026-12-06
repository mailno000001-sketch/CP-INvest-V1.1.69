import { describe, expect, test } from "bun:test";
import {
  PROB_CALIBRATION_MIN_PAIRS,
  PROB_CALIBRATION_SHRINK_K,
  PROB_POOL_SHRINK_K,
  reliabilityHalfWidthOfBand,
  bandImpliedPUpPct,
  fitProbabilityCalibration,
  applyProbabilityCalibration,
  pooledProbabilityCalibration,
  type ProbabilityCalibrationFit,
} from "../../src/lib/engine/probability-calibration";

const fit = (n: number, knots: number[], values: number[]): ProbabilityCalibrationFit => ({
  n,
  knots,
  values,
  shrinkWeight: n / (n + PROB_CALIBRATION_SHRINK_K),
  factors: ["hand-constructed fixture"],
});

describe("reliabilityHalfWidthOfBand — the ONE half-width rail (4.3)", () => {
  test("the band's own (bull − bear)/2 whenever the band exists", () => {
    expect(reliabilityHalfWidthOfBand(20, -4)).toBe(12);
    expect(reliabilityHalfWidthOfBand(18, 0)).toBe(9);
  });
  test("no band → the tier's nominal annual band; an unknown tier reads MEDIUM (18)", () => {
    expect(reliabilityHalfWidthOfBand(null, null, "HIGH")).toBe(15);
    expect(reliabilityHalfWidthOfBand(null, null, "MEDIUM")).toBe(18);
    expect(reliabilityHalfWidthOfBand(null, null, "LOW")).toBe(24);
    expect(reliabilityHalfWidthOfBand(null, null, "SOMEDAY")).toBe(18);

    expect(reliabilityHalfWidthOfBand(-4, 20, "LOW")).toBe(24);
  });
});

describe("bandImpliedPUpPct — Φ(base ÷ halfWidth) × 100", () => {
  test("base 6 inside a ±12 band → Φ(0.5) × 100 = 69.146…%", () => {
    expect(bandImpliedPUpPct({ basePct: 6, bullPct: 20, bearPct: -4 })!).toBeCloseTo(69.1462, 3);
  });
  test("a base at the band's edge → Φ(1) ≈ 84.13%", () => {
    expect(bandImpliedPUpPct({ basePct: 12, bullPct: 20, bearPct: -4 })!).toBeCloseTo(84.1345, 3);
  });
  test("non-finite base → null (never a clamped fake)", () => {
    expect(bandImpliedPUpPct({ basePct: Number.NaN, bullPct: 20, bearPct: -4 })).toBeNull();
    expect(bandImpliedPUpPct({ basePct: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe("fitProbabilityCalibration — PAVA + the EB shrink (4.3)", () => {

  const monotone = [
    ...Array.from({ length: 10 }, (_, i) => ({ pUp: 0.25, outcome: (i < 3 ? 1 : 0) as 0 | 1 })),
    ...Array.from({ length: 10 }, (_, i) => ({ pUp: 0.6, outcome: (i < 6 ? 1 : 0) as 0 | 1 })),
    ...Array.from({ length: 10 }, (_, i) => ({ pUp: 0.9, outcome: (i < 8 ? 1 : 0) as 0 | 1 })),
  ];

  test("the monotone fixture: n=30, no merges, shrink 0.75, every knot hand-derived", () => {
    const f = fitProbabilityCalibration(monotone)!;
    expect(f).not.toBeNull();
    expect(f.n).toBe(30);
    expect(f.shrinkWeight).toBeCloseTo(30 / 40, 10);
    expect(f.knots).toEqual([0.25, 0.6, 0.9]);

    expect(f.values[0]!).toBeCloseTo(0.2875, 10);
    expect(f.values[1]!).toBeCloseTo(0.6, 10);
    expect(f.values[2]!).toBeCloseTo(0.825, 10);
    expect(f.factors.some((x) => x.includes("no pooling needed"))).toBe(true);
  });

  test("29 pairs < the 30-pair floor → null (a thin pool never rewrites the reading)", () => {
    expect(fitProbabilityCalibration(monotone.slice(0, 29))).toBeNull();
    expect(PROB_CALIBRATION_MIN_PAIRS).toBe(30);
    expect(PROB_CALIBRATION_SHRINK_K).toBe(10);
    expect(PROB_POOL_SHRINK_K).toBe(20);
  });

  test("the violator fixture: 15@0.3 with 12 up (0.8) vs 15@0.7 with 6 up (0.4) → ONE pool at 18/30 = 0.6", () => {
    const violators = [
      ...Array.from({ length: 15 }, (_, i) => ({ pUp: 0.3, outcome: (i < 12 ? 1 : 0) as 0 | 1 })),
      ...Array.from({ length: 15 }, (_, i) => ({ pUp: 0.7, outcome: (i < 6 ? 1 : 0) as 0 | 1 })),
    ];
    const f = fitProbabilityCalibration(violators)!;
    expect(f.knots).toEqual([0.3, 0.7]);

    expect(f.values[0]!).toBeCloseTo(0.25 * 0.3 + 0.75 * 0.6, 10);
    expect(f.values[1]!).toBeCloseTo(0.25 * 0.7 + 0.75 * 0.6, 10);
    expect(f.factors.some((x) => x.includes("pooled 1 violator merge"))).toBe(true);
  });

  test("junk pairs (pUp outside [0,1] · non-Bernoulli outcomes · null rows) are excluded and counted, never propagated", () => {
    const f = fitProbabilityCalibration([
      ...monotone,
      { pUp: 1.5, outcome: 1 },
      { pUp: -0.1, outcome: 0 },
      { pUp: 0.5, outcome: 2 as unknown as 0 | 1 },
      null as unknown as { pUp: number; outcome: 0 | 1 },
    ])!;
    expect(f.n).toBe(30);
    expect(f.factors.some((x) => x.includes("4 non-probability pair(s) excluded"))).toBe(true);

    expect(f.knots).toEqual([0.25, 0.6, 0.9]);
  });

  test("empty / all-junk → null", () => {
    expect(fitProbabilityCalibration([])).toBeNull();
    expect(fitProbabilityCalibration([{ pUp: 2, outcome: 1 }, { pUp: -1, outcome: 0 }])).toBeNull();
  });
});

describe("applyProbabilityCalibration — interpolation + FLAT extrapolation", () => {
  const f = fit(30, [0.25, 0.6, 0.9], [0.2875, 0.6, 0.825]);
  test("inside the span: linear interpolation at 0.4 → 0.2875 + (0.15/0.35)×0.3125 = 0.421428…", () => {
    expect(applyProbabilityCalibration(f, 0.4)).toBeCloseTo(0.2875 + (0.15 / 0.35) * 0.3125, 10);
  });
  test("at the knots themselves → the knot values exactly", () => {
    expect(applyProbabilityCalibration(f, 0.25)).toBe(0.2875);
    expect(applyProbabilityCalibration(f, 0.6)).toBe(0.6);
    expect(applyProbabilityCalibration(f, 0.9)).toBe(0.825);
  });
  test("outside the span: FLAT both ends (no projected slope)", () => {
    expect(applyProbabilityCalibration(f, 0)).toBe(0.2875);
    expect(applyProbabilityCalibration(f, 1)).toBe(0.825);
  });
  test("a degenerate fit degrades to the IDENTITY — the stated probability stands", () => {
    expect(applyProbabilityCalibration({ n: 0, knots: [], values: [], shrinkWeight: 0, factors: [] }, 0.42)).toBe(0.42);
  });
});

describe("pooledProbabilityCalibration — the hierarchical shrinkage chain (4.4)", () => {

  const market = fit(100, [0, 1], [0.2, 0.6]);
  const sector = fit(20, [0, 1], [0.4, 0.8]);
  const own = fit(20, [0, 1], [0.1, 0.5]);

  test("the full chain at pUp 0.5: calibrated 0.4 with weights own 0.5 · sector 0.25 · market 0.25", () => {

    const r = pooledProbabilityCalibration({ pUp: 0.5, market, sector, own })!;
    expect(r).not.toBeNull();
    expect(r.calibratedPUp).toBeCloseTo(0.4, 10);
    expect(r.weights).toEqual({ market: 0.25, sector: 0.25, own: 0.5 });
    expect(r.levels.map((l) => `${l.level}:${l.n}`)).toEqual(["market:100", "sector:20", "own:20"]);
  });

  test("no sector level: the own pool shrinks directly toward the market map (0.5×0.4 + 0.5×0.3 = 0.35)", () => {
    const r = pooledProbabilityCalibration({ pUp: 0.5, market, own })!;
    expect(r.calibratedPUp).toBeCloseTo(0.35, 10);
    expect(r.weights).toEqual({ market: 0.5, sector: 0, own: 0.5 });
  });

  test("no own level (the 4.4 headline: a stock with ZERO own predictions still gets the pooled read)", () => {
    const r = pooledProbabilityCalibration({ pUp: 0.5, market, sector })!;
    expect(r.calibratedPUp).toBeCloseTo(0.5, 10);
    expect(r.weights).toEqual({ market: 0.5, sector: 0.5, own: 0 });
  });

  test("no market level: the sector map is the root, the own pool shrinks toward it (0.5×0.6 + 0.5×0.3 = 0.45)", () => {
    const r = pooledProbabilityCalibration({ pUp: 0.5, sector, own })!;
    expect(r.calibratedPUp).toBeCloseTo(0.45, 10);
    expect(r.weights).toEqual({ market: 0, sector: 0.5, own: 0.5 });
  });

  test("market only → the market map alone at full weight", () => {
    const r = pooledProbabilityCalibration({ pUp: 0.5, market })!;
    expect(r.calibratedPUp).toBeCloseTo(0.4, 10);
    expect(r.weights).toEqual({ market: 1, sector: 0, own: 0 });
  });

  test("nothing to calibrate with (or a non-probability input) → null, the raw probability stands", () => {
    expect(pooledProbabilityCalibration({ pUp: 0.5 })).toBeNull();
    expect(pooledProbabilityCalibration({ pUp: Number.NaN, market })).toBeNull();
    expect(pooledProbabilityCalibration({ pUp: 1.2, market })).toBeNull();
    expect(pooledProbabilityCalibration({ pUp: -0.2, market })).toBeNull();
  });
});
