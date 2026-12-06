import { describe, expect, test } from "bun:test";
import {
  predictForward,
  FAST_SIGNAL_GROUP_FACTORS,
  TILT_CATEGORY,
  TILT_VIX_COOLING_ELEVATED,
  TILT_VIX_COOLING_PANIC,
  VIX_BAND_MULT_ELEVATED,
  VIX_BAND_MULT_PANIC,
  TILT_DELIVERY_ACCUMULATION,
  TILT_DELIVERY_DISTRIBUTION,
  TILT_DELIVERY_FROTH,
  SEASONALITY_TILT_MAX,
  CURVE_SECTOR_TILT_MAX,
  type ForwardPrediction,
} from "../../src/lib/engine/forward-prediction";
import { fullStock } from "./forward-prediction.test";
import { decayMonth12 } from "./fixtures";

const baseOf = (over: Partial<Parameters<typeof predictForward>[0]>): ForwardPrediction =>
  predictForward({ ...fullStock, ...over });

const VIX_ROW = "India VIX regime — variance drain";
const CURVE_ROW = "2s10s G-sec curve — sector NIM cycle";
const DELIVERY_ROW = "Delivery % — took-delivery reading (NSE)";
const SEASONALITY_ROW = "Seasonality — calendar month pattern (FDR-gated)";

const FULL_ANNUAL =
  0.6 * 14 +
  0.4 * 11 +
  ((72 - 50) / 50) * 6 +
  ((68 - 50) / 50) * 4 +
  9 * 0.5 +
  8 * 0.1 +
  ((20 - 18) / 18) * 100 * 0.5;
