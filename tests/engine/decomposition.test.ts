import { describe, expect, test } from "bun:test";
import {
  decomposeExpectedReturn,
  decomposeBandEdge,
  DECOMPOSITION_DEFAULT_HORIZON_MONTHS,
} from "../../src/lib/engine/decomposition";

describe("decomposeExpectedReturn — null-honesty", () => {
  test("no growth base → null (there is no decomposition without an earnings view)", () => {
    expect(decomposeExpectedReturn({ growthBasePct: null, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 30 })).toBeNull();
  });

  test("NaN / non-finite growth base → null, never a fabricated split", () => {
    expect(decomposeExpectedReturn({ growthBasePct: Number.NaN })).toBeNull();
    expect(decomposeExpectedReturn({ growthBasePct: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe("decomposeExpectedReturn — the three honest legs", () => {
  test("the worked split: growth 14 · PE 20 → exit 24 · dividend 1.5 · total 40 → 14 / +20 / 1.5 / remainder 4.5", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 14,
      currentPe: 20,
      exitPeAssumption: 24,
      dividendYieldPct: 1.5,
      totalExpectedPct: 40,
    });
    expect(r).not.toBeNull();
    expect(r!.earningsPct).toBe(14);
    expect(r!.multiplePct).toBeCloseTo(20, 9);
    expect(r!.dividendPct).toBe(1.5);
    expect(r!.interactionPct).toBeCloseTo(4.5, 9);

    expect(r!.earningsPct + r!.multiplePct + r!.dividendPct + r!.interactionPct).toBeCloseTo(40, 9);
  });

  test("a de-rating exit multiple is a NEGATIVE leg: PE 20 → exit 15 → −25%", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 20,
      currentPe: 20,
      exitPeAssumption: 15,
      dividendYieldPct: 0,
      totalExpectedPct: 5,
    });
    expect(r!.multiplePct).toBeCloseTo(-25, 9);

    expect(r!.interactionPct).toBeCloseTo(10, 9);
    expect(r!.earningsPct + r!.multiplePct + r!.dividendPct + r!.interactionPct).toBeCloseTo(5, 9);
  });

  test("no exit-multiple assumption → multiple leg 0, NAMED in the note (never a guessed re-rating)", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 14,
      currentPe: 20,
      exitPeAssumption: null,
      dividendYieldPct: 1.5,
      totalExpectedPct: 20,
    });
    expect(r!.multiplePct).toBe(0);
    expect(r!.interactionPct).toBeCloseTo(4.5, 9);
    expect(r!.note).toContain("no exit-multiple assumption → multiple leg 0");
  });

  test("no current P/E → multiple leg 0, named (the re-rating needs both legs)", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 10,
      currentPe: null,
      exitPeAssumption: 24,
      totalExpectedPct: 12,
    });
    expect(r!.multiplePct).toBe(0);
    expect(r!.note).toContain("no current P/E → multiple leg 0");
  });

  test("a zero/negative P/E leg is bad data, treated as absent: multiple stays 0", () => {
    expect(
      decomposeExpectedReturn({ growthBasePct: 10, currentPe: 20, exitPeAssumption: 0 })!.multiplePct,
    ).toBe(0);
    expect(
      decomposeExpectedReturn({ growthBasePct: 10, currentPe: -5, exitPeAssumption: 24 })!.multiplePct,
    ).toBe(0);
  });

  test("no dividend yield stored → dividend leg 0, named in the note", () => {
    const r = decomposeExpectedReturn({ growthBasePct: 10, dividendYieldPct: null });
    expect(r!.dividendPct).toBe(0);
    expect(r!.note).toContain("no dividend yield stored → dividend leg 0");
  });
});

