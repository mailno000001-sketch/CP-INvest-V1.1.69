import { describe, expect, test } from "bun:test";
import {
  conformalBand,
  conformalCalibrationSelection,
  CONFORMAL_MIN_CALIBRATION,
  CONFORMAL_RANK_FLOAT_GUARD,
  splitConformalHalfWidth,
  type ConformalCalibration,
} from "../../src/lib/engine/conformal-prediction";
import { percentile } from "../../src/lib/engine/math";
import { mulberry32 } from "../../src/lib/engine/monte-carlo-bands";

const resid = (n: number): ConformalCalibration[] =>
  Array.from({ length: n }, (_, i) => ({ predicted: 0, realized: i + 1 }));

describe("CONFORMAL — constants (pinned)", () => {
  test("the calibration floor and the rank float guard", () => {
    expect(CONFORMAL_MIN_CALIBRATION).toBe(30);

    expect(Math.ceil(10 * 0.9)).toBe(9);
    expect(Math.ceil(9 * 0.9)).toBe(9);
    expect(CONFORMAL_RANK_FLOAT_GUARD).toBe(1e-12);
  });
});

describe("CONFORMAL — the finite-sample rank, hand-derived", () => {
  test("n=40, ε=0.2 → k = ceil(41·0.8) = 33 → the 33rd smallest residual", () => {

    const r = splitConformalHalfWidth(resid(40), 0.2)!;
    expect(r).not.toBeNull();
    expect(r.quantileRank).toBe(33);
    expect(r.halfWidth).toBe(33);
    expect(r.epsilon).toBe(0.2);
    expect(r.coverageTarget).toBeCloseTo(0.8, 15);
    expect(r.nCalibration).toBe(40);
  });

  test("an ORDER STATISTIC, not an interpolated quantile: 33 ≠ percentile([1..40], 80) = 32.2", () => {

    const r = splitConformalHalfWidth(resid(40), 0.2)!;
    expect(percentile(Array.from({ length: 40 }, (_, i) => i + 1), 80)).toBeCloseTo(32.2, 12);
    expect(r.halfWidth).not.toBeCloseTo(32.2, 12);
    expect(r.halfWidth).toBe(33);
  });

  test("input order is irrelevant: shuffled residuals give the same order statistic", () => {
    const shuffled = [
      7, 40, 3, 19, 1, 33, 12, 28, 5, 36, 15, 22, 9, 31, 2, 38, 17, 25, 11, 34,
      6, 29, 14, 21, 4, 39, 8, 26, 16, 23, 10, 35, 13, 30, 18, 27, 20, 32, 24, 37,
    ];
    const calib: ConformalCalibration[] = shuffled.map((v) => ({ predicted: 0, realized: v }));
    const r = splitConformalHalfWidth(calib, 0.2)!;
    expect(r.quantileRank).toBe(33);
    expect(r.halfWidth).toBe(33);
    expect(r.nCalibration).toBe(40);
  });

  test("n=30 (the floor), ε=0.2 → k = ceil(31·0.8) = 25 → the 25th smallest", () => {

    const r = splitConformalHalfWidth(resid(30), 0.2)!;
    expect(r.quantileRank).toBe(25);
    expect(r.halfWidth).toBe(25);
    expect(r.nCalibration).toBe(30);
  });

  test("ε=0.5, n=40 → k = ceil(41·0.5) = 21 → the 21st smallest (a wide ε, a low bar)", () => {
    const r = splitConformalHalfWidth(resid(40), 0.5)!;
    expect(r.quantileRank).toBe(21);
    expect(r.halfWidth).toBe(21);
    expect(r.coverageTarget).toBeCloseTo(0.5, 15);
  });

  test("ties: identical residuals are all the same order statistic", () => {

    const calib = Array.from({ length: 40 }, () => ({ predicted: 10, realized: 15 }));
    const r = splitConformalHalfWidth(calib, 0.2)!;
    expect(r.halfWidth).toBe(5);
    expect(r.quantileRank).toBe(33);
  });

  test("realistic signed errors: only the ABSOLUTE residuals enter the order", () => {

    const errs = [1, -2, 3, -4, 5, -6, 7, -8, 9, -10, 11, -12, 13, -14, 15, -16, 17, -18, 19, -20,
      21, -22, 23, -24, 25, -26, 27, -28, 29, -30, 31, -32, 33, -34, 35, -36, 37, -38, 39, -40];
    const calib = errs.map((e) => ({ predicted: 100, realized: 100 + e }));
    const r = splitConformalHalfWidth(calib, 0.2)!;

    expect(r.halfWidth).toBe(33);
    expect(r.quantileRank).toBe(33);
  });
});

