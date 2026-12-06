import { describe, expect, test } from "bun:test";
import {
  residualMomentum,
  RESIDUAL_MOM_MIN_MONTHS,
  RESIDUAL_MOM_NEGATIVE_MAX,
  RESIDUAL_MOM_POSITIVE_MIN,
  RESIDUAL_MOM_WINDOW,
} from "../../src/lib/engine/residual-momentum";

const alt = (n: number): number[] => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 2 : -2));

describe("residual-momentum — the β̂ conventions", () => {
  test("40 months of r = 1.5·r_mkt → β̂ EXACTLY 1.5, zero residuals, 50 NEUTRAL", () => {
    const mkt = alt(40);
    const stk = mkt.map((m) => 1.5 * m);
    const r = residualMomentum(stk, mkt);
    expect(r).not.toBeNull();
    expect(r!.beta).toBe(1.5);
    expect(r!.residualSum12m1).toBe(0);
    expect(r!.residualVol).toBe(0);
    expect(r!.volScaled).toBe(0);
    expect(r!.score).toBe(50);
    expect(r!.verdict).toBe("NEUTRAL");
    expect(r!.nMonths).toBe(40);
    expect(r!.note).toContain("numerically flat");
  });

  test("flat-at-zero index → β̂ := 0 minimum-norm, residuals = r exactly (the skip proven)", () => {
    const mkt: Array<number | null> = new Array(40).fill(0);
    const stk: Array<number | null> = new Array(40).fill(0);

    const win = [1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
    for (let i = 0; i < win.length; i++) stk[27 + i] = win[i];
    stk[39] = 99;
    const r = residualMomentum(stk, mkt);
    expect(r).not.toBeNull();
    expect(r!.beta).toBe(0);
    expect(r!.nMonths).toBe(40);

    expect(r!.residualSum12m1).toBe(2);
    expect(r!.residualVol).toBeCloseTo(Math.sqrt(35 / 33), 12);
    expect(r!.volScaled).toBeCloseTo(Math.sqrt(11 / 35), 12);
    expect(r!.score).toBe(64.02);
    expect(r!.verdict).toBe("NEUTRAL");
    expect(r!.note).toContain("minimum-norm");
    expect(r!.note).toContain("most recent month is SKIPPED");
  });

  test("changing ONLY the skipped most-recent month leaves every output identical", () => {
    const mkt: Array<number | null> = new Array(40).fill(0);
    const build = (last: number): Array<number | null> => {
      const stk: Array<number | null> = new Array(40).fill(0);
      const win = [1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
      for (let i = 0; i < win.length; i++) stk[27 + i] = win[i];
      stk[39] = last;
      return stk;
    };
    expect(residualMomentum(build(99), mkt)).toEqual(residualMomentum(build(-5000), mkt));
    expect(RESIDUAL_MOM_WINDOW).toBe(12);
  });

  test("constant NON-zero index → null (the regression is unidentified)", () => {
    const mkt = new Array(40).fill(2);
    const stk = alt(40);
    expect(residualMomentum(stk, mkt)).toBeNull();
  });
});

describe("residual-momentum — the score map and verdicts", () => {

  const run = (win: number[]): ReturnType<typeof residualMomentum> => {
    const mkt: Array<number | null> = new Array(40).fill(0);
    const stk: Array<number | null> = new Array(40).fill(0);
    for (let i = 0; i < win.length; i++) stk[27 + i] = win[i];
    return residualMomentum(stk, mkt);
  };

  test("scale invariance: [2×7, −2×5] gives the identical volScaled and score", () => {
    const a = run([1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1]);
    const b = run([2, 2, 2, 2, 2, 2, 2, -2, -2, -2, -2, -2]);
    expect(b!.volScaled).toBe(a!.volScaled);
    expect(b!.score).toBe(a!.score);
    expect(b!.score).toBe(64.02);
  });

  test("POSITIVE interior: [1×8, −1×4] → volScaled 2√(11/32), score 79.32", () => {
    const r = run([1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1]);
    expect(r).not.toBeNull();
    expect(r!.volScaled).toBeCloseTo(2 * Math.sqrt(11 / 32), 12);
    expect(r!.score).toBe(79.32);
    expect(r!.verdict).toBe("POSITIVE_RESIDUAL_MOMENTUM");
  });

  test("NEGATIVE interior: [−1×8, 1×4] → score 20.68", () => {
    const r = run([-1, -1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1]);
    expect(r).not.toBeNull();
    expect(r!.volScaled).toBeCloseTo(-2 * Math.sqrt(11 / 32), 12);
    expect(r!.score).toBe(20.68);
    expect(r!.verdict).toBe("NEGATIVE");
  });

  test("clamped at the ±2σ ends: [1×6, 0×6] → 100, mirror → 0", () => {
    const pos = run([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect(pos!.volScaled).toBeCloseTo(Math.sqrt(11), 12);
    expect(pos!.score).toBe(100);
    expect(pos!.verdict).toBe("POSITIVE_RESIDUAL_MOMENTUM");
    const neg = run([-1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0]);
    expect(neg!.volScaled).toBeCloseTo(-Math.sqrt(11), 12);
    expect(neg!.score).toBe(0);
    expect(neg!.verdict).toBe("NEGATIVE");
  });

  test("single-spike windows read volScaled exactly ±1: [0×11, ±12] → 75 / 25", () => {
    const pos = run([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12]);
    expect(pos!.residualSum12m1).toBe(12);
    expect(pos!.residualVol).toBeCloseTo(Math.sqrt(12), 12);
    expect(pos!.volScaled).toBeCloseTo(1, 12);
    expect(pos!.score).toBe(75);
    expect(pos!.verdict).toBe("POSITIVE_RESIDUAL_MOMENTUM");
    const neg = run([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -12]);
    expect(neg!.volScaled).toBeCloseTo(-1, 12);
    expect(neg!.score).toBe(25);
    expect(neg!.verdict).toBe("NEGATIVE");
  });

  test("the verdict thresholds are the exported constants on the rounded score", () => {
    expect(RESIDUAL_MOM_POSITIVE_MIN).toBe(70);
    expect(RESIDUAL_MOM_NEGATIVE_MAX).toBe(30);

  });
});

describe("residual-momentum — floors and alignment", () => {
  test("30 months → null; 36 overlapping pairs → computes (the paper's floor)", () => {
    const mkt = alt(30);
    expect(residualMomentum(mkt.map((m) => 1.5 * m), mkt)).toBeNull();
    const mkt36 = alt(36);
    const r = residualMomentum(mkt36.map((m) => 1.5 * m), mkt36);
    expect(r).not.toBeNull();
    expect(r!.nMonths).toBe(36);
    expect(r!.beta).toBe(1.5);
    expect(RESIDUAL_MOM_MIN_MONTHS).toBe(36);
  });

  test("nulls drop PAIRS (never re-paired): 35 pairs → null; same-position nulls → 36 pairs compute", () => {
    const mkt = alt(40);
    const stk = mkt.map((m) => 1.5 * m);

    const mktWithNulls: Array<number | null> = [...mkt];
    for (const i of [0, 1, 2, 3, 4]) mktWithNulls[i] = null;
    expect(residualMomentum(stk, mktWithNulls)).toBeNull();

    const stkAligned: Array<number | null> = [...stk];
    const mktAligned: Array<number | null> = [...mkt];
    for (const i of [0, 1, 2, 3]) {
      stkAligned[i] = null;
      mktAligned[i] = null;
    }
    const r = residualMomentum(stkAligned, mktAligned);
    expect(r).not.toBeNull();
    expect(r!.nMonths).toBe(36);

    const stkOff: Array<number | null> = [...stk];
    const mktOff: Array<number | null> = [...mkt];
    for (const i of [0, 1, 2, 3]) stkOff[i] = null;
    for (const i of [4, 5, 6, 7]) mktOff[i] = null;
    expect(residualMomentum(stkOff, mktOff)).toBeNull();
  });

  test("length mismatch truncates to the common span (the finitePairs convention)", () => {
    const mkt = alt(44);
    const stk = alt(40).map((m) => 1.5 * m);
    const r = residualMomentum(stk, mkt);
    expect(r).not.toBeNull();
    expect(r!.nMonths).toBe(40);
    expect(r!.beta).toBe(1.5);
  });

  test("deterministic: identical input → identical output", () => {
    const mkt = alt(40);
    const stk = mkt.map((m) => 1.5 * m + 0.001);
    const a = residualMomentum(stk, mkt);
    const b = residualMomentum([...stk], [...mkt]);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