describe("decomposeExpectedReturn — the remainder leg + the note", () => {
  test("no total expected return provided → interaction 0, the note says so", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 14,
      currentPe: 20,
      exitPeAssumption: 24,
      dividendYieldPct: 1.5,
      totalExpectedPct: null,
    });
    expect(r!.interactionPct).toBe(0);
    expect(r!.note).toContain("no total expected return provided → interaction/remainder leg 0");
  });

  test("the note names which leg carries the call (earnings dominates here)", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 14,
      currentPe: 20,
      exitPeAssumption: 21,
      dividendYieldPct: 1.5,
      totalExpectedPct: 25,
    });
    expect(r!.note).toContain("this call is carried by earnings");
    expect(r!.note).toContain("not re-rating");
  });

  test("a dominant multiple leg flips the phrasing: carried by multiple, not the business's own compounding", () => {
    const r = decomposeExpectedReturn({
      growthBasePct: 2,
      currentPe: 10,
      exitPeAssumption: 14,
      dividendYieldPct: 1,
      totalExpectedPct: 45,
    });
    expect(r!.note).toContain("this call is carried by multiple");
    expect(r!.note).toContain("not the business's own compounding");
  });

  test("all three legs ~0 → the note says no single leg dominates (the call rests on the other terms)", () => {
    const r = decomposeExpectedReturn({ growthBasePct: 0, currentPe: null, exitPeAssumption: null });
    expect(r!.earningsPct).toBe(0);
    expect(r!.note).toContain("no single leg dominates");
  });

  test("horizonMonths: default 12, echoed in the result and the note; a custom horizon echoes too", () => {
    const a = decomposeExpectedReturn({ growthBasePct: 10 });
    expect(a!.horizonMonths).toBe(DECOMPOSITION_DEFAULT_HORIZON_MONTHS);
    expect(a!.horizonMonths).toBe(12);
    expect(a!.note).toContain("Over the 12-month horizon:");
    const b = decomposeExpectedReturn({ growthBasePct: 10, horizonMonths: 6 });
    expect(b!.horizonMonths).toBe(6);
    expect(b!.note).toContain("Over the 6-month horizon:");

    const c = decomposeExpectedReturn({ growthBasePct: 10, horizonMonths: -3 });
    expect(c!.horizonMonths).toBe(12);
  });

  test("the sum identity holds across vectors: legs + remainder === total whenever a total exists", () => {
    const vectors = [
      { growthBasePct: 14, currentPe: 20, exitPeAssumption: 24, dividendYieldPct: 1.5, totalExpectedPct: 40 },
      { growthBasePct: -8, currentPe: 30, exitPeAssumption: 18, dividendYieldPct: 0.5, totalExpectedPct: -12 },
      { growthBasePct: 25, currentPe: null, exitPeAssumption: null, dividendYieldPct: null, totalExpectedPct: 31 },
      { growthBasePct: 6, currentPe: 15, exitPeAssumption: 15, dividendYieldPct: 3, totalExpectedPct: 9.75 },
    ];
    for (const v of vectors) {
      const r = decomposeExpectedReturn(v)!;
      expect(
        r.earningsPct + r.multiplePct + r.dividendPct + r.interactionPct,
      ).toBeCloseTo(v.totalExpectedPct as number, 9);
    }
  });
});

describe("decomposeBandEdge — null-honesty", () => {
  test("junk edgeTotalPct (NaN / ±Infinity) → null (no story about a number that does not exist)", () => {
    expect(decomposeBandEdge({ edge: "bear", edgeTotalPct: Number.NaN, growthBasePct: 10, currentPe: 20 })).toBeNull();
    expect(decomposeBandEdge({ edge: "bull", edgeTotalPct: Number.POSITIVE_INFINITY, growthBasePct: 10 })).toBeNull();
  });

  test("no growth base → the EARNINGS story is null, NAMED in the note (there is no base to move from)", () => {
    const r = decomposeBandEdge({ edge: "bear", edgeTotalPct: -8, growthBasePct: null, currentPe: 20 });
    expect(r).not.toBeNull();
    expect(r!.earningsDrivenGrowthPct).toBeNull();
    expect(r!.note).toContain("no growth base stored");
  });

  test("no current P/E → the MULTIPLE story is null, NAMED in the note", () => {
    const r = decomposeBandEdge({ edge: "bear", edgeTotalPct: -8, growthBasePct: 10, currentPe: null });
    expect(r).not.toBeNull();
    expect(r!.multipleDrivenExitPe).toBeNull();
    expect(r!.note).toContain("no current P/E stored");
  });

  test("an edge too deep for ANY positive multiple → the multiple story is null, NAMED (never clamped into sense)", () => {

    const r = decomposeBandEdge({ edge: "bear", edgeTotalPct: -200, growthBasePct: 10, currentPe: 20 });
    expect(r!.multipleDrivenExitPe).toBeNull();
    expect(r!.note).toContain("deeper than any multiple can price");
  });
});

