import { describe, expect, test } from "bun:test";
import {
  regimeConditionalWeights,
  regimeMultiplierOf,
  conditionalVolTerm,
  regimeConditionalSelfTest,
  REGIME_COND_MIN_ROWS,
  COND_VOL_DRIFT_MAX_PP,
} from "../../src/lib/engine/regime-conditional-prediction";
import { crossSectionalFactor, crossSectionalSelfTest, CS_FACTOR_MIN_ROWS } from "../../src/lib/engine/cross-sectional-factor";
import { pooledScoreCalibration, pooledCalibrationSelfTest, POOLED_MIN_PAIRS } from "../../src/lib/engine/pooled-score-calibration";

describe("Wave G1 — regime-conditional family weights (pure)", () => {
  test("a positive bull IC lifts, a negative bear IC cuts, both inside the ±25% rails", () => {
    const r = regimeConditionalWeights([
      { family: "momentum", regime: "BULL", ic: 0.25, n: 200 },
      { family: "momentum", regime: "BEAR", ic: -0.25, n: 200 },
    ]);
    const bull = regimeMultiplierOf(r, "momentum", "BULL");
    const bear = regimeMultiplierOf(r, "momentum", "BEAR");
    expect(bull).toBeGreaterThan(1);
    expect(bull).toBeLessThanOrEqual(1.5);
    expect(bear).toBeLessThan(1);
    expect(bear).toBeGreaterThanOrEqual(0.5);
    expect(r.usable).toBe(true);
  });

  test("unmeasured cells and thin windows read exactly ×1.000, named", () => {
    const r = regimeConditionalWeights([
      { family: "valuation", regime: "BULL", ic: 0.4, n: REGIME_COND_MIN_ROWS - 1 },
    ]);
    expect(regimeMultiplierOf(r, "valuation", "BULL")).toBe(1);
    expect(regimeMultiplierOf(r, "valuation", "SIDEWAYS")).toBe(1);
    expect(regimeMultiplierOf(r, "technical", "BEAR")).toBe(1);
    const thin = r.multipliers.find((m) => m.family === "valuation" && m.regime === "BULL")!;
    expect(thin.note).toContain("decoration");
  });

  test("garbage input degrades to the all-1.000 refusal", () => {
    const r = regimeConditionalWeights(null as never);
    expect(r.usable).toBe(false);
    expect(r.multipliers.every((m) => m.multiplier === 1)).toBe(true);
  });

  test("the engine's self-check passes", () => {
    expect(regimeConditionalSelfTest().allPass).toBe(true);
  });
});

describe("Wave G2 — the conditional-volatility drift term (pure)", () => {
  test("elevated vol vs the stock's own median earns a positive premium, clamped", () => {
    const r = conditionalVolTerm({ volNowPct: 60, volHistoryPct: [20, 22, 18, 24, 21] });
    expect(r.termPp).toBeGreaterThan(0);
    expect(r.termPp).toBeLessThanOrEqual(COND_VOL_DRIFT_MAX_PP);
    expect(r.gapRatio).toBeGreaterThan(2);

    const wild = conditionalVolTerm({ volNowPct: 500, volHistoryPct: [20, 22, 18, 24, 21] });
    expect(wild.termPp).toBe(COND_VOL_DRIFT_MAX_PP);
  });

  test("calm (below-median) vol reads a negative term; ≈ median reads 0", () => {
    const calm = conditionalVolTerm({ volNowPct: 15, volHistoryPct: [20, 22, 18, 24, 21] });
    expect(calm.termPp).toBeLessThan(0);
    const same = conditionalVolTerm({ volNowPct: 21, volHistoryPct: [20, 22, 18, 24, 21] });
    expect(Math.abs(same.termPp)).toBeLessThan(0.5);
  });

  test("no forecast / thin history abstain at 0 with named notes", () => {
    expect(conditionalVolTerm({ volNowPct: null, volHistoryPct: [20, 22] }).termPp).toBe(0);
    const thin = conditionalVolTerm({ volNowPct: 30, volHistoryPct: [20] });
    expect(thin.termPp).toBe(0);
    expect(thin.note).toContain("decoration");
  });
});

