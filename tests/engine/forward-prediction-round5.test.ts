import { describe, expect, test } from "bun:test";
import {
  predictForward,
  FAST_SIGNAL_GROUP_FACTORS,
  type ForwardPredictionInput,
} from "../../src/lib/engine/forward-prediction";
import { bare } from "./forward-prediction.test";

import { RESIDUAL_MOM_MIN_MONTHS } from "../../src/lib/engine/residual-momentum";
import { DISAGREEMENT_MAX_WIDENING } from "../../src/lib/engine/model-disagreement";
import { BAND_HARD_CAP_PCT } from "../../src/lib/engine/band-calibration";

const base = bare({ earningsCagrPct: 10, revenueCagrPct: 10 });

const residualMonthly = (window12: number[]): NonNullable<ForwardPredictionInput["residualMomentumMonthly"]> => {
  const stock = Array.from({ length: 40 }, (_, i) =>
    i <= 26 ? 0 : i <= 38 ? window12[i - 27] : 99,
  );
  return {
    stockMonthlyReturnsPct: stock,
    indexMonthlyReturnsPct: Array.from({ length: 40 }, () => 0),
  };
};

const WINDOW_PLUS = [1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];

const WINDOW_MINUS = [-1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1];

const WINDOW_CLAMP = [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

function decayPath12m(slowPct: number, fastPct: number): number {
  let c = 1;
  for (let j = 1; j <= 12; j++) {
    const annual = slowPct + fastPct * Math.pow(0.5, j / 6);
    c *= Math.pow(1 + annual / 100, 1 / 12);
  }
  return (c - 1) * 100;
}

describe("R5-2b — the Blitz residual-momentum qualifier (beside the momentum factor)", () => {
  test("absent input → no row, no assumption (the pre-Round-5 behaviour)", () => {
    const out = predictForward({ ...base, momentumScore: 80 });
    expect(out.factorContributions.some((r) => r.factor.includes("Residual momentum"))).toBe(false);
    expect(out.assumptions.some((a) => a.includes("RESIDUAL MOMENTUM"))).toBe(false);
  });

  test(`below the engine's own ${RESIDUAL_MOM_MIN_MONTHS}-month floor → BYTE-IDENTICAL (deep-equal)`, () => {
    const withMomentum = { ...base, momentumScore: 80 };
    const plain = predictForward(withMomentum);

    const short = residualMonthly(WINDOW_PLUS);
    const stock35 = short.stockMonthlyReturnsPct.slice(0, 35);
    const index35 = short.indexMonthlyReturnsPct.slice(0, 35);
    const out = predictForward({
      ...withMomentum,
      residualMomentumMonthly: { stockMonthlyReturnsPct: stock35, indexMonthlyReturnsPct: index35 },
    });
    expect(out).toEqual(plain);
  });

  test("positive residual momentum CONFIRMS the momentum tilt — the exact hand-derived qualifier 2√(11/35)", () => {
    const out = predictForward({
      ...base,
      momentumScore: 80,
      residualMomentumMonthly: residualMonthly(WINDOW_PLUS),
    });
    const row = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)");
    expect(row).toBeDefined();

    expect(row!.contributionPct).toBeCloseTo(2 * Math.sqrt(11 / 35), 10);
    expect(row!.note).toContain("0.56");
    expect(out.assumptions.some((a) => a.includes("RESIDUAL MOMENTUM"))).toBe(true);

    const momRow = out.factorContributions.find((r) => r.factor.startsWith("Momentum —"))!;
    expect(momRow.contributionPct).toBeCloseTo(2.4, 10);

    expect(out.months[11].basePct).toBeCloseTo(decayPath12m(10, 2.4 + 2 * Math.sqrt(11 / 35)), 8);
  });

  test("negative residual momentum DAMPENS — the mirror window gives −2√(11/35)", () => {
    const out = predictForward({
      ...base,
      momentumScore: 80,
      residualMomentumMonthly: residualMonthly(WINDOW_MINUS),
    });
    const row = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)");
    expect(row!.contributionPct).toBeCloseTo(-2 * Math.sqrt(11 / 35), 10);
  });

  test("volScaled beyond +1 CLAMPS at +2%/yr (eleven +1s and one 0 → volScaled 11)", () => {
    const out = predictForward({
      ...base,
      momentumScore: 80,
      residualMomentumMonthly: residualMonthly(WINDOW_CLAMP),
    });
    const row = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)");
    expect(row!.contributionPct).toBe(2);
  });

  test("the skipped month does not count — +99 in the most-recent month leaves the qualifier exact", () => {

    const out = predictForward({
      ...base,
      momentumScore: 80,
      residualMomentumMonthly: residualMonthly(WINDOW_PLUS),
    });
    const row = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)");
    expect(row!.note).toContain("most-recent month skipped");
  });

  test("NO momentum factor → NO qualifier (a qualifier with nothing to qualify is no term)", () => {
    const plain = predictForward(base);
    const out = predictForward({ ...base, residualMomentumMonthly: residualMonthly(WINDOW_PLUS) });
    expect(out.factorContributions.some((r) => r.factor.includes("Residual momentum"))).toBe(false);
    expect(out.months[11].basePct).toBeCloseTo(10, 8);
    expect(out).toEqual(plain);
  });

  test("Hurst-damped with the momentum family (H = 0.4 → ×0.75)", () => {
    const out = predictForward({
      ...base,
      momentumScore: 80,
      hurstExponent: 0.4,
      residualMomentumMonthly: residualMonthly(WINDOW_PLUS),
    });
    const row = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)");
    expect(row!.contributionPct).toBeCloseTo(2 * Math.sqrt(11 / 35) * 0.75, 10);
    const momRow = out.factorContributions.find((r) => r.factor.startsWith("Momentum —"))!;
    expect(momRow.contributionPct).toBeCloseTo(2.4 * 0.75, 10);
  });

  test("the qualifier is INSIDE the fast-signal group cap (membership + a fired cap)", () => {

    expect(FAST_SIGNAL_GROUP_FACTORS).toContain("Residual momentum — the momentum qualifier (Blitz)");

    const out = predictForward({
      ...base,
      momentumScore: 90,
      technicalMomentumPct: 5,
      residualMomentumMonthly: residualMonthly(WINDOW_CLAMP),
    });
    expect(out.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(true);
    const resRow = out.factorContributions.find((r) => r.factor === "Residual momentum — the momentum qualifier (Blitz)")!;

    expect(resRow.contributionPct).toBeCloseTo(2 * (8 / 10.2), 10);
  });
});