describe("CONFORMAL — the rank boundary (k = n and k = n+1, at the calibration floor)", () => {
  test("n=30, ε=0.05 → k = ceil(31·0.95) = 30 = n → the MAX residual", () => {

    const r = splitConformalHalfWidth(resid(30), 0.05)!;
    expect(r.quantileRank).toBe(30);
    expect(r.halfWidth).toBe(30);
    expect(r.coverageTarget).toBeCloseTo(0.95, 15);
  });

  test("n=30, ε=0.03 → k = ceil(31·0.97) = 31 > 30 → null (unprovable ε)", () => {

    expect(splitConformalHalfWidth(resid(30), 0.03)).toBeNull();
    const huge = Array.from({ length: 30 }, () => ({ predicted: 0, realized: 1e9 }));
    expect(splitConformalHalfWidth(huge, 0.03)).toBeNull();
  });

  test("the exact-integer rank boundary: ε = 1/31 at n = 30 → k = 30 (the guard's job)", () => {

    const r = splitConformalHalfWidth(resid(30), 1 / 31)!;
    expect(r.quantileRank).toBe(30);
    expect(r.halfWidth).toBe(30);
  });
});

describe("CONFORMAL — floors and null-honesty", () => {
  test("n = 29 (one short of the floor) → null; the floor is not advisory", () => {
    expect(splitConformalHalfWidth(resid(29), 0.2)).toBeNull();

  });

  test("junk calibration entries are dropped, not imputed — nCalibration says who stayed", () => {

    const calib: ConformalCalibration[] = resid(40);
    for (const i of [0, 3, 7, 11, 15, 19, 23, 27, 31, 35, 39]) calib[i] = { predicted: Number.NaN, realized: 1 };
    expect(splitConformalHalfWidth(calib, 0.2)).toBeNull();

    const calib2: ConformalCalibration[] = resid(40);
    for (const i of [1, 4, 8, 12, 16, 20, 24, 28, 32, 36]) calib2[i] = { predicted: 1, realized: Number.POSITIVE_INFINITY };
    const r = splitConformalHalfWidth(calib2, 0.2)!;
    expect(r.nCalibration).toBe(30);
    expect(r.quantileRank).toBe(25);
    expect(r.halfWidth).toBe(34);
  });

  test("structurally unusable inputs → null", () => {
    expect(splitConformalHalfWidth(null as unknown as ConformalCalibration[], 0.2)).toBeNull();
    expect(splitConformalHalfWidth(undefined as unknown as ConformalCalibration[], 0.2)).toBeNull();
    expect(splitConformalHalfWidth([] as ConformalCalibration[], 0.2)).toBeNull();
    expect(splitConformalHalfWidth("no" as unknown as ConformalCalibration[], 0.2)).toBeNull();
  });

  test("ε outside (0,1) → null, up front (never laundered through the rank formula)", () => {

    expect(splitConformalHalfWidth(resid(40), 0)).toBeNull();
    expect(splitConformalHalfWidth(resid(40), 1)).toBeNull();
    expect(splitConformalHalfWidth(resid(40), -0.1)).toBeNull();
    expect(splitConformalHalfWidth(resid(40), 1.5)).toBeNull();
    expect(splitConformalHalfWidth(resid(40), Number.NaN)).toBeNull();
    expect(splitConformalHalfWidth(resid(40), Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("CONFORMAL — the note carries the guarantee", () => {
  test("exchangeability precondition, the coverage number, order-statistic provenance", () => {
    const r = splitConformalHalfWidth(resid(40), 0.2)!;
    expect(r.note).toContain("exchangeability");
    expect(r.note).toContain("80.0%");
    expect(r.note).toContain("rank-33");
    expect(r.note).toContain("40 sorted");
    expect(r.note).toContain("never interpolated");
    expect(r.note).toContain("regime shifts");
  });
});

describe("CONFORMAL — conformalBand (pure arithmetic)", () => {
  test("lower = point − halfWidth, upper = point + halfWidth", () => {
    expect(conformalBand(100, 12.5)).toEqual({ lower: 87.5, upper: 112.5 });
    expect(conformalBand(-10, 2.5)).toEqual({ lower: -12.5, upper: -7.5 });
    expect(conformalBand(0, 0)).toEqual({ lower: 0, upper: 0 });
  });
});

describe("CONFORMAL — determinism", () => {
  test("same inputs → identical outputs (deep, JSON round-trip)", () => {
    const calib = resid(37).map((p, i) => ({ predicted: p.predicted + (i % 3), realized: p.realized * 1.1 - (i % 5) }));
    const a = splitConformalHalfWidth(calib, 0.15)!;
    const b = splitConformalHalfWidth(calib, 0.15)!;
    expect(a).toEqual(b);
    expect(a).toEqual(JSON.parse(JSON.stringify(b!)));
  });
});

describe("CONFORMAL — the coverage guarantee (seeded, exchangeable)", () => {
  test("60 calibration errors, ε=0.2 → k=49; 2000 fresh draws covered at 0.84 ≥ 0.80", () => {

    const rng = mulberry32(1234);
    const calibration: ConformalCalibration[] = Array.from({ length: 60 }, () => ({
      predicted: 100,
      realized: 100 + (rng() - 0.5) * 10,
    }));
    const hw = splitConformalHalfWidth(calibration, 0.2)!;
    expect(hw).not.toBeNull();
    expect(hw.quantileRank).toBe(49);
    expect(hw.nCalibration).toBe(60);

    expect(hw.halfWidth).toBeCloseTo(4.217622894793749, 15);

    let covered = 0;
    for (let i = 0; i < 2000; i++) {
      const realized = 100 + (rng() - 0.5) * 10;
      if (Math.abs(realized - 100) <= hw.halfWidth) covered++;
    }
    expect(covered).toBe(1680);
    expect(covered / 2000).toBeGreaterThanOrEqual(0.8);
  });
});

describe("conformalCalibrationSelection — live-first, union fallback, disclosed mixture", () => {
  const pair = (p: number, r: number): ConformalCalibration => ({ predicted: p, realized: r });

  test("live set alone meets the floor → live-only basis, reconstructed pairs NOT folded in", () => {
    const live = Array.from({ length: 30 }, (_, i) => pair(i, i + 1));
    const recon = Array.from({ length: 500 }, (_, i) => pair(i, i + 2));
    const sel = conformalCalibrationSelection(live, recon);
    expect(sel.basis).toBe("live");
    expect(sel.liveN).toBe(30);
    expect(sel.reconstructedN).toBe(0);
    expect(sel.set).toHaveLength(30);
    expect(sel.note).toContain("30 matured live calls");
  });

  test("live set below the floor + reconstructed pairs → the UNION, mixture disclosed", () => {
    const live = Array.from({ length: 7 }, (_, i) => pair(i, i + 1));
    const recon = Array.from({ length: 33 }, (_, i) => pair(i, i + 2));
    const sel = conformalCalibrationSelection(live, recon);
    expect(sel.basis).toBe("live+reconstructed");
    expect(sel.liveN).toBe(7);
    expect(sel.reconstructedN).toBe(33);
    expect(sel.set).toHaveLength(40);
    expect(sel.set[0]).toEqual(live[0]);
    expect(sel.set[7]).toEqual(recon[0]);
    expect(sel.note).toContain("40 matured pairs");
    expect(sel.note).toContain("7 live + 33 walk-forward-reconstructed");

    expect(splitConformalHalfWidth(sel.set, 0.2)).not.toBeNull();
  });

  test("both empty / null inputs → the honest empty selection, never a fabricated pair", () => {
    const selNull = conformalCalibrationSelection(null, undefined);
    expect(selNull.set).toHaveLength(0);
    expect(selNull.basis).toBe("live");
    expect(selNull.liveN).toBe(0);
    expect(selNull.reconstructedN).toBe(0);
    expect(selNull.note).toContain("No matured calibration pairs yet");
    const selEmpty = conformalCalibrationSelection([], []);
    expect(selEmpty.set).toHaveLength(0);

    expect(splitConformalHalfWidth(selEmpty.set, 0.2)).toBeNull();
  });

  test("junk entries (non-objects, NaN/±Inf sides) are dropped, never imputed", () => {
    const live = [
      ...Array.from({ length: 29 }, (_, i) => pair(i, i + 1)),
      { predicted: Number.NaN, realized: 1 },
      null,
      { predicted: 1, realized: Number.POSITIVE_INFINITY },
    ] as unknown as ConformalCalibration[];
    const sel = conformalCalibrationSelection(live, []);
    expect(sel.liveN).toBe(29);
    expect(sel.set).toHaveLength(29);

    expect(splitConformalHalfWidth(sel.set, 0.2)).toBeNull();
  });

  test("selection feeds the engine end-to-end: union rescues a starved live ledger", () => {

    const rng = mulberry32(20261107);
    const live = Array.from({ length: 12 }, () => pair(10, 10 + (rng() - 0.5) * 8));
    const recon = Array.from({ length: 28 }, () => pair(10, 10 + (rng() - 0.5) * 8));
    expect(splitConformalHalfWidth(live, 0.2)).toBeNull();
    const sel = conformalCalibrationSelection(live, recon);
    const hw = splitConformalHalfWidth(sel.set, 0.2);
    expect(hw).not.toBeNull();
    expect(hw!.nCalibration).toBe(40);
    expect(sel.basis).toBe("live+reconstructed");
  });
});
