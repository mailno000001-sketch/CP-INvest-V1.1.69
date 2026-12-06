import { describe, expect, test } from "bun:test";
import { predictForward, type ForwardPredictionInput } from "../../src/lib/engine/forward-prediction";
import { bare, fullStock } from "./forward-prediction.test";
import {
  BAND_COVERAGE_TARGET_PCT,
  EMPIRICAL_BAND_MIN_SAMPLES,
  computeEmpiricalBandMultipliers,
} from "../../src/lib/engine/band-calibration";

const INSIDER_ROW = "Insiders — promoter net buying";
const findRow = (p: ReturnType<typeof predictForward>, factor: string) =>
  p.factorContributions.find((r) => r.factor === factor)!;

describe("predictForward — v1.9.3 Phase 3: growth mean-reversion damping (item 19)", () => {
  test("byte-compat: no sectorMedianGrowthPct → the raw CAGRs, byte-identical", () => {
    const base = predictForward(fullStock);
    const withAbsent = predictForward({ ...fullStock, sectorMedianGrowthPct: null });
    expect(JSON.stringify(withAbsent)).toBe(JSON.stringify(base));
  });

  test("a +40% earnings CAGR vs a +10% sector median keeps 0.60 of the 30pp distance → 28%", () => {
    const out = predictForward({
      ...fullStock,
      earningsCagrPct: 40,
      revenueCagrPct: null,
      sectorMedianGrowthPct: 10,
    });

    expect(out.fundamentalsRatePct).toBeCloseTo(28, 6);
    expect(out.assumptions.some((a) => a.startsWith("GROWTH MEAN-REVERSION (Chan-Karceski-Lakonishok)"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("earnings +40% → +28%"))).toBe(true);
  });

  test("a CAGR AT the sector median is untouched (zero distance, no note)", () => {

    const out = predictForward(bare({ earningsCagrPct: 14, sectorMedianGrowthPct: 14 }));
    expect(out.fundamentalsRatePct).toBeCloseTo(14, 6);
    expect(out.assumptions.some((a) => a.startsWith("GROWTH MEAN-REVERSION"))).toBe(false);

    const mixed = predictForward({ ...fullStock, sectorMedianGrowthPct: 14 });
    expect(mixed.fundamentalsRatePct).toBeCloseTo(0.6 * 14 + 0.4 * 11.75, 6);
    expect(mixed.assumptions.some((a) => a.startsWith("GROWTH MEAN-REVERSION"))).toBe(true);
    expect(mixed.assumptions.some((a) => a.includes("revenue +11% → +11.8%"))).toBe(true);
  });
});

describe("predictForward — v1.9.3 Phase 3: the consensus blend stands undamped at 60/40 (item 20)", () => {
  const withConsensus: ForwardPredictionInput = {
    ...fullStock,
    consensusForwardGrowthPct: 20,
  };

  test("the realized-history / consensus blend is the FIXED undamped 60/40 → 15.68", () => {
    const base = predictForward(withConsensus);

    expect(base.fundamentalsRatePct).toBeCloseTo(15.68, 6);
    expect(base.assumptions.some((a) => a.startsWith("EARNINGS-QUALITY DAMPENER"))).toBe(false);

    const hist = findRow(base, "Growth base — earnings + revenue CAGR (realized history)");
    expect(hist.note).toContain("history keeps 60% of the growth base (the consensus takes 40%)");
  });
});

describe("predictForward — v1.9.3 Phase 3: the risk-free-rate bond lens (item 21)", () => {
  test("byte-compat: no G-sec input → the exact legacy valuation term", () => {
    const base = predictForward(fullStock);
    const withAbsent = predictForward({ ...fullStock, gsecYieldPct: null });
    expect(JSON.stringify(withAbsent)).toBe(JSON.stringify(base));

    expect(findRow(base, "Valuation — P/E vs sector median").contributionPct).toBeCloseTo(5.5555555, 6);
  });

  test("earnings yield BELOW the 10Y G-sec → the reversion pull STRENGTHENS ×1.25 (competing-and-losing)", () => {

    const out = predictForward({ ...fullStock, gsecYieldPct: 7 });
    expect(findRow(out, "Valuation — P/E vs sector median").contributionPct).toBeCloseTo(5.5555555 * 1.25, 6);
    expect(out.assumptions.some((a) => a.startsWith("RISK-FREE LENS (cross-asset sanity)"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("competing-and-losing"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("STRENGTHENED ×1.25"))).toBe(true);
  });

  test("a WINNING-but-comfortable yield (0 ≤ spread < +5pp) → ×1.0 exactly, no lens note", () => {

    const out = predictForward({ ...fullStock, gsecYieldPct: 3 });
    expect(findRow(out, "Valuation — P/E vs sector median").contributionPct).toBeCloseTo(5.5555555, 6);
    expect(out.assumptions.some((a) => a.startsWith("RISK-FREE LENS"))).toBe(false);
  });
});

describe("predictForward — v1.9.3 Phase 3: the fast-signal group cap + half-life fade (items 17+18)", () => {
  test("byte-compat: every fast input absent → no cap row, no group note, no decay note", () => {
    const base = predictForward(bare({ earningsCagrPct: 10 }));
    expect(base.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(false);
    expect(base.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP"))).toBe(false);
    expect(base.assumptions.some((a) => a.startsWith("FAST-SIGNAL DECAY"))).toBe(false);
  });

  test("one fast signal (score trend 0.8 raw) rides the 6-month half-life — the decay note fires", () => {
    const out = predictForward(fullStock);

    expect(out.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(false);
    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP"))).toBe(false);

    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL DECAY: +0.8%/yr of the drift is fast signals"))).toBe(true);
    const tableSum = out.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(out.months[11].basePct).toBeLessThan(tableSum);
  });

  test("the ±8%/yr GROUP CAP: five same-direction fast signals summing +20 are scaled to exactly +8", () => {

    const out = predictForward({
      ...fullStock,
      momentumScore: 100,
      technicalMomentumPct: 5,
      scoreTrendPct: 50,
      insiderNetPct: 10,
      revisionTiltPct: 2,
      sentimentScorePct: 100,
    });
    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP: the fast signals summed +20%/yr"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("rescaled ×0.4 to exactly +8%/yr"))).toBe(true);
    const scale = 8 / 20;

    expect(findRow(out, INSIDER_ROW).contributionPct).toBeCloseTo(4 * scale, 6);
    expect(findRow(out, "Momentum — 12-1 + relative strength + 52w-high + volume").contributionPct).toBeCloseTo(4 * scale, 6);
    expect(findRow(out, "Score trend — improving vs deteriorating").contributionPct).toBeCloseTo(5 * scale, 6);

    const capRow = out.factorContributions.find((r) => r.factor === "Fast-signal group cap")!;
    expect(capRow.contributionPct).toBeNull();
    expect(capRow.note).toContain("group +20%/yr → ×0.4 → exactly +8%/yr");

    expect(findRow(out, "Orders — tracked order wins").contributionPct).toBeCloseTo(4.5, 6);
    expect(findRow(out, "News — announcements & intelligence").contributionPct).toBeCloseTo(3, 6);
  });

  test("a NEGATIVE tide caps at −8 (the cap is symmetric)", () => {
    const out = predictForward({
      ...fullStock,
      momentumScore: 0,
      technicalMomentumPct: -5,
      scoreTrendPct: -50,
      insiderNetPct: -10,
      revisionTiltPct: -2,
    });
    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL GROUP CAP: the fast signals summed -20%/yr"))).toBe(true);
    const capRow = out.factorContributions.find((r) => r.factor === "Fast-signal group cap")!;
    expect(capRow.note).toContain("exactly -8%/yr");
    expect(findRow(out, INSIDER_ROW).contributionPct).toBeCloseTo(-4 * 0.4, 6);
  });

  test("the learned-weights path applies the group treatment to the WEIGHTED tide (1.5 under the cap stands unscaled)", () => {

    const out = predictForward({
      ...fullStock,
      insiderSignalQuality: 0.8,
      learnedWeights: { [INSIDER_ROW]: 1.25 },
    });
    expect(findRow(out, INSIDER_ROW).contributionPct).toBeCloseTo(1.5, 9);
    expect(findRow(out, INSIDER_ROW).note).toContain("· learned ×1.25");
    expect(out.factorContributions.some((r) => r.factor === "Fast-signal group cap")).toBe(false);

    const tableSum = out.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    expect(out.assumptions.some((a) => a.startsWith("FAST-SIGNAL DECAY: +2.3%/yr of the drift is fast signals"))).toBe(true);
    expect(out.months[11].basePct).toBeLessThan((Math.pow(1 + tableSum / 100, 1) - 1) * 100);
  });
});

describe("predictForward — v1.9.3 Phase 3: confidence from the ledger bucket (item 15, the FIX-J spec)", () => {
  test("byte-compat: no confidenceBlend input → the tier is untouched, no echo, no note", () => {
    const base = predictForward(fullStock);
    const withAbsent = predictForward({ ...fullStock, confidenceBlend: null });
    expect(JSON.stringify(withAbsent)).toBe(JSON.stringify(base));
    expect(base.confidence).toBe("HIGH");
    expect(base.confidenceBlend).toBeUndefined();
    expect(base.assumptions.some((a) => a.startsWith("Ledger confidence:"))).toBe(false);
  });

  test("a bucket hit rate ≤ 35% over n ≥ 10 downgrades the tier ONE notch, with the honest note + echo", () => {
    const out = predictForward({
      ...fullStock,
      confidenceBlend: { bucket: "Consumer × large", hitRatePct: 30, n: 25 },
    });
    expect(out.confidence).toBe("MEDIUM");
    expect(out.confidenceBlend).toBeDefined();
    expect(out.confidenceBlend!.applied).toBe(true);
    expect(out.confidenceBlend!.from).toBe("HIGH");
    expect(out.confidenceBlend!.to).toBe("MEDIUM");
    expect(out.confidenceBlend!.bucket).toBe("Consumer × large");
    expect(out.confidenceBlend!.hitRatePct).toBe(30);
    expect(out.confidenceBlend!.n).toBe(25);
    expect(out.assumptions.some((a) => a.startsWith("Confidence downgraded by the ledger:"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("only 30% over 25 matured calls"))).toBe(true);
    const mid = predictForward({
      ...bare({ earningsCagrPct: 10, revenueCagrPct: 10, iiScore: 60, qualityScore: 60 }),
      confidenceBlend: { bucket: "IT × mid", hitRatePct: 30, n: 40 },
    });
    expect(mid.confidence).toBe("LOW");
  });

  test("a STRONG bucket (≥ 65%, n ≥ 10) upgrades ONE notch — LOW→MEDIUM and MEDIUM→HIGH", () => {
    const low = predictForward({
      ...bare({ earningsCagrPct: 10, revenueCagrPct: 10 }),
      confidenceBlend: { bucket: "IT × mid", hitRatePct: 70, n: 20 },
    });
    expect(low.confidence).toBe("MEDIUM");
    expect(low.confidenceBlend!.applied).toBe(true);
    expect(low.confidenceBlend!.from).toBe("LOW");
    expect(low.assumptions.some((a) => a.startsWith("Confidence upgraded by the ledger:"))).toBe(true);
    expect(low.assumptions.some((a) => a.includes("70% over 20 matured calls"))).toBe(true);
    const midToHigh = predictForward({
      ...bare({ earningsCagrPct: 10, revenueCagrPct: 10, iiScore: 60, qualityScore: 60 }),
      confidenceBlend: { bucket: "IT × mid", hitRatePct: 70, n: 20 },
    });
    expect(midToHigh.confidence).toBe("HIGH");
  });

  test("HIGH never upgrades further (one notch is all the ledger ever moves) — the note says so", () => {
    const out = predictForward({
      ...fullStock,
      confidenceBlend: { bucket: "Consumer × large", hitRatePct: 80, n: 100 },
    });
    expect(out.confidence).toBe("HIGH");
    expect(out.confidenceBlend!.applied).toBe(false);
    expect(out.confidenceBlend!.to).toBe("HIGH");
    expect(out.assumptions.some((a) => a.includes("the tier is already HIGH — one notch is all the ledger ever moves"))).toBe(true);
  });

  test("below the n=10 floor the bucket is too thin to bite (the honest floor note)", () => {
    const out = predictForward({
      ...fullStock,
      confidenceBlend: { bucket: "Consumer × large", hitRatePct: 20, n: 9 },
    });
    expect(out.confidence).toBe("HIGH");
    expect(out.confidenceBlend!.applied).toBe(false);
    expect(out.assumptions.some((a) => a.startsWith("Ledger confidence:"))).toBe(true);
    expect(out.assumptions.some((a) => a.includes("below the 10-call honesty floor"))).toBe(true);
  });

  test("a neutral bucket (35–65%) leaves the tier alone, named honestly", () => {
    const out = predictForward({
      ...fullStock,
      confidenceBlend: { bucket: "Consumer × large", hitRatePct: 50, n: 30 },
    });
    expect(out.confidence).toBe("HIGH");
    expect(out.assumptions.some((a) => a.includes("inside the neutral 35–65% band"))).toBe(true);
  });

  test("the TRIPWIRE LOCK is never unlocked by the ledger (capital protection keeps its teeth)", () => {
    const out = predictForward({
      ...bare({
        earningsCagrPct: 10,
        revenueCagrPct: 10,
        iiScore: 60,
        qualityScore: 60,
        pe: 18,
        sectorMedianPe: 20,
        tripwireTriggeredCount: 2,
      }),
      confidenceBlend: { bucket: "Consumer × large", hitRatePct: 70, n: 20 },
    });
    expect(out.confidence).toBe("LOW");
    expect(out.confidenceBlend!.applied).toBe(false);
    expect(out.confidenceBlend!.to).toBe("LOW");
    expect(out.assumptions.some((a) => a.includes("the TRIPWIRE LOCK keeps the tier LOW; the ledger never unlocks capital-protection mode"))).toBe(true);
  });
});

describe("predictForward — v1.9.3 REV-I-2: nn() is finite-strict", () => {
  test("±Infinity drivers normalise to null (never ₹Infinity price levels)", () => {
    const out = predictForward({
      ...fullStock,
      price: Infinity,
      technicalMomentumPct: Infinity,
      momentumScore: -Infinity,
    });
    expect(out.usable).toBe(true);

    expect(out.months[11].priceBase).toBeNull();
    expect(findRow(out, "Technicals — price vs 50-day SMA").contributionPct).toBeNull();
    expect(findRow(out, "Momentum — 12-1 + relative strength + 52w-high + volume").contributionPct).toBeNull();
  });
});

describe("computeEmpiricalBandMultipliers — the pure scale (item 16)", () => {
  test("coverage 88% over n=30 → √(66.7/88) = 0.8706 → ×0.87 (was too wide — narrows)", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 88, n: 30 }]);
    const high = cal.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBeCloseTo(0.87, 6);
    expect(high.learned).toBe(true);
    expect(high.note).toContain("covered 88% of 30 matured bands vs the 66.7% (2/3) target");
    expect(high.note).toContain("×0.87");
    expect(high.note).toContain("narrows");

    expect(cal.tiers).toHaveLength(3);
    for (const other of cal.tiers.filter((t) => t.tier !== "HIGH")) {
      expect(other.multiplier).toBe(1);
      expect(other.learned).toBe(false);
    }
  });

  test("coverage 40% over n=30 → √(66.7/40) = 1.2913 → ×1.29 (was too narrow — widens)", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "LOW", coveragePct: 40, n: 30 }]);
    const low = cal.tiers.find((t) => t.tier === "LOW")!;
    expect(low.multiplier).toBeCloseTo(1.29, 6);
    expect(low.note).toContain("widens");
  });

  test("the clamp edges: coverage 25% → raw 1.633 → clamped ×1.35; coverage 0 guarded to ×1.35", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "MEDIUM", coveragePct: 25, n: 30 }]);
    const med = cal.tiers.find((t) => t.tier === "MEDIUM")!;
    expect(med.multiplier).toBeCloseTo(1.35, 6);
    expect(med.note).toContain("clamped to [0.75, 1.35]");
    const zero = computeEmpiricalBandMultipliers([{ tier: "MEDIUM", coveragePct: 0, n: 30 }]);
    expect(zero.tiers.find((t) => t.tier === "MEDIUM")!.multiplier).toBeCloseTo(1.35, 6);
  });

  test("below the 10-band floor a tier is unlearned at ×1.00, NAMED; zero rows → the same honest default", () => {
    const thin = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 10, n: 9 }]);
    const high = thin.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBe(1);
    expect(high.learned).toBe(false);
    expect(high.note).toContain("below the 10-band floor");
    const empty = computeEmpiricalBandMultipliers([]);
    for (const t of empty.tiers) {
      expect(t.multiplier).toBe(1);
      expect(t.learned).toBe(false);
      expect(t.note).toContain("no matured bands of this tier");
    }
    expect(EMPIRICAL_BAND_MIN_SAMPLES).toBe(10);
    expect(BAND_COVERAGE_TARGET_PCT).toBeCloseTo(66.7, 6);
  });

  test("coverage exactly at the 66.7% target → ×1.00 learned, the right-at-target note", () => {
    const cal = computeEmpiricalBandMultipliers([{ tier: "HIGH", coveragePct: 66.7, n: 40 }]);
    const high = cal.tiers.find((t) => t.tier === "HIGH")!;
    expect(high.multiplier).toBeCloseTo(1, 9);
    expect(high.learned).toBe(true);
    expect(high.note).toContain("right at the 66.7% target");
  });
});

