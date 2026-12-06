import { describe, expect, test } from "bun:test";
import {
  predictForward,
  type ForwardPrediction,
} from "../../src/lib/engine/forward-prediction";
import { bare, fullStock } from "./forward-prediction.test";

const baseOf = (over: Partial<Parameters<typeof predictForward>[0]>): ForwardPrediction =>
  predictForward({ ...fullStock, ...over });

describe("W1 (plan 1.1): stackedLevelCorrectionPct — the NNLS stack's labelled level correction", () => {
  test("lands at exactly the bias layer's position: same value, same arithmetic, same month-12 base", () => {
    const viaStack = baseOf({ stackedLevelCorrectionPct: 2.1 });
    const viaBias = baseOf({ biasOffsetPct: 2.1 });
    expect(viaStack.stackedAppliedPct).toBe(2.1);
    expect(viaStack.months[11].basePct).toBeCloseTo(viaBias.months[11].basePct, 9);
    expect(viaStack.assumptions.some((a) => a.startsWith("Stacked-ensemble correction +2.1%/yr added to the drift"))).toBe(true);
  });

  test("a correction OF the engine, never a factor row (the bias precedent)", () => {
    const base = predictForward(fullStock);
    const out = baseOf({ stackedLevelCorrectionPct: -1.7 });
    expect(out.stackedAppliedPct).toBe(-1.7);
    expect(out.factorContributions.length).toBe(base.factorContributions.length);
    expect(out.assumptions.some((a) => a.startsWith("Stacked-ensemble correction -1.7%/yr added to the drift"))).toBe(true);
  });

  test("the ±5 defensive clamp bites (the route clamps upstream too — belt and braces)", () => {
    const clampedHigh = baseOf({ stackedLevelCorrectionPct: 9 });
    const clampedLow = baseOf({ stackedLevelCorrectionPct: -99 });
    expect(clampedHigh.stackedAppliedPct).toBe(5);
    expect(clampedLow.stackedAppliedPct).toBe(-5);
    const viaBiasHigh = baseOf({ biasOffsetPct: 9 });
    expect(clampedHigh.months[11].basePct).toBeCloseTo(viaBiasHigh.months[11].basePct, 9);
  });

  test("applied BEFORE the tripwire lock — a locked prediction never regains upside through the stack", () => {
    const out = baseOf({ stackedLevelCorrectionPct: 4, tripwireTriggeredCount: 3 });
    expect(out.tripwireLock!.locked).toBe(true);
    expect(out.stackedAppliedPct).toBe(4);
    expect(out.months[11].basePct).toBeLessThanOrEqual(0);
  });

  test("byte-compat: absent input → absent key, output identical to the pre-W1 engine", () => {
    const base = predictForward(fullStock);
    expect("stackedAppliedPct" in base).toBe(false);
    expect("regimeShrinkAppliedPct" in base).toBe(false);
    const absent = baseOf({ stackedLevelCorrectionPct: null });
    expect("stackedAppliedPct" in absent).toBe(false);

    const junk = baseOf({ stackedLevelCorrectionPct: Number.NaN });
    expect("stackedAppliedPct" in junk).toBe(false);
  });
});

describe("W1 (plan 1.6): regimeConditionalShrinkPct — the penalty-only conviction haircut", () => {
  test("a 20% haircut: visible factor row + assumption line + echo, the call's direction untouched", () => {
    const base = predictForward(fullStock);
    const out = baseOf({ regimeConditionalShrinkPct: 0.2 });
    expect(out.regimeShrinkAppliedPct).toBe(0.2);
    const row = out.factorContributions.find((r) => r.factor.startsWith("Regime-conditional shrink"));
    expect(row).toBeDefined();
    expect(row!.contributionPct!).toBeLessThan(0);
    expect(out.assumptions.some((a) => a.startsWith("REGIME-CONDITIONAL SHRINK: 20.0% conviction haircut"))).toBe(true);

    expect(Math.sign(out.months[11].basePct)).toBe(Math.sign(base.months[11].basePct));
    expect(Math.abs(out.months[11].basePct)).toBeLessThan(Math.abs(base.months[11].basePct));

    expect(out.factorContributions.length).toBe(base.factorContributions.length + 1);
  });

  test("scales the engine call AND its learned corrections together (the whole machine is discounted)", () => {
    const biasOnly = baseOf({ biasOffsetPct: 4 });
    const biasPlusShrink = baseOf({ biasOffsetPct: 4, regimeConditionalShrinkPct: 0.2 });
    expect(biasPlusShrink.regimeShrinkAppliedPct).toBe(0.2);
    expect(Math.abs(biasPlusShrink.months[11].basePct)).toBeLessThan(Math.abs(biasOnly.months[11].basePct));

    expect(biasPlusShrink.biasAppliedPct).toBe(4);
    expect(biasPlusShrink.assumptions.some((a) => a.startsWith("Learned bias correction +4%/yr"))).toBe(true);
  });

  test("penalty-only: negative and zero shrinks are bad data (absent, never a boost); oversized clamps to 0.25", () => {
    const negative = baseOf({ regimeConditionalShrinkPct: -0.5 });
    expect("regimeShrinkAppliedPct" in negative).toBe(false);
    expect(negative.factorContributions.some((r) => r.factor.startsWith("Regime-conditional shrink"))).toBe(false);
    const zero = baseOf({ regimeConditionalShrinkPct: 0 });
    expect("regimeShrinkAppliedPct" in zero).toBe(false);
    const oversized = baseOf({ regimeConditionalShrinkPct: 1.9 });
    expect(oversized.regimeShrinkAppliedPct).toBe(0.25);
    const junk = baseOf({ regimeConditionalShrinkPct: Number.POSITIVE_INFINITY });
    expect("regimeShrinkAppliedPct" in junk).toBe(false);
  });

  test("a locked prediction stays locked: 0%/yr upside survives a haircut untouched", () => {
    const out = baseOf({ regimeConditionalShrinkPct: 0.25, tripwireTriggeredCount: 3 });
    expect(out.tripwireLock!.locked).toBe(true);
    expect(out.months[11].basePct).toBeLessThanOrEqual(0);
    expect(out.regimeShrinkAppliedPct).toBe(0.25);
  });

  test("the stacked correction composes additively before the multiplicative shrink (order pinned)", () => {
    const both = baseOf({ stackedLevelCorrectionPct: 3, regimeConditionalShrinkPct: 0.1 });
    expect(both.stackedAppliedPct).toBe(3);
    expect(both.regimeShrinkAppliedPct).toBe(0.1);

    const stackOnly = baseOf({ stackedLevelCorrectionPct: 3 });
    expect(Math.abs(both.months[11].basePct)).toBeLessThan(Math.abs(stackOnly.months[11].basePct));
  });
});

describe("W1: byte-compat on the bare input (no drivers at all)", () => {
  test("the refused path carries neither echo (the corrections never fabricate a call)", () => {
    const out = predictForward(bare({}));
    expect(out.usable).toBe(false);
    expect("stackedAppliedPct" in out).toBe(false);
    expect("regimeShrinkAppliedPct" in out).toBe(false);
  });
});