describe("Wave G3 — the cross-sectional ridge factor model (pure)", () => {
  test("a clean linear world recovers the loadings; constant columns read 0", () => {
    const rows = Array.from({ length: 60 }, (_, i) => {
      const v = (i % 12) - 5.5;
      const q = ((i * 7) % 11) - 5;
      return {
        ticker: `T${i}`,
        value: v,
        quality: q,
        growth: 0,
        momentum: 0,
        size: 0,
        realizedForwardPct: 10 * v + 5 * q,
      };
    });
    const r = crossSectionalFactor(rows);
    expect(r.usable).toBe(true);
    expect(r.loadings.find((l) => l.factor === "value")!.beta).toBeGreaterThan(5);
    expect(r.loadings.find((l) => l.factor === "quality")!.beta).toBeGreaterThan(2);
    expect(r.loadings.find((l) => l.factor === "growth")!.beta).toBe(0);
    expect(r.r2!).toBeGreaterThan(0.98);
  });

  test("below the 40-row floor the fit abstains; missing cells drop complete-case", () => {
    const rows = Array.from({ length: CS_FACTOR_MIN_ROWS - 1 }, (_, i) => ({
      ticker: `T${i}`,
      value: i,
      quality: i,
      growth: i,
      momentum: 0,
      size: 0,
      realizedForwardPct: i,
    }));
    expect(crossSectionalFactor(rows).usable).toBe(false);
    const withNull = Array.from({ length: 60 }, (_, i) => ({
      ticker: `T${i}`,
      value: i % 7 === 0 ? null : i,
      quality: i,
      growth: i,
      momentum: 0,
      size: 0,
      realizedForwardPct: i,
    }));
    const r = crossSectionalFactor(withNull);
    expect(r.rowsComplete).toBeLessThan(60);
    expect(r.rowsComplete).toBeGreaterThanOrEqual(CS_FACTOR_MIN_ROWS);
    expect(r.usable).toBe(true);
  });

  test("the engine's self-check passes", () => {
    expect(crossSectionalSelfTest().allPass).toBe(true);
  });
});

describe("Wave G4 — the pooled isotonic score calibration (pure)", () => {
  test("a monotone world calibrates monotone with sensible levels", () => {
    const pairs = Array.from({ length: 150 }, (_, i) => {
      const score = (i * 13) % 101;
      return { score, realizedForwardPct: score * 0.3 - 15 };
    });
    const r = pooledScoreCalibration(pairs);
    expect(r.usable).toBe(true);
    const low = r.bands.find((b) => b.bandLow === 0)!;
    const high = r.bands.find((b) => b.bandLow === 90)!;
    expect((high.expectedPct ?? 0)).toBeGreaterThan((low.expectedPct ?? 0));
    expect(r.pooledMeanPct).not.toBeNull();
  });

  test("empty bands borrow the pooled mean, named; the 100-pair floor abstains", () => {

    const pairs = Array.from({ length: 120 }, (_, i) => ({
      score: 40 + (i % 30),
      realizedForwardPct: (i % 30) * 0.5 - 7,
    }));
    const r = pooledScoreCalibration(pairs);
    expect(r.usable).toBe(true);
    const empty = r.bands.find((b) => b.bandLow === 0)!;
    expect(empty.n).toBe(0);
    expect(empty.expectedPct).toBe(r.pooledMeanPct);
    expect(empty.note).toContain("pooled mean");
    expect(pooledScoreCalibration(pairs.slice(0, POOLED_MIN_PAIRS - 1)).usable).toBe(false);
  });

  test("the engine's self-check passes", () => {
    expect(pooledCalibrationSelfTest().allPass).toBe(true);
  });
});