describe("predictForward — item 16 applied inside the ONE band system", () => {
  const bandInput = { ...fullStock, honestyGrade: "B" as const };

  test("byte-compat: no calibration input (null OR exactly ×1.00) → the exact calibrated width", () => {
    const base = predictForward(bandInput);
    const absent = predictForward({ ...bandInput, bandEmpiricalMultiplier: null });
    const noop = predictForward({ ...bandInput, bandEmpiricalMultiplier: 1 });
    expect(JSON.stringify(absent)).toBe(JSON.stringify(base));
    expect(JSON.stringify(noop)).toBe(JSON.stringify(base));
    expect(base.bandComposition).toBeDefined();

    expect(base.bandComposition!.baseHalfWidthPct).toBe(15);
    expect(base.bandComposition!.finalHalfWidthPct).toBeCloseTo(15, 6);
    expect(base.bandComposition!.multipliers).toHaveLength(0);
  });

  test("a ×1.29 multiplier widens the final half-width and rides the multiplier list + notes", () => {
    const base = predictForward(bandInput);
    const widened = predictForward({ ...bandInput, bandEmpiricalMultiplier: 1.29 });

    expect(widened.bandComposition!.finalHalfWidthPct).toBeCloseTo(19.4, 6);
    const mult = widened.bandComposition!.multipliers.find((m) => m.reason === "Empirical band calibration");
    expect(mult).toBeDefined();
    expect(mult!.factor).toBeCloseTo(1.29, 6);
    expect(widened.assumptions.some((a) => a.startsWith("Empirical band calibration ×1.29"))).toBe(true);

    const spread = (p: ReturnType<typeof predictForward>) => p.months[11].bullPct - p.months[11].bearPct;
    expect(spread(widened)).toBeGreaterThan(spread(base));
  });

  test("a real multiplier ALONE engages the band system (no other band input needed)", () => {

    const out = predictForward({
      ...bare({ earningsCagrPct: 10, revenueCagrPct: 10 }),
      bandEmpiricalMultiplier: 1.35,
    });
    expect(out.bandComposition).toBeDefined();
    expect(out.bandComposition!.baseHalfWidthPct).toBe(24);
    expect(out.bandComposition!.finalHalfWidthPct).toBeCloseTo(24 * 1.35, 6);
    expect(out.bandComposition!.multipliers.map((m) => m.reason)).toEqual(["Empirical band calibration"]);

    const legacy = predictForward(bare({ earningsCagrPct: 10, revenueCagrPct: 10 }));
    expect(legacy.bandComposition).toBeUndefined();
    expect(legacy.months[11].bullPct - legacy.months[11].bearPct).toBeCloseTo(2 * 24, 6);
    expect(out.months[11].bullPct - out.months[11].bearPct).toBeCloseTo(2 * 24 * 1.35, 6);
  });

  test("the learned multiplier still serves UNDER the 60%/yr hard cap", () => {

    const out = predictForward({
      ...bare({ earningsCagrPct: 10, revenueCagrPct: 10 }),
      honestyGrade: "C",
      liquidityTier: "illiquid",
      daysToNextResults: 10,
      bandEmpiricalMultiplier: 1.35,
    });
    expect(out.bandComposition!.finalHalfWidthPct).toBe(60);
    expect(out.assumptions.some((a) => a.includes("hard-capped at 60%/yr"))).toBe(true);
    expect(out.bandComposition!.multipliers.some((m) => m.reason === "Empirical band calibration")).toBe(true);
  });
});
