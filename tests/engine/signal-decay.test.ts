import { describe, expect, test } from "bun:test";

import {
  SIGNAL_HALF_LIFE_DEFAULT_MONTHS,
  SIGNAL_HALF_LIFE_MAX_MONTHS,
  SIGNAL_HALF_LIFE_MIN_MONTHS,
  SIGNAL_HALF_LIFE_MIN_HORIZONS,
  SIGNAL_HALF_LIFE_MIN_SAMPLES_PER_HORIZON,
  SIGNAL_HALF_LIVES_SETTING_KEY,
  decayContribution,
  measureHalfLifeMonths,
  parseHalfLifeSet,
} from "@/lib/engine/signal-decay";
import {
  FAST_SIGNAL_HALF_LIFE_MONTHS,
  predictForward,
  type ForwardPredictionInput,
} from "@/lib/engine/forward-prediction";

describe("signal-decay · measureHalfLifeMonths (the C7 fit)", () => {
  test("equal-weight pin: rates .8/.65/.55 at 3/6/12 → HL 3.5 (hand-derived)", () => {

    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.8, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.halfLifeMonths).toBe(3.5);
    expect(fit!.clamped).toBe(false);
    expect(fit!.horizonsUsed).toBe(3);
    expect(fit!.samplesTotal).toBe(30);
    expect(fit!.slopePerMonth).toBeCloseTo(-0.196801, 5);
  });

  test("steeper pin: rates .9/.7/.55 at 3/6/12 → HL 3.0 (hand-derived)", () => {

    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.9, n: 10 },
      { horizonMonths: 6, agreementRate: 0.7, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.halfLifeMonths).toBe(3.0);
    expect(fit!.clamped).toBe(false);
  });

  test("n-weighting changes the fit: 20 samples on the near horizon pull HL up", () => {

    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.8, n: 20 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.slopePerMonth).toBeCloseTo(-0.199084, 5);
    expect(fit!.samplesTotal).toBe(40);
  });

  test("duplicate horizons merge n-weighted (0.7 and 0.9 at h=3 → 0.8)", () => {
    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.7, n: 10 },
      { horizonMonths: 3, agreementRate: 0.9, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.halfLifeMonths).toBe(3.5);
    expect(fit!.horizonsUsed).toBe(3);
    expect(fit!.samplesTotal).toBe(40);
  });

  test("guards: < 3 horizons → null; thin horizons (n < 5) dropped → null", () => {
    expect(measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.8, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
    ])).toBeNull();
    expect(measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.8, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 4 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ])).toBeNull();
    expect(measureHalfLifeMonths([])).toBeNull();
    expect(measureHalfLifeMonths(null as unknown as [])).toBeNull();
  });

  test("guard: a coin-edge horizon (rate ≤ 0.5) carries no decaying edge — dropped", () => {
    expect(measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.5, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.55, n: 10 },
    ])).toBeNull();
  });

  test("guard: a RISING measured edge (slope ≥ 0) is not a decay → null", () => {
    expect(measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.55, n: 10 },
      { horizonMonths: 6, agreementRate: 0.65, n: 10 },
      { horizonMonths: 12, agreementRate: 0.8, n: 10 },
    ])).toBeNull();
  });

  test("clamp low band: a near-flat decay (rates .9/.88/.86) clamps to 24 months", () => {

    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.9, n: 10 },
      { horizonMonths: 6, agreementRate: 0.88, n: 10 },
      { horizonMonths: 12, agreementRate: 0.86, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.halfLifeMonths).toBe(SIGNAL_HALF_LIFE_MAX_MONTHS);
    expect(fit!.clamped).toBe(true);
  });

  test("clamp high band: a collapsing edge (rates .99/.55/.505) clamps to 2 months", () => {

    const fit = measureHalfLifeMonths([
      { horizonMonths: 3, agreementRate: 0.99, n: 10 },
      { horizonMonths: 6, agreementRate: 0.55, n: 10 },
      { horizonMonths: 12, agreementRate: 0.505, n: 10 },
    ]);
    expect(fit).not.toBeNull();
    expect(fit!.halfLifeMonths).toBe(SIGNAL_HALF_LIFE_MIN_MONTHS);
    expect(fit!.clamped).toBe(true);
  });

  test("the exported constants pin the contract", () => {
    expect(SIGNAL_HALF_LIFE_DEFAULT_MONTHS).toBe(6);
    expect(SIGNAL_HALF_LIFE_MIN_MONTHS).toBe(2);
    expect(SIGNAL_HALF_LIFE_MAX_MONTHS).toBe(24);
    expect(SIGNAL_HALF_LIFE_MIN_HORIZONS).toBe(3);
    expect(SIGNAL_HALF_LIFE_MIN_SAMPLES_PER_HORIZON).toBe(5);
    expect(SIGNAL_HALF_LIVES_SETTING_KEY).toBe("signal-half-lives");

    expect(FAST_SIGNAL_HALF_LIFE_MONTHS).toBe(SIGNAL_HALF_LIFE_DEFAULT_MONTHS);
  });
});

