import { describe, expect, test } from "bun:test";
import { drawdownFromPeak, recoveryNeededPct, recoveryYears, governorLadder, constitutionTrim } from "../../src/lib/engine/survival-math";

describe("survival-math — the drawdown governor", () => {
  test("the recovery arithmetic (the famous rows)", () => {
    expect(recoveryNeededPct(-20)).toBeCloseTo(25, 2);
    expect(recoveryNeededPct(-50)).toBeCloseTo(100, 2);
    expect(recoveryNeededPct(-10)).toBeCloseTo(11.1, 1);
    expect(recoveryYears(-20, 20)).toBeCloseTo(1.22, 2);
    expect(recoveryYears(-50, 20)).toBeCloseTo(3.8, 1);
    expect(recoveryNeededPct(-100)).toBeNull();
    expect(recoveryYears(-20, 0)).toBeNull();
  });

  test("the drawdown read from a series", () => {
    const read = drawdownFromPeak([100, 120, 90, 110, 95]);
    expect(read!.currentDdPct).toBeCloseTo(-20.8, 1);
    expect(read!.maxDdPct).toBeCloseTo(-25, 1);
    expect(drawdownFromPeak([100, 110])!.currentDdPct).toBe(0);
    expect(drawdownFromPeak([100])).toBeNull();
  });

  test("the ladder + the constitution trim", () => {
    const ladder = governorLadder();
    expect(ladder).toHaveLength(6);
    expect(ladder[4]!.recoveryPct).toBeCloseTo(100, 1);
    expect(ladder[1]!.yearsAt12).toBeCloseTo(2, 0);
    const cl = [{ atPct: -10, trimToExposurePct: 80 }, { atPct: -20, trimToExposurePct: 50 }];
    expect(constitutionTrim(-5, cl)).toBeNull();
    expect(constitutionTrim(-12, cl)?.trimToExposurePct).toBe(80);
    expect(constitutionTrim(-23, cl)?.trimToExposurePct).toBe(50);
  });
});