describe("decomposeBandEdge — the worked example (g 10 · m +10 · d 1 · base 22%)", () => {
  test("BEAR edge 0: earnings alone −10%/yr (exactly), multiple alone 18× (exactly)", () => {
    const r = decomposeBandEdge({
      edge: "bear",
      edgeTotalPct: 0,
      growthBasePct: 10,
      currentPe: 20,
      exitPeAssumption: 22,
      dividendYieldPct: 1,
    });
    expect(r!.edge).toBe("bear");
    expect(r!.edgeTotalPct).toBe(0);

    expect(r!.earningsDrivenGrowthPct).toBeCloseTo(-10, 9);

    expect(r!.multipleDrivenExitPe).toBeCloseTo(18, 9);
  });

  test("BULL edge 40: earnings alone +26.36%/yr, multiple alone 25.27×", () => {
    const r = decomposeBandEdge({
      edge: "bull",
      edgeTotalPct: 40,
      growthBasePct: 10,
      currentPe: 20,
      exitPeAssumption: 22,
      dividendYieldPct: 1,
    });

    expect(r!.earningsDrivenGrowthPct).toBeCloseTo(2900 / 110, 9);

    expect(r!.multipleDrivenExitPe).toBeCloseTo((20 * 139) / 110, 9);
  });

  test("the algebra identity holds BOTH ways on vectors: each story alone reproduces the edge exactly", () => {
    const vectors = [
      { edge: "bear" as const, edgeTotalPct: -8, growthBasePct: 10, currentPe: 20, exitPeAssumption: 22, dividendYieldPct: 1 },
      { edge: "bull" as const, edgeTotalPct: 33, growthBasePct: 14, currentPe: 30, exitPeAssumption: 21, dividendYieldPct: 0.5 },
      { edge: "bear" as const, edgeTotalPct: -25, growthBasePct: -8, currentPe: 15, exitPeAssumption: 18, dividendYieldPct: 2 },
      { edge: "bull" as const, edgeTotalPct: 61, growthBasePct: 25, currentPe: 40, exitPeAssumption: 50, dividendYieldPct: 0 },
    ];
    for (const v of vectors) {
      const r = decomposeBandEdge(v)!;
      const m = (v.exitPeAssumption! / v.currentPe! - 1) * 100;
      const d = v.dividendYieldPct ?? 0;

      expect((1 + r.earningsDrivenGrowthPct! / 100) * (1 + m / 100) - 1 + d / 100).toBeCloseTo(
        v.edgeTotalPct / 100,
        9,
      );

      const mEdge = (r.multipleDrivenExitPe! / v.currentPe! - 1) * 100;
      expect((1 + v.growthBasePct! / 100) * (1 + mEdge / 100) - 1 + d / 100).toBeCloseTo(
        v.edgeTotalPct / 100,
        9,
      );
    }
  });

  test("no exit-multiple assumption → the earnings story holds the multiple FLAT (m = 0, NAMED)", () => {
    const r = decomposeBandEdge({ edge: "bear", edgeTotalPct: -8, growthBasePct: 10, currentPe: 20, exitPeAssumption: null });

    expect(r!.earningsDrivenGrowthPct).toBeCloseTo(-8, 9);
    expect(r!.note).toContain("multiple held flat");
  });

  test("the note states both stories in plain English and echoes the base call", () => {
    const r = decomposeBandEdge({
      edge: "bear",
      edgeTotalPct: 0,
      growthBasePct: 10,
      currentPe: 20,
      exitPeAssumption: 22,
      dividendYieldPct: 1,
    });
    expect(r!.note).toContain("BEAR edge");
    expect(r!.note).toContain("(a) EARNINGS alone");
    expect(r!.note).toContain("(b) MULTIPLE alone");
    expect(r!.note).toContain("(the call's base: +10%/yr)");
    expect(r!.note).toContain("compress to 18×");
  });
});
