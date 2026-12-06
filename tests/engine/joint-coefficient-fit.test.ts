import { describe, expect, test } from "bun:test";
import {
  fitJointCoefficients,
  JOINT_COEFFICIENT_SHRINK_K,
  type JointCoefficientFitResult,
} from "../../src/lib/engine/joint-coefficient-fit";
import type { RidgeLearnRow } from "../../src/lib/engine/self-learning-weights";

const rowsOf = (m: number): RidgeLearnRow[] =>
  Array.from({ length: 12 }, (_, i) => ({
    factorContributions: { "Test factor": i + 1 },
    realizedExcessPct: m * (i + 1),
  }));

describe("fitJointCoefficients — the slopes in the contributions' own units", () => {
  test("y = 2x exactly: β(0.1) = 2·143/143.1 = 1.9986024 (GCV picks the grid's smallest λ for an exact fit)", () => {
    const fit = fitJointCoefficients(rowsOf(2));
    expect(fit).not.toBeNull();
    expect(fit!.lambda).toBe(0.1);
    expect(fit!.perFactor[0]!.slope).toBeCloseTo(286 / 143.1, 6);
    expect(fit!.n).toBe(12);
    expect(fit!.version).toBe(1);
  });

  test("the EB shrinkage toward the hand-set 1.0: shrunk = 1 + (β−1)·12/32 = 1.3744764 stays INSIDE the OD4 [0.5, 1.5] band (no clamp); y = 5x bites at 1.5 (flagged, never silent)", () => {
    const fit = fitJointCoefficients(rowsOf(2))!;
    expect(JOINT_COEFFICIENT_SHRINK_K).toBe(20);
    expect(fit.perFactor[0]!.weight).toBeCloseTo(1.3744759, 6);
    expect(fit.perFactor[0]!.capped).toBe(false);
    const fit5 = fitJointCoefficients(rowsOf(5))!;

    expect(fit5.perFactor[0]!.weight).toBe(1.5);
    expect(fit5.perFactor[0]!.capped).toBe(true);
    expect(fit5.summary).toContain("[0.5, 1.5]");
  });

  test("an exact fit is a DETERMINISTIC relationship (SE = 0, slope ≠ 0) → it SURVIVES the FDR gate (the champion-challenger precedent)", () => {
    const fit = fitJointCoefficients(rowsOf(2))!;
    expect(fit.perFactor[0]!.fdrVerdict).toBe("SURVIVES");
  });

  test("y = 0.8x: β(0.1) = 0.8·143/143.1 = 0.799441; shrunk = 1 − 0.200559×0.375 = 0.9247904 — UNCAPPED, the exact pin", () => {
    const fit = fitJointCoefficients(rowsOf(0.8))!;
    expect(fit.perFactor[0]!.slope).toBeCloseTo(0.7994409, 6);
    expect(fit.perFactor[0]!.weight).toBeCloseTo(0.9247904, 6);
    expect(fit.perFactor[0]!.capped).toBe(false);
  });

  test("the SURVIVES weight REPLACES the multiplier (never compounds on the current weight — double-counting is named)", () => {

    const fit = fitJointCoefficients(rowsOf(0.8), { "Test factor": 1.1 })!;
    expect(fit.perFactor[0]!.weight).toBeCloseTo(0.9247904, 6);
  });

  test("a NOT SIGNIFICANT coefficient keeps its CURRENT weight (the hand-set number stands)", () => {

    const rows = Array.from({ length: 12 }, (_, i) => ({
      factorContributions: { "Noise factor": i + 1 },
      realizedExcessPct: i % 2 === 0 ? 5 : -5,
    }));
    const fit = fitJointCoefficients(rows, { "Noise factor": 1.1 })!;
    const f = fit.perFactor[0]!;
    expect(f.slope).toBeCloseTo(-0.1960784, 6);
    expect(f.fdrVerdict).toBe("NOT SIGNIFICANT");
    expect(f.weight).toBe(1.1);
    expect(f.capped).toBe(false);
  });

  test("the INTERCEPT is reported, never applied: y = 5 + x recovers α = 5 + 6.5×(1−143/143.1) = 5.0045423 and no INTERCEPT weight exists", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      factorContributions: { "Test factor": i + 1 },
      realizedExcessPct: 5 + (i + 1),
    }));
    const fit = fitJointCoefficients(rows)!;
    expect(fit.interceptPct).toBeCloseTo(5.0045423, 6);
    expect("INTERCEPT" in fit.weights).toBe(false);
    expect(Object.keys(fit.weights)).toEqual(["Test factor"]);
    expect(fit.summary).toContain("REPORTED ONLY");
  });

  test("an unrelated factor's current weight passes through untouched", () => {
    const fit = fitJointCoefficients(rowsOf(2), { "Unrelated factor": 1.15 })!;
    expect(fit.weights["Unrelated factor"]).toBe(1.15);
  });
});