const FULL_FAST = 8 * 0.1;
const FULL_SLOW = FULL_ANNUAL - FULL_FAST;
describe("W2 (plan 1.7): vixRegime — the variance-drain cooling + the band widening", () => {
  test("PANIC cools the drift exactly TILT_VIX_COOLING_PANIC with its own visible factor row", () => {
    const out = baseOf({ vixRegime: { zone: "PANIC", percentilePct: 95.2 } });
    const row = out.factorContributions.find((r) => r.factor === VIX_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBe(-TILT_VIX_COOLING_PANIC);
    expect(row!.note).toContain("PANIC");
    expect(row!.note).toContain("95.2");

    expect(out.months[11].basePct).toBeCloseTo(
      decayMonth12(FULL_SLOW - TILT_VIX_COOLING_PANIC, FULL_FAST),
      9,
    );
    expect(out.assumptions.some((a) => a.startsWith("INDIA VIX PANIC (95.2th percentile"))).toBe(true);
  });

  test("ELEVATED cools exactly TILT_VIX_COOLING_ELEVATED — half the PANIC weight", () => {
    const out = baseOf({ vixRegime: { zone: "ELEVATED", percentilePct: 82 } });
    const row = out.factorContributions.find((r) => r.factor === VIX_ROW);
    expect(row!.contributionPct).toBe(-TILT_VIX_COOLING_ELEVATED);
  });

  test("one-sided: CALM and NORMAL show the honest 0-row (the tape was read, found mid-range) — never a boost", () => {
    for (const zone of ["CALM", "NORMAL"] as const) {
      const out = baseOf({ vixRegime: { zone, percentilePct: 40 } });
      const row = out.factorContributions.find((r) => r.factor === VIX_ROW);
      expect(row).toBeDefined();
      expect(row!.contributionPct).toBe(0);
    }
  });

  test("the band-system widening: PANIC ×VIX_BAND_MULT_PANIC and ELEVATED ×VIX_BAND_MULT_ELEVATED (own multiplier row, only a widening)", () => {

    const banded = { ...fullStock, niftyRealizedVolPct: 22 };
    const calmOut = predictForward({ ...banded, vixRegime: { zone: "CALM", percentilePct: 20 } });
    const panicOut = predictForward({ ...banded, vixRegime: { zone: "PANIC", percentilePct: 95 } });
    const elevOut = predictForward({ ...banded, vixRegime: { zone: "ELEVATED", percentilePct: 80 } });
    const calmRow = calmOut.bandComposition!.multipliers.find((m) => m.reason.startsWith("India VIX"));
    expect(calmRow).toBeUndefined();
    const panicRow = panicOut.bandComposition!.multipliers.find((m) => m.reason.startsWith("India VIX PANIC"));
    expect(panicRow!.factor).toBe(VIX_BAND_MULT_PANIC);
    const elevRow = elevOut.bandComposition!.multipliers.find((m) => m.reason.startsWith("India VIX ELEVATED"));
    expect(elevRow!.factor).toBe(VIX_BAND_MULT_ELEVATED);

    expect(panicOut.bandComposition!.finalHalfWidthPct).toBeGreaterThan(elevOut.bandComposition!.finalHalfWidthPct);
    expect(elevOut.bandComposition!.finalHalfWidthPct).toBeGreaterThan(calmOut.bandComposition!.finalHalfWidthPct);

    expect(panicOut.bandComposition!.finalHalfWidthPct).toBeLessThanOrEqual(60);

    expect(panicOut.months[11].basePct).toBeCloseTo(
      predictForward({ ...fullStock, vixRegime: { zone: "PANIC", percentilePct: 95 } }).months[11].basePct,
      9,
    );
  });

  test("byte-compat: absent input / null zone / unknown zone string → no row, no multiplier, byte-identical", () => {
    const base = predictForward(fullStock);
    const absent = baseOf({ vixRegime: null });
    expect(absent.factorContributions).toEqual(base.factorContributions);
    expect(absent.assumptions).toEqual(base.assumptions);
    const nullZone = baseOf({ vixRegime: { zone: null, percentilePct: 90 } });
    expect(nullZone.factorContributions).toEqual(base.factorContributions);
    const junkZone = baseOf({ vixRegime: { zone: "WILD-GUESS", percentilePct: 90 } });
    expect(junkZone.factorContributions).toEqual(base.factorContributions);

    const pctOnly = baseOf({ vixRegime: { zone: "PANIC", percentilePct: Number.NaN } });
    const pctRow = pctOnly.factorContributions.find((r) => r.factor === VIX_ROW);
    expect(pctRow).toBeDefined();
    expect(pctRow!.note).not.toContain("NaN");
  });
});

describe("W2 (plan 1.8): deliveryRegime — the took-delivery verdict", () => {
  test("ACCUMULATION-LEANING adds exactly +1.0 to the FAST share of the path (decaying like every fast signal)", () => {
    const out = baseOf({ deliveryRegime: { verdict: "ACCUMULATION-LEANING", percentilePct: 88 } });
    const row = out.factorContributions.find((r) => r.factor === DELIVERY_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBe(TILT_DELIVERY_ACCUMULATION);
    expect(row!.note).toContain("ACCUMULATION-LEANING");

    expect(out.months[11].basePct).toBeCloseTo(
      decayMonth12(FULL_SLOW, FULL_FAST + TILT_DELIVERY_ACCUMULATION),
      9,
    );
  });

  test("DISTRIBUTION −1.0 and FROTH −1.5 (the penalty side weighs heavier — churn is not conviction)", () => {
    const dist = baseOf({ deliveryRegime: { verdict: "DISTRIBUTION-LEANING", percentilePct: 80 } });
    expect(dist.factorContributions.find((r) => r.factor === DELIVERY_ROW)!.contributionPct).toBe(TILT_DELIVERY_DISTRIBUTION);
    const froth = baseOf({ deliveryRegime: { verdict: "FROTH", percentilePct: 3 } });
    expect(froth.factorContributions.find((r) => r.factor === DELIVERY_ROW)!.contributionPct).toBe(TILT_DELIVERY_FROTH);
    expect(Math.abs(TILT_DELIVERY_FROTH)).toBeGreaterThan(Math.abs(TILT_DELIVERY_ACCUMULATION));
  });

  test("NEUTRAL and absent → no row (no extreme is honestly no term, never a fake neutral row)", () => {
    const base = predictForward(fullStock);
    const neutral = baseOf({ deliveryRegime: { verdict: "NEUTRAL", percentilePct: 48 } });
    expect(neutral.factorContributions.find((r) => r.factor === DELIVERY_ROW)).toBeUndefined();
    const absent = baseOf({ deliveryRegime: null });
    expect(absent.factorContributions).toEqual(base.factorContributions);
    const junk = baseOf({ deliveryRegime: { verdict: "SOMETHING-ELSE", percentilePct: 50 } });
    expect(junk.factorContributions).toEqual(base.factorContributions);
  });

  test("a fast-flow member of the ±8%/yr group cap (correlation must not stack)", () => {
    expect(FAST_SIGNAL_GROUP_FACTORS).toContain(DELIVERY_ROW);
    expect(TILT_CATEGORY[DELIVERY_ROW]).toBe("flow");

    const stacked = baseOf({
      momentumScore: 100,
      technicalMomentumPct: 10,
      deliveryRegime: { verdict: "ACCUMULATION-LEANING", percentilePct: 90 },
      seasonalityTiltPct: 1,
    });
    const groupRows = stacked.factorContributions.filter(
      (r) => FAST_SIGNAL_GROUP_FACTORS.includes(r.factor) && r.contributionPct != null,
    );
    const groupSum = groupRows.reduce((s, r) => s + (r.contributionPct as number), 0);
    expect(groupRows.length).toBe(5);
    expect(groupSum).toBeCloseTo(8, 9);
    expect(stacked.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(true);

    expect(groupRows.every((r) => r.note.includes("group-capped"))).toBe(true);

    const uncapped = baseOf({
      momentumScore: 100,
      deliveryRegime: { verdict: "ACCUMULATION-LEANING", percentilePct: 90 },
      seasonalityTiltPct: 1,
    });
    const uncappedRows = uncapped.factorContributions.filter(
      (r) => FAST_SIGNAL_GROUP_FACTORS.includes(r.factor) && r.contributionPct != null,
    );
    expect(uncappedRows.reduce((s, r) => s + (r.contributionPct as number), 0)).toBeCloseTo(0.8 + 4 + 1 + 1, 9);
    expect(uncapped.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(false);
  });
});

describe("W2 (plan 1.9): seasonalityTiltPct — the FDR-gated calendar tilt", () => {
  test("rides at its passed value on the FAST share of the path; visible row + assumption", () => {
    const out = baseOf({ seasonalityTiltPct: 0.6 });
    const row = out.factorContributions.find((r) => r.factor === SEASONALITY_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBe(0.6);
    expect(out.months[11].basePct).toBeCloseTo(decayMonth12(FULL_SLOW, FULL_FAST + 0.6), 9);
    expect(out.assumptions.some((a) => a.startsWith("Seasonality → +0.6%/yr tilt"))).toBe(true);
  });

  test("the ±SEASONALITY_TILT_MAX defensive clamp bites both sides", () => {
    const high = baseOf({ seasonalityTiltPct: 5 });
    expect(high.factorContributions.find((r) => r.factor === SEASONALITY_ROW)!.contributionPct).toBe(SEASONALITY_TILT_MAX);
    const low = baseOf({ seasonalityTiltPct: -5 });
    expect(low.factorContributions.find((r) => r.factor === SEASONALITY_ROW)!.contributionPct).toBe(-SEASONALITY_TILT_MAX);
  });

  test("a fast-signal group member (it decays with the calendar); price-family for the covariance cap", () => {
    expect(FAST_SIGNAL_GROUP_FACTORS).toContain(SEASONALITY_ROW);
    expect(TILT_CATEGORY[SEASONALITY_ROW]).toBe("price");
  });

  test("byte-compat: absent/NaN → no row, identical output", () => {
    const base = predictForward(fullStock);
    const absent = baseOf({ seasonalityTiltPct: null });
    expect(absent.factorContributions).toEqual(base.factorContributions);
    const junk = baseOf({ seasonalityTiltPct: Number.NaN });
    expect(junk.factorContributions).toEqual(base.factorContributions);
  });
});

describe("W2 (plan 4.6): curveSectorTiltPct — the 2s10s NIM-cycle row", () => {
  test("a steep-curve tailwind rides as its own slow cycle row", () => {
    const out = baseOf({ curveSectorTiltPct: 0.5 });
    const row = out.factorContributions.find((r) => r.factor === CURVE_ROW);
    expect(row).toBeDefined();
    expect(row!.contributionPct).toBe(0.5);
    expect(out.assumptions.some((a) => a.startsWith("2s10s G-sec curve → +0.5%/yr NIM-cycle tilt"))).toBe(true);
  });

  test("the ±CURVE_SECTOR_TILT_MAX defensive clamp bites both sides", () => {
    const high = baseOf({ curveSectorTiltPct: 9 });
    expect(high.factorContributions.find((r) => r.factor === CURVE_ROW)!.contributionPct).toBe(CURVE_SECTOR_TILT_MAX);
    const low = baseOf({ curveSectorTiltPct: -9 });
    expect(low.factorContributions.find((r) => r.factor === CURVE_ROW)!.contributionPct).toBe(-CURVE_SECTOR_TILT_MAX);
  });

  test("a SLOW cycle term — NOT a member of the fast-signal group; macro-family for the covariance cap", () => {
    expect(FAST_SIGNAL_GROUP_FACTORS).not.toContain(CURVE_ROW);
    expect(FAST_SIGNAL_GROUP_FACTORS).not.toContain(VIX_ROW);
    expect(TILT_CATEGORY[CURVE_ROW]).toBe("macro");
    expect(TILT_CATEGORY[VIX_ROW]).toBe("macro");
  });

  test("byte-compat: absent → no row, identical output", () => {
    const base = predictForward(fullStock);
    const absent = baseOf({ curveSectorTiltPct: null });
    expect(absent.factorContributions).toEqual(base.factorContributions);
  });
});

describe("W2 composition: the four terms compose on the drift's slow/fast split (order pinned)", () => {
  test("VIX + curve ride the SLOW share; delivery + seasonality ride the decaying FAST share", () => {
    const all = baseOf({
      vixRegime: { zone: "PANIC", percentilePct: 95 },
      deliveryRegime: { verdict: "FROTH", percentilePct: 4 },
      seasonalityTiltPct: -0.8,
      curveSectorTiltPct: -0.5,
    });

    expect(all.months[11].basePct).toBeCloseTo(
      decayMonth12(FULL_SLOW - TILT_VIX_COOLING_PANIC - 0.5, FULL_FAST + TILT_DELIVERY_FROTH - 0.8),
      9,
    );
    expect(
      all.factorContributions.filter(
        (r) => r.factor === VIX_ROW || r.factor === DELIVERY_ROW || r.factor === SEASONALITY_ROW || r.factor === CURVE_ROW,
      ).length,
    ).toBe(4);

    const tableSum = all.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(tableSum).toBeCloseTo(FULL_ANNUAL - TILT_VIX_COOLING_PANIC + TILT_DELIVERY_FROTH - 0.8 - 0.5, 9);
  });

  test("the same channel swaps are byte-identical: delivery +1 ≡ seasonality +1 (fast), VIX ELEVATED ≡ curve −0.75 (slow)", () => {
    const viaDelivery = baseOf({ deliveryRegime: { verdict: "ACCUMULATION-LEANING", percentilePct: 90 } });
    const viaSeasonality = baseOf({ seasonalityTiltPct: TILT_DELIVERY_ACCUMULATION });
    expect(viaDelivery.months).toEqual(viaSeasonality.months);
    const viaVix = baseOf({ vixRegime: { zone: "ELEVATED", percentilePct: 80 } });
    const viaCurve = baseOf({ curveSectorTiltPct: -TILT_VIX_COOLING_ELEVATED });
    expect(viaVix.months).toEqual(viaCurve.months);
  });

  test("the junk-input convention end to end: ALL four absent → byte-identical with the pre-W2 engine", () => {
    const base = predictForward(fullStock);
    const allAbsent = baseOf({
      vixRegime: null,
      deliveryRegime: null,
      seasonalityTiltPct: null,
      curveSectorTiltPct: null,
    });
    expect(allAbsent).toEqual(base);
  });
});
