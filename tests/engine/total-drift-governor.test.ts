import { describe, expect, test } from "bun:test";
import {
  predictForward,
  TOTAL_DRIFT_GOVERNOR_CAP_PCT,
  TOTAL_DRIFT_GOVERNOR_FLOOR_PCT,
  type ForwardPredictionInput,
} from "../../src/lib/engine/forward-prediction";

const bare = (over: Partial<ForwardPredictionInput>): ForwardPredictionInput => ({
  ticker: "G1",
  name: "Governor Test Industries",
  price: null,
  earningsCagrPct: null,
  revenueCagrPct: null,
  rocePct: null,
  pe: null,
  sectorMedianPe: null,
  iiScore: null,
  qualityScore: null,
  orderMomentumPct: null,
  orderWins12m: null,
  scoreTrendPct: null,
  ...over,
});

const T_II = "Quality — Defensive Strength score";
const T_ORDER = "Orders — tracked order wins";
const T_VAL = "Valuation — P/E vs sector median";
const T_TREND = "Score trend — improving vs deteriorating";

const atCapExactly = bare({
  ticker: "G1ATCAP",
  earningsCagrPct: 25,
  revenueCagrPct: 25,
  iiScore: 100,
  qualityScore: 100,
  orderMomentumPct: 10,
  orderWins12m: 2,
});

const insideFloorCovCapped = bare({
  ticker: "G1IN",
  price: 100,
  earningsCagrPct: -60,
  revenueCagrPct: -60,
  pe: 100,
  sectorMedianPe: 20,
  iiScore: 0,
  qualityScore: 0,
  orderMomentumPct: -20,
  surveillanceTiltPct: -3,
});

const beyondCap = bare({
  ticker: "G1OVER",
  price: 100,
  earningsCagrPct: 90,
  revenueCagrPct: 90,
  pe: 10,
  sectorMedianPe: 40,
  iiScore: 100,
  qualityScore: 100,
  orderMomentumPct: 30,
  orderWins12m: 5,
});

const FLOOR_W = [6, 6, 6, 5, 3];
const FLOOR_SUM_W = FLOOR_W.reduce((s, x) => s + x, 0);
const FLOOR_SUM_W2 = FLOOR_W.reduce((s, x) => s + x * x, 0);
const FLOOR_N_EFF = (FLOOR_SUM_W * FLOOR_SUM_W) / FLOOR_SUM_W2;
const FLOOR_DEFLATOR = Math.min(1, Math.sqrt(FLOOR_N_EFF / FLOOR_W.length));
const FLOOR_CAPPED_TILT_SUM = -FLOOR_SUM_W * FLOOR_DEFLATOR;
const BEYOND_FLOOR_RAW = -25 + FLOOR_CAPPED_TILT_SUM - 5 - 5 - 1.5;
const beyondFloor = bare({
  ticker: "G1UNDER",
  price: 100,
  earningsCagrPct: -90,
  revenueCagrPct: -85,
  pe: 100,
  sectorMedianPe: 88,
  iiScore: 0,
  orderMomentumPct: -12,
  orderWins12m: 1,
  scoreTrendPct: -60,
  surveillanceTiltPct: -3,
  biasOffsetPct: -5,
  stackedLevelCorrectionPct: -5,
  condVolTermPp: -1.5,

  measuredTiltCorrelations: [
    [T_II, T_ORDER],
    [T_II, T_VAL],
    [T_II, T_TREND],
    [T_ORDER, T_VAL],
    [T_ORDER, T_TREND],
    [T_VAL, T_TREND],

    ["Exchange surveillance — ASM/GSM stage", T_II],
    ["Exchange surveillance — ASM/GSM stage", T_ORDER],
    ["Exchange surveillance — ASM/GSM stage", T_VAL],
    ["Exchange surveillance — ASM/GSM stage", T_TREND],
  ].map(([a, b]) => ({ pair: [a, b] as [string, string], rho: 0 })),
});