describe("fitJointCoefficients — the honesty floors (null-honest, the hand-set numbers stand)", () => {
  test("9 rows < the 10-complete-case-row floor → null", () => {
    const thin = Array.from({ length: 9 }, (_, i) => ({
      factorContributions: { "Test factor": i + 1 },
      realizedExcessPct: 2 * (i + 1),
    }));
    expect(fitJointCoefficients(thin)).toBeNull();
  });

  test("12 rows but only 9 COMPLETE-CASE (the factor missing on 3) → null (the same floor, complete-case discipline)", () => {
    const sparse: RidgeLearnRow[] = Array.from({ length: 12 }, (_, i): RidgeLearnRow => ({
      factorContributions: i < 9 ? { "Test factor": i + 1 } : {},
      realizedExcessPct: 2 * (i + 1),
    }));
    expect(fitJointCoefficients(sparse)).toBeNull();
  });

  test("a factor that never reaches the 10-sample floor never enters the design (its weight is untouched)", () => {
    const mixed: RidgeLearnRow[] = [
      ...rowsOf(2),
      { factorContributions: { "Thin factor": 3 }, realizedExcessPct: 1 },
    ];
    const fit = fitJointCoefficients(mixed)!;
    expect(fit.weights["Thin factor"]).toBeUndefined();
    expect(fit.perFactor.some((f) => f.factor === "Thin factor")).toBe(false);
  });

  test("a CONSTANT factor column carries no slope — listed honestly as ZERO VARIANCE, weight unchanged", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      factorContributions: { "Test factor": i + 1, "Constant factor": 7 },
      realizedExcessPct: 2 * (i + 1),
    }));
    const fit = fitJointCoefficients(rows)!;
    const constant = fit.perFactor.find((f) => f.factor === "Constant factor")!;
    expect(constant.fdrVerdict).toBe("ZERO VARIANCE — NO SLOPE");
    expect(constant.slope).toBe(0);
    expect(constant.weight).toBe(1);
  });

  test("a constant OUTCOME teaches nothing → null", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      factorContributions: { "Test factor": i + 1 },
      realizedExcessPct: 7,
    }));
    expect(fitJointCoefficients(rows)).toBeNull();
  });

  test("junk inputs are refused, never propagated: empty / null rows / non-finite realized", () => {
    expect(fitJointCoefficients([])).toBeNull();

    expect(
      fitJointCoefficients(
        [null, undefined, { factorContributions: null, realizedExcessPct: 1 }] as unknown as RidgeLearnRow[],
      ),
    ).toBeNull();
    expect(
      fitJointCoefficients(
        Array.from({ length: 12 }, () => ({
          factorContributions: { "Test factor": Number.NaN },
          realizedExcessPct: 5,
        })),
      ),
    ).toBeNull();
  });

  test("non-finite realized rows are excluded, not propagated (a fit on the finite remainder)", () => {
    const rows: RidgeLearnRow[] = [
      ...rowsOf(2),
      { factorContributions: { "Test factor": 13 }, realizedExcessPct: Number.NaN },
      { factorContributions: { "Test factor": 14 }, realizedExcessPct: Number.POSITIVE_INFINITY },
    ];
    const fit = fitJointCoefficients(rows) as JointCoefficientFitResult | null;
    expect(fit).not.toBeNull();
    expect(fit!.n).toBe(12);
  });
});