describe("signal-decay · decayContribution (the FIX-E-3 form)", () => {
  test("HL 6 reproduces the legacy arithmetic exactly", () => {
    expect(decayContribution(8, 6, 6)).toBe(4);
    expect(decayContribution(8, 12, 6)).toBe(2);
    expect(decayContribution(-5, 6, 6)).toBe(-2.5);
  });

  test("a faster half-life decays faster", () => {
    expect(decayContribution(8, 6, 3)).toBe(2);
    expect(decayContribution(8, 0, 3)).toBe(8);
  });

  test("guards: a non-positive/NaN half-life falls back to the default 6", () => {
    expect(decayContribution(8, 6, 0)).toBe(4);
    expect(decayContribution(8, 6, Number.NaN)).toBe(4);
    expect(decayContribution(8, -3, 6)).toBe(8);
    expect(decayContribution(Number.NaN, 6, 6)).toBe(0);
  });
});

describe("signal-decay · parseHalfLifeSet (the persisted store reader)", () => {
  test("valid store round-trips; out-of-band values are re-clamped on read", () => {
    expect(parseHalfLifeSet('{"A": 3.5, "B": 12}')).toEqual({ A: 3.5, B: 12 });
    expect(parseHalfLifeSet('{"A": 3.5, "B": 500}')).toEqual({ A: 3.5, B: 24 });
    expect(parseHalfLifeSet('{"A": 3.5, "B": 0.1}')).toEqual({ A: 3.5, B: 2 });
  });

  test("junk entries are dropped; everything junk → null (absent, never guessed)", () => {
    expect(parseHalfLifeSet('{"A": 3.5, "B": "fast", "C": null}')).toEqual({ A: 3.5 });
    expect(parseHalfLifeSet("{}")).toBeNull();
    expect(parseHalfLifeSet("not json")).toBeNull();
    expect(parseHalfLifeSet("")).toBeNull();
    expect(parseHalfLifeSet(null)).toBeNull();
    expect(parseHalfLifeSet("[1,2,3]")).toBeNull();
    expect(parseHalfLifeSet('"a string"')).toBeNull();
  });
});

const baseInput: ForwardPredictionInput = {
  ticker: "HLTEST",
  name: "Half-Life Test Co",
  price: 100,
  earningsCagrPct: 12,
  revenueCagrPct: 10,
  rocePct: 22,
  pe: 20,
  sectorMedianPe: 25,
  iiScore: 70,
  qualityScore: 72,
  orderMomentumPct: null,
  orderWins12m: null,
  scoreTrendPct: null,
  momentumScore: 90,
  investorConsensusScore: 65,
};

describe("signal-decay · forward-prediction wiring (C7)", () => {
  test("byte-compat: absent map, empty map, and an all-6 map all give the EXACT legacy path", () => {
    const legacy = predictForward(baseInput);
    expect(legacy.usable).toBe(true);
    const absent = predictForward({ ...baseInput });
    const empty = predictForward({ ...baseInput, fastSignalHalfLives: {} });
    const allSix = predictForward({
      ...baseInput,
      fastSignalHalfLives: { "Momentum — 12-1 + relative strength + 52w-high + volume": 6 },
    });
    expect(absent.months).toEqual(legacy.months);
    expect(empty.months).toEqual(legacy.months);
    expect(allSix.months).toEqual(legacy.months);
  });

  test("a measured 3-month momentum half-life pulls the month-12 base BELOW the default-6 path", () => {
    const legacy = predictForward(baseInput);
    const fast = predictForward({
      ...baseInput,
      fastSignalHalfLives: { "Momentum — 12-1 + relative strength + 52w-high + volume": 3 },
    });
    expect(fast.usable).toBe(true);

    expect(fast.months[11].basePct).toBeLessThan(legacy.months[11].basePct);

    expect(fast.months[0].basePct).toBeLessThan(legacy.months[0].basePct);

    expect(
      fast.assumptions.some((a) => a.includes("MEASURED HALF-LIVES") && a.includes("Momentum HL 3mo")),
    ).toBe(true);

    expect(
      fast.assumptions.some((a) => a.includes("FAST-SIGNAL DECAY") && a.includes("ledger-measured half-life")),
    ).toBe(true);
  });

  test("the default path still carries the exact legacy decay note (no MEASURED line)", () => {
    const legacy = predictForward(baseInput);
    expect(legacy.assumptions.some((a) => a.includes("halves every 6 months"))).toBe(true);
    expect(legacy.assumptions.some((a) => a.includes("MEASURED HALF-LIVES"))).toBe(false);
  });

  test("junk map values are ignored per-factor (a string/NaN entry → the default 6)", () => {
    const legacy = predictForward(baseInput);
    const junk = predictForward({
      ...baseInput,
      fastSignalHalfLives: {
        "Momentum — 12-1 + relative strength + 52w-high + volume": Number.NaN,
        "Not A Factor": 3,
      } as unknown as Record<string, number>,
    });
    expect(junk.months).toEqual(legacy.months);
  });
});