describe("R5-2b — the disagreement band multiplier (widens the readout, never the call)", () => {
  test("absent / ≤ 1 / exactly 1.0 → BYTE-IDENTICAL (deep-equal)", () => {
    const plain = predictForward(base);
    expect(predictForward({ ...base, disagreementBandMultiplier: null })).toEqual(plain);
    expect(predictForward({ ...base, disagreementBandMultiplier: 1 })).toEqual(plain);
    expect(predictForward({ ...base, disagreementBandMultiplier: 0.9 })).toEqual(plain);
  });

  test("×1.25 alone engages the ONE band system: 24 (LOW base) → 30 exactly, its own multiplier row + notes", () => {
    const plain = predictForward(base);
    const out = predictForward({ ...base, disagreementBandMultiplier: 1.25 });

    expect(out.months[11].basePct).toBeCloseTo(plain.months[11].basePct, 10);
    expect(out.factorContributions).toEqual(plain.factorContributions);

    expect(out.bandComposition).toBeDefined();
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(30, 10);
    const row = out.bandComposition!.multipliers.find((m) => m.reason.startsWith("Cross-method disagreement"));
    expect(row).toBeDefined();
    expect(row!.factor).toBeCloseTo(1.25, 10);

    expect(out.months[11].bearPct).toBeCloseTo(10 - 30, 8);
    expect(out.months[11].bullPct).toBeCloseTo(10 + 30, 8);

    expect(out.assumptions.some((a) => a.includes("METHOD DISAGREEMENT") && a.includes("Diether"))).toBe(true);
  });

  test("APPENDS after the band engine's own multipliers (GARCH first, disagreement last)", () => {

    const out = predictForward({ ...base, garchVolPct: 80, disagreementBandMultiplier: 1.25 });
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(42, 10);
    const reasons = out.bandComposition!.multipliers.map((m) => m.reason);
    const garchIdx = reasons.findIndex((r) => r.startsWith("GARCH(1,1)"));
    const disagreeIdx = reasons.findIndex((r) => r.startsWith("Cross-method disagreement"));
    expect(garchIdx).toBeGreaterThanOrEqual(0);
    expect(disagreeIdx).toBeGreaterThan(garchIdx);
  });

  test(`the ${BAND_HARD_CAP_PCT}%/yr hard cap rules — ×2.75 on the LOW base would be 66 → capped, disclosed`, () => {
    const out = predictForward({ ...base, disagreementBandMultiplier: 2.75 });
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(BAND_HARD_CAP_PCT, 10);
    expect(out.assumptions.some((a) => a.includes("METHOD DISAGREEMENT") && a.includes("capped"))).toBe(true);
    expect(out.months[11].bearPct).toBeCloseTo(10 - BAND_HARD_CAP_PCT, 6);
  });

  test(`the engine's own multiplier ceiling is ×${1 + DISAGREEMENT_MAX_WIDENING} (the route passes the engine's output — the documented range)`, () => {

    const out = predictForward({ ...base, disagreementBandMultiplier: 1 + DISAGREEMENT_MAX_WIDENING });
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(24 * 1.5, 10);
  });

  test("the multiplier alone engages the band path even with NO other band input (the empirical-multiplier precedent)", () => {

    const out = predictForward({ ...base, disagreementBandMultiplier: 1.1 });
    expect(out.bandComposition).toBeDefined();
    expect(out.bandComposition!.baseHalfWidthPct).toBeCloseTo(24, 10);
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(26.4, 8);
  });
});