describe("predictForward — the TOTAL-DRIFT GOVERNOR (investor-review fix G1)", () => {
  test("boundary honesty AT the cap: a drift of exactly +40.0 does NOT bind (only beyond binds)", () => {
    const out = predictForward(atCapExactly);
    expect(out.usable).toBe(true);
    expect("totalDriftGovernor" in out).toBe(false);
    expect(out.assumptions.some((a) => a.includes("TOTAL-DRIFT GOVERNOR"))).toBe(false);
    expect(out.factorContributions.some((r) => r.factor.startsWith("Total-drift governor"))).toBe(false);

    expect(out.months[11].basePct).toBeCloseTo(40, 6);
  });

  test("inside the bounds on the downside: the covariance-capped −45.7% stack stays silent (the caps compose, never double-count)", () => {
    const out = predictForward(insideFloorCovCapped);
    expect(out.usable).toBe(true);
    expect("totalDriftGovernor" in out).toBe(false);
    expect(out.assumptions.some((a) => a.includes("TOTAL-DRIFT GOVERNOR"))).toBe(false);

    expect(out.months[11].basePct).toBeGreaterThan(TOTAL_DRIFT_GOVERNOR_FLOOR_PCT);
    expect(out.months[11].basePct).toBeLessThan(-40);
  });

  test("beyond the cap: the raw +57.9%/yr stack is governed to EXACTLY +40 — echo + row + assumption, all reconciling", () => {
    const out = predictForward(beyondCap);
    expect(out.usable).toBe(true);
    const echo = out.totalDriftGovernor;
    expect(echo).toBeDefined();
    expect(echo!.bound).toBe("cap");
    expect(echo!.governedPct).toBe(TOTAL_DRIFT_GOVERNOR_CAP_PCT);
    expect(echo!.governedPct).toBe(40);

    expect(echo!.rawPct).toBeGreaterThan(50);
    expect(echo!.rawPct).toBeLessThan(72);

    expect(echo!.rawPct + echo!.deltaPct).toBeCloseTo(echo!.governedPct, 6);

    const row = out.factorContributions.find((r) => r.factor.startsWith("Total-drift governor"));
    expect(row).toBeDefined();
    expect(row!.contributionPct).not.toBeNull();
    expect(row!.contributionPct!).toBeCloseTo(echo!.deltaPct, 6);

    expect(out.assumptions.some((a) => a.includes("TOTAL-DRIFT GOVERNOR"))).toBe(true);
  });

  test("beyond the cap: the 12-month base path compounds the GOVERNED rate (+40, not the raw stack)", () => {
    const out = predictForward(beyondCap);

    expect(out.months[11].basePct).toBeCloseTo(40, 6);

    expect(out.months[11].basePct).toBeLessThan(50);
  });

  test("beyond the floor: the first-principles −61.87%/yr stack is governed to EXACTLY −60 — echo + row + assumption", () => {
    const out = predictForward(beyondFloor);
    expect(out.usable).toBe(true);
    const echo = out.totalDriftGovernor;
    expect(echo).toBeDefined();
    expect(echo!.bound).toBe("floor");
    expect(echo!.governedPct).toBe(TOTAL_DRIFT_GOVERNOR_FLOOR_PCT);
    expect(echo!.governedPct).toBe(-60);

    expect(echo!.rawPct).toBeCloseTo(BEYOND_FLOOR_RAW, 4);
    expect(BEYOND_FLOOR_RAW).toBeLessThan(-60);

    expect(echo!.rawPct + echo!.deltaPct).toBeCloseTo(echo!.governedPct, 6);
    const row = out.factorContributions.find((r) => r.factor.startsWith("Total-drift governor"));
    expect(row).toBeDefined();
    expect(row!.contributionPct).not.toBeNull();
    expect(row!.contributionPct!).toBeCloseTo(echo!.deltaPct, 6);
    expect(out.assumptions.some((a) => a.includes("TOTAL-DRIFT GOVERNOR"))).toBe(true);
  });

  test("beyond the floor: the swing rides the GOVERNED path's month-2 read, never the raw stack", () => {
    const out = predictForward(beyondFloor);
    expect(out.swing).not.toBeNull();
    expect(out.swing!.direction).toBe("bearish");
    expect(out.swing!.expectedMovePct).not.toBeNull();

    expect(out.swing!.expectedMovePct!).toBeCloseTo(out.months[1].basePct, 6);

    expect(out.swing!.expectedMovePct!).toBeGreaterThan(-15);
    expect(out.swing!.expectedMovePct!).toBeLessThan(-12);
  });

  test("the swing signal rides the governed drift on the cap side too (+40 → ≈ +5.77% at 2m, never the raw +9%+)", () => {
    const out = predictForward(beyondCap);
    expect(out.swing).not.toBeNull();
    expect(out.swing!.direction).toBe("bullish");
    expect(out.swing!.expectedMovePct).not.toBeNull();

    expect(out.swing!.expectedMovePct!).toBeGreaterThan(4);
    expect(out.swing!.expectedMovePct!).toBeLessThan(7);
  });

  test("no NaN anywhere in the governed output (the null-honesty law)", () => {
    for (const fixture of [beyondCap, beyondFloor]) {
      const out = predictForward(fixture);
      expect(Number.isFinite(out.months[11].basePct)).toBe(true);
      expect(Number.isFinite(out.months[11].bearPct)).toBe(true);
      expect(Number.isFinite(out.months[11].bullPct)).toBe(true);
      const echo = out.totalDriftGovernor;
      expect(echo).toBeDefined();
      expect(Number.isFinite(echo!.rawPct)).toBe(true);
      expect(Number.isFinite(echo!.deltaPct)).toBe(true);
      expect(Number.isFinite(echo!.governedPct)).toBe(true);
    }
  });
});
