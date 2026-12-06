import { describe, expect, test } from "bun:test";
import {
  CONFIDENCE_BLEND_MIN_SAMPLES,
  CONFIDENCE_BLEND_SHRINKAGE_N,
  FDR_GATE_MIN_SAMPLES,
  LEARNED_WEIGHT_MAX,
  LEARNED_WEIGHT_MIN,
  LEARN_MIN_SAMPLES,
  PREDICTION_CONFIDENCE_BLEND_SETTING_KEY,
  PREDICTION_WEIGHTS_SETTING_KEY,
  RIDGE_LAMBDA_GRID,
  RIDGE_SLOPE_TO_WEIGHT,
  applyLearnedWeights,
  computeConfidenceBlend,
  computeLearnedWeights,
  confidenceBucketLabel,
  countAdjustedFactors,
  emptyWeightSet,
  learnWeightsRidge,
  parseConfidenceBlendStore,
  parseWeightSet,
  rebuildPredictionInputFromEcho,
  ridgeBeta,
  shortFactorLabel,
  weightForFactor,
  type ConfidenceBlendRow,
  type ConfidenceBlendStore,
  type LearningFactorRow,
  type RidgeLearnRow,
} from "../../src/lib/engine/self-learning-weights";
import { predictForward, FAST_SIGNAL_GROUP_FACTORS, FAST_SIGNAL_HALF_LIFE_MONTHS, type FactorContribution } from "../../src/lib/engine/forward-prediction";

const NOW = Date.parse("2026-10-11T00:00:00.000Z");

const MOMENTUM = "Momentum — 12-1 + relative strength + 52w-high + volume";
const INSIDERS = "Insiders — promoter net buying";
const VALUATION = "Valuation — P/E vs sector median";

function rows(factor: string, n: number, agree: number, realizedPct = 6): LearningFactorRow[] {
  return Array.from({ length: n }, (_, i) => ({
    factor,
    contributionPct: i < agree ? 4 : -4,
    realizedPct,
    snapshotKey: `S${i}`,
  }));
}

describe("self-learning-weights — constants + the unlearned set", () => {
  test("the band constants: [0.50, 1.50] (the OD4 ±50% rails) and the 10-sample floor", () => {
    expect(LEARNED_WEIGHT_MIN).toBe(0.5);
    expect(LEARNED_WEIGHT_MAX).toBe(1.5);
    expect(LEARN_MIN_SAMPLES).toBe(10);
    expect(PREDICTION_WEIGHTS_SETTING_KEY).toBe("prediction-weights");
  });

  test("emptyWeightSet is version 0 with no weights (v0 = unlearned; the first learn produces v1)", () => {
    const e = emptyWeightSet(NOW);
    expect(e.version).toBe(0);
    expect(e.weights).toEqual({});
    expect(e.stats).toEqual({ evaluatedSnapshots: 0, factorsAdjusted: 0 });
    expect(e.updatedAt).toBe(new Date(NOW).toISOString());
  });

  test("weightForFactor: unknown/absent/non-finite keys default to 1.0 (never guessed)", () => {
    expect(weightForFactor({ [MOMENTUM]: 1.12 }, MOMENTUM)).toBe(1.12);
    expect(weightForFactor({}, MOMENTUM)).toBe(1);
    expect(weightForFactor(null, MOMENTUM)).toBe(1);
    expect(weightForFactor({ [MOMENTUM]: Number.NaN }, MOMENTUM)).toBe(1);
  });

  test("shortFactorLabel takes the part before ' — ' (compact display labels)", () => {
    expect(shortFactorLabel(MOMENTUM)).toBe("Momentum");
    expect(shortFactorLabel(INSIDERS)).toBe("Insiders");
    expect(shortFactorLabel("Investor-rules consensus")).toBe("Investor-rules consensus");
  });

  test("countAdjustedFactors counts only weights that differ from 1.0", () => {
    expect(countAdjustedFactors({ a: 1.12, b: 0.9, c: 1 })).toBe(2);
    expect(countAdjustedFactors({})).toBe(0);
  });
});

describe("self-learning-weights — computeLearnedWeights (the pure learning step)", () => {
  test("80% agreement over 10 samples → rawDelta (0.8−0.5)×1.0 = +0.30 → weight 1.30 (the OD4 ±50% rails)", () => {
    const { next, changes } = computeLearnedWeights(null, rows(MOMENTUM, 10, 8), NOW);
    expect(next.version).toBe(1);
    expect(next.weights[MOMENTUM]).toBeCloseTo(1.3, 12);
    const c = changes.find((x) => x.factor === MOMENTUM)!;
    expect(c.samples).toBe(10);
    expect(c.agreementRatePct).toBeCloseTo(80, 9);
    expect(c.oldWeight).toBe(1);
    expect(c.newWeight).toBeCloseTo(1.3, 12);
    expect(c.capped).toBe(false);
    expect(next.stats.factorsAdjusted).toBe(1);
  });

  test("30% agreement over 10 samples → rawDelta −0.20 → weight 0.80", () => {
    const { next } = computeLearnedWeights(null, rows(INSIDERS, 10, 3), NOW);
    expect(next.weights[INSIDERS]).toBeCloseTo(0.8, 12);
  });

  test("50% agreement is the coin-flip line → rawDelta 0 → weight unchanged at exactly 1.0 (not adjusted)", () => {
    const { next, changes } = computeLearnedWeights(null, rows(MOMENTUM, 10, 5), NOW);
    expect(next.weights[MOMENTUM]).toBe(1);
    expect(next.stats.factorsAdjusted).toBe(0);
    expect(changes.find((x) => x.factor === MOMENTUM)!.newWeight).toBe(1);
  });

  test("the clamps: 100% agreement from 1.30 → 1.80 clamps to 1.50 with capped=true (and 0% from 0.70 → 0.20 clamps to 0.50)", () => {
    const up = computeLearnedWeights(
      { version: 3, weights: { [MOMENTUM]: 1.3 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } },
      rows(MOMENTUM, 10, 10),
      NOW,
    );
    expect(up.next.version).toBe(4);
    expect(up.next.weights[MOMENTUM]).toBe(1.5);
    const upChange = up.changes.find((x) => x.factor === MOMENTUM)!;
    expect(upChange.capped).toBe(true);
    expect(upChange.oldWeight).toBe(1.3);
    const down = computeLearnedWeights(
      { version: 4, weights: { [INSIDERS]: 0.7 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } },
      rows(INSIDERS, 10, 0),
      NOW,
    );
    expect(down.next.weights[INSIDERS]).toBe(0.5);
    expect(down.changes.find((x) => x.factor === INSIDERS)!.capped).toBe(true);
  });

  test("landing EXACTLY on the band edge is not a clamp (1.0 + 0.50 = 1.50, capped=false)", () => {
    const { next, changes } = computeLearnedWeights(null, rows(MOMENTUM, 10, 10), NOW);
    expect(next.weights[MOMENTUM]).toBe(1.5);
    expect(changes.find((x) => x.factor === MOMENTUM)!.capped).toBe(false);
  });

  test("compounding across two learns: 80% then 60% agreement → 1.30 then 1.40", () => {
    const first = computeLearnedWeights(null, rows(MOMENTUM, 10, 8), NOW);
    const second = computeLearnedWeights(first.next, rows(MOMENTUM, 10, 6), NOW);
    expect(second.next.version).toBe(2);
    expect(second.next.weights[MOMENTUM]).toBeCloseTo(1.3 + 0.1, 12);

    expect(second.changes.find((x) => x.factor === MOMENTUM)!.oldWeight).toBeCloseTo(1.3, 12);
  });

  test("a factor with no rows this pass KEEPS its current weight (compounding, not reset)", () => {
    const first = computeLearnedWeights(null, [...rows(MOMENTUM, 10, 8), ...rows(INSIDERS, 10, 3)], NOW);

    const second = computeLearnedWeights(first.next, rows(MOMENTUM, 10, 8), NOW);
    expect(second.next.weights[INSIDERS]).toBeCloseTo(0.8, 12);
    expect(second.changes.some((x) => x.factor === INSIDERS)).toBe(false);
  });

  test("<10 samples honesty: 9 samples at 100% agreement → weight unchanged, listed with its sample count", () => {
    const { next, changes } = computeLearnedWeights(null, rows(INSIDERS, 9, 9), NOW);
    expect(next.weights[INSIDERS]).toBe(1);
    const c = changes.find((x) => x.factor === INSIDERS)!;
    expect(c.samples).toBe(9);
    expect(c.newWeight).toBe(1);
    expect(c.capped).toBe(false);
    expect(next.stats.factorsAdjusted).toBe(0);
  });

  test("null contributions are not samples (a factor absent that day is never learned from)", () => {
    const nulls: LearningFactorRow[] = Array.from({ length: 20 }, (_, i) => ({
      factor: VALUATION,
      contributionPct: null,
      realizedPct: 6,
      snapshotKey: `N${i}`,
    }));
    const { next, changes } = computeLearnedWeights(null, nulls, NOW);
    expect(next.weights[VALUATION]).toBeUndefined();
    expect(changes.some((x) => x.factor === VALUATION)).toBe(false);
  });

  test("evaluatedSnapshots: distinct snapshot keys when tagged; the best-covered factor's count when not", () => {
    const tagged = computeLearnedWeights(null, rows(MOMENTUM, 12, 10), NOW);
    expect(tagged.next.stats.evaluatedSnapshots).toBe(12);
    const untagged = computeLearnedWeights(
      null,
      rows(MOMENTUM, 12, 10).map(({ snapshotKey: _k, ...r }) => r),
      NOW,
    );
    expect(untagged.next.stats.evaluatedSnapshots).toBe(12);
  });

  test("the summary: version, adjusted count, biggest gain/loss, the cap band, the OD4 rail label — plain English", () => {
    const { summary } = computeLearnedWeights(null, [...rows(MOMENTUM, 10, 8), ...rows(INSIDERS, 10, 3)], NOW);
    expect(summary).toContain("weight set v1: 2 factor(s) adjusted from 10 evaluated snapshots");
    expect(summary).toContain("biggest gain Momentum 1.30");
    expect(summary).toContain("biggest loss Insiders 0.80");
    expect(summary).toContain("capped inside [0.5, 1.5]");
    expect(summary).toContain("OD4 rails: per-pass movement widened to ±50%");
  });

  test("the summary's below-floor honesty line + the nothing-earned wording", () => {
    const mixed = computeLearnedWeights(null, [...rows(MOMENTUM, 10, 8), ...rows(INSIDERS, 4, 4)], NOW);
    expect(mixed.summary).toContain("1 factor(s) below the 10-sample honesty floor stayed unchanged");
    const nothing = computeLearnedWeights(null, rows(MOMENTUM, 10, 5), NOW);
    expect(nothing.summary).toContain("0 factor(s) adjusted");
    expect(nothing.summary).toContain("the scored factors sit at the coin-flip line");
    const tooFew = computeLearnedWeights(null, rows(MOMENTUM, 3, 3), NOW);
    expect(tooFew.summary).toContain("no factor has 10+ scored samples yet");
  });

  test("zero learning rows → a safe honest pass (v1, nothing adjusted, no crash)", () => {
    const { next, changes, summary } = computeLearnedWeights(null, [], NOW);
    expect(next.version).toBe(1);
    expect(changes).toEqual([]);
    expect(next.stats).toEqual({ evaluatedSnapshots: 0, factorsAdjusted: 0 });
    expect(summary).toContain("0 factor(s) adjusted");
    expect(summary).toContain("signal: absolute");
  });
});

describe("self-learning-weights — the excess learn signal (v1.9.3 item 13)", () => {

  const exRows = (n: number, realizedExcessPct: number | null): LearningFactorRow[] =>
    Array.from({ length: n }, (_, i) => ({
      factor: MOMENTUM,
      contributionPct: 4,
      realizedPct: 12,
      realizedExcessPct,
      snapshotKey: `S${i}`,
    }));

  test("realizedExcessPct preferred: an up factor against a DOWN excess → 0% agreement → weight 0.50, signal 'excess'", () => {
    const { next, changes, signal, summary } = computeLearnedWeights(null, exRows(12, -8), NOW);
    const c = changes.find((x) => x.factor === MOMENTUM)!;
    expect(c.agreementRatePct).toBe(0);
    expect(c.newWeight).toBeCloseTo(0.5, 12);
    expect(c.signal).toBe("excess");
    expect(next.weights[MOMENTUM]).toBeCloseTo(0.5, 12);
    expect(signal).toBe("excess");
    expect(summary).toContain(
      "signal: excess — agreement measured against each stock's realized move RELATIVE to the market (the value-added test)",
    );
  });

  test("absolute fallback: the same rows WITHOUT an excess leg → 100% agreement → weight 1.50, signal 'absolute'", () => {
    const { next, changes, signal, summary } = computeLearnedWeights(null, exRows(12, null), NOW);
    const c = changes.find((x) => x.factor === MOMENTUM)!;
    expect(c.agreementRatePct).toBe(100);
    expect(c.newWeight).toBeCloseTo(1.5, 12);
    expect(c.signal).toBe("absolute");
    expect(next.weights[MOMENTUM]).toBeCloseTo(1.5, 12);
    expect(signal).toBe("absolute");
    expect(summary).toContain("signal: absolute — no excess legs resolved — agreement measured against the absolute realized move");
  });

  test("per-ROW grading: a factor that agrees in excess space while the absolute move disagrees still earns 100%", () => {

    const rows: LearningFactorRow[] = Array.from({ length: 10 }, (_, i) => ({
      factor: MOMENTUM,
      contributionPct: 4,
      realizedPct: -3,
      realizedExcessPct: 8,
      snapshotKey: `S${i}`,
    }));
    const { changes } = computeLearnedWeights(null, rows, NOW);
    expect(changes.find((x) => x.factor === MOMENTUM)!.agreementRatePct).toBe(100);
    expect(changes.find((x) => x.factor === MOMENTUM)!.signal).toBe("excess");
  });

  test("mixed rows: the per-factor signal is 'mixed' (graded row by row) and the pass-level label names it", () => {
    const rows = [...exRows(6, -8), ...exRows(6, null)];
    const { changes, signal, summary } = computeLearnedWeights(null, rows, NOW);
    const c = changes.find((x) => x.factor === MOMENTUM)!;
    expect(c.signal).toBe("mixed");
    expect(c.agreementRatePct).toBeCloseTo(50, 9);
    expect(signal).toBe("mixed");
    expect(summary).toContain("signal: mixed — a mix of excess and absolute samples graded row by row (named, never silently mixed)");
  });

  test("two factors, one excess-led and one absolute-led → the PASS signal is 'mixed' while each factor keeps its own label", () => {
    const rows: LearningFactorRow[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ factor: MOMENTUM, contributionPct: 4, realizedPct: -3, realizedExcessPct: 8, snapshotKey: `A${i}` })),
      ...Array.from({ length: 10 }, (_, i) => ({ factor: INSIDERS, contributionPct: 4, realizedPct: 12, snapshotKey: `B${i}` })),
    ];
    const { changes, signal } = computeLearnedWeights(null, rows, NOW);
    expect(changes.find((x) => x.factor === MOMENTUM)!.signal).toBe("excess");
    expect(changes.find((x) => x.factor === INSIDERS)!.signal).toBe("absolute");
    expect(signal).toBe("mixed");
  });

  test("a non-finite excess leg (NaN) degrades to the absolute fallback — never a guessed agreement", () => {
    const rows: LearningFactorRow[] = Array.from({ length: 10 }, (_, i) => ({
      factor: MOMENTUM,
      contributionPct: 4,
      realizedPct: 12,
      realizedExcessPct: Number.NaN,
      snapshotKey: `S${i}`,
    }));
    const { changes } = computeLearnedWeights(null, rows, NOW);
    const c = changes.find((x) => x.factor === MOMENTUM)!;
    expect(c.signal).toBe("absolute");
    expect(c.agreementRatePct).toBe(100);
  });
});

describe("self-learning-weights — applyLearnedWeights (the ONE scaling definition)", () => {
  const base: FactorContribution[] = [
    { factor: MOMENTUM, source: "test", contributionPct: 4, note: "momentum note" },
    { factor: INSIDERS, source: "test", contributionPct: -2, note: "insider note" },
    { factor: "Unknown factor", source: "test", contributionPct: 3, note: "unknown note" },
    { factor: "Event risk — upcoming results", source: "test", contributionPct: null, note: "not scored" },
  ];

  test("scales each contribution by its factor weight and appends the ' · learned ×w' note (2dp)", () => {
    const out = applyLearnedWeights(base, { [MOMENTUM]: 1.12, [INSIDERS]: 0.9 });
    expect(out[0].contributionPct).toBeCloseTo(4 * 1.12, 12);
    expect(out[0].note).toBe("momentum note · learned ×1.12");
    expect(out[1].contributionPct).toBeCloseTo(-2 * 0.9, 12);
    expect(out[1].note).toBe("insider note · learned ×0.90");
  });

  test("unknown factors default to weight 1.0 — value and note unchanged", () => {
    const out = applyLearnedWeights(base, { [MOMENTUM]: 1.12 });
    expect(out[2].contributionPct).toBe(3);
    expect(out[2].note).toBe("unknown note");
  });

  test("null contributions are never scaled and never gain a note (nothing was scaled)", () => {
    const out = applyLearnedWeights(base, { "Event risk — upcoming results": 1.2 });
    expect(out[3].contributionPct).toBeNull();
    expect(out[3].note).toBe("not scored");
  });

  test("a weight of exactly 1.0 leaves the row byte-identical (no note)", () => {
    const out = applyLearnedWeights(base, { [MOMENTUM]: 1 });
    expect(out[0]).toEqual(base[0]);
  });
});

describe("self-learning-weights — the forward-prediction wiring (learnedWeights input)", () => {
  const input = {
    ticker: "TESTCO",
    name: "Test Co",
    price: 100,
    earningsCagrPct: 12,
    revenueCagrPct: 10,
    rocePct: 18,
    pe: 20,
    sectorMedianPe: 25,
    iiScore: 70,
    qualityScore: 75,
    orderMomentumPct: 8,
    orderWins12m: 3,
    scoreTrendPct: 4,

    momentumScore: 68,
    insiderNetPct: 0.6,
  };

  test("absent weights → byte-identical output (the existing pins' guarantee)", () => {
    const plain = predictForward(input);
    const withEmpty = predictForward({ ...input, learnedWeights: undefined });
    expect(JSON.stringify(withEmpty)).toBe(JSON.stringify(plain));
  });

  test("a known weight set scales the drift: the weighted contributions sum IS the annual rate", () => {

    const weights: Record<string, number> = {
      [MOMENTUM]: 1.12,
      [INSIDERS]: 0.9,
    };
    const plain = predictForward(input);
    const weighted = predictForward({ ...input, learnedWeights: weights });
    expect(weighted.usable).toBe(true);

    const plainMomentum = plain.factorContributions.find((r) => r.factor === MOMENTUM)!;
    const plainInsiders = plain.factorContributions.find((r) => r.factor === INSIDERS)!;
    const weightedMomentum = weighted.factorContributions.find((r) => r.factor === MOMENTUM)!;
    const weightedInsiders = weighted.factorContributions.find((r) => r.factor === INSIDERS)!;
    expect(weightedMomentum.contributionPct).toBeCloseTo(plainMomentum.contributionPct! * 1.12, 9);
    expect(weightedInsiders.contributionPct).toBeCloseTo(plainInsiders.contributionPct! * 0.9, 9);
    expect(weightedMomentum.note).toContain("· learned ×1.12");
    expect(weightedInsiders.note).toContain("· learned ×0.90");

    const driftFromTable = weighted.factorContributions.reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    const fastFromTable = weighted.factorContributions
      .filter((r) => FAST_SIGNAL_GROUP_FACTORS.includes(r.factor))
      .reduce((s, r) => s + (r.contributionPct ?? 0), 0);
    const slowFromTable = driftFromTable - fastFromTable;
    const month12 = weighted.months[11].basePct;
    let cumulative = 1;
    for (let i = 1; i <= 12; i++) {
      cumulative *= 1 + monthlyOf(slowFromTable + fastFromTable * Math.pow(0.5, i / FAST_SIGNAL_HALF_LIFE_MONTHS));
    }
    const expectedM12 = (cumulative - 1) * 100;
    expect(month12).toBeCloseTo(expectedM12, 9);

    expect(weighted.months[11].basePct).not.toBeCloseTo(plain.months[11].basePct, 6);

    expect(weighted.assumptions.some((a) => a.startsWith("Learned weights applied") && a.includes("Momentum ×1.12") && a.includes("Insiders ×0.90"))).toBe(true);

    expect(weighted.fundamentalsRatePct).toBe(plain.fundamentalsRatePct);
  });

  test("a weight set where nothing differs from 1.0 → the honest no-adjustment note", () => {
    const weighted = predictForward({ ...input, learnedWeights: { "Some absent factor": 1 } });
    expect(weighted.assumptions.some((a) => a.includes("no driver's weight currently differs from 1.0"))).toBe(true);
  });
});

function monthlyOf(annualPct: number): number {
  const guarded = Math.min(Math.max(annualPct, -99.9), 1e6);
  return Math.pow(1 + guarded / 100, 1 / 12) - 1;
}

describe("self-learning-weights — parseWeightSet (strict store validation)", () => {
  const valid = JSON.stringify({
    version: 2,
    weights: { [MOMENTUM]: 1.12 },
    updatedAt: "2026-10-11T00:00:00.000Z",
    stats: { evaluatedSnapshots: 84, factorsAdjusted: 1 },
  });

  test("a well-formed set round-trips with weights + stats intact", () => {
    const p = parseWeightSet(valid)!;
    expect(p.version).toBe(2);
    expect(p.weights[MOMENTUM]).toBe(1.12);
    expect(p.updatedAt).toBe("2026-10-11T00:00:00.000Z");
    expect(p.stats).toEqual({ evaluatedSnapshots: 84, factorsAdjusted: 1 });
  });

  test("damaged stores → null (the app runs unlearned, never on garbage)", () => {
    expect(parseWeightSet("{not json")).toBeNull();
    expect(parseWeightSet("null")).toBeNull();
    expect(parseWeightSet("[]")).toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: -1, weights: {}, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: 1.5, weights: {}, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: 1, weights: { X: 1.5 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).not.toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: 1, weights: { X: 1.75 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: 1, weights: { X: 0.25 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
    expect(parseWeightSet(JSON.stringify({ version: 1, weights: { X: "1.1" }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
    expect(parseWeightSet(JSON.stringify({ weights: { X: 1.1 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }))).toBeNull();
  });

  test("stats/updatedAt are coerced leniently (display-only — the weights are the load-bearing part)", () => {
    const p = parseWeightSet(JSON.stringify({ version: 1, weights: { X: 1.1 } }))!;
    expect(p.stats).toEqual({ evaluatedSnapshots: 0, factorsAdjusted: 0 });
    expect(p.updatedAt).toBe("");
  });
});

describe("self-learning-weights — rebuildPredictionInputFromEcho (the learn pass's input rebuild)", () => {
  test("the full echo rebuilds the exact input (every driver field carried)", () => {
    const echo = {
      earningsCagrPct: 14, revenueCagrPct: 10, rocePct: 18, pe: 20, sectorMedianPe: 25,
      iiScore: 72, qualityScore: 68, orderWins12m: 3, orderMomentumPct: 8, scoreTrendPct: 4,
      technicalMomentumPct: 2.5, insiderNetPct: 0.4, corporateActionTiltPct: 0.3,
      investorConsensusScore: 74, revisionTiltPct: 1, consensusForwardGrowthPct: 12,
      regimeTiltPct: 1.5, surveillanceTiltPct: -1, momentumScore: 62,
      surveillanceStage: "LTASM - I", consensusGrowthY2Pct: 11, sentimentScorePct: 20,
      institutionalTrendPp: 1.8, creditRatingTiltPct: -2, nextResultsInDays: 9,
    };
    const input = rebuildPredictionInputFromEcho("TESTCO", 500, echo);
    expect(input.ticker).toBe("TESTCO");
    expect(input.price).toBe(500);
    expect(input.earningsCagrPct).toBe(14);
    expect(input.surveillanceStage).toBe("LTASM - I");
    expect(input.creditRatingTiltPct).toBe(-2);
    expect(input.nextResultsInDays).toBe(9);

    const p = predictForward(input);
    expect(p.usable).toBe(true);
    expect(p.factorContributions.some((r) => r.factor === "Exchange surveillance — ASM/GSM stage" && r.contributionPct !== null)).toBe(true);
  });

  test("missing keys (older echoes) degrade to null — never guessed; a bad price degrades to null", () => {
    const input = rebuildPredictionInputFromEcho("OLD", 100, { earningsCagrPct: 14 });
    expect(input.revenueCagrPct).toBeNull();
    expect(input.momentumScore).toBeNull();
    expect(input.surveillanceStage).toBeNull();
    expect(rebuildPredictionInputFromEcho("X", -5, {}).price).toBeNull();
    expect(rebuildPredictionInputFromEcho("X", null, {}).price).toBeNull();
  });

  test("an echo that rebuilds below the engine's hard floor refuses honestly (never learned from)", () => {
    const p = predictForward(rebuildPredictionInputFromEcho("THIN", 100, { pe: 20 }));
    expect(p.usable).toBe(false);
  });
});

describe("self-learning-weights — the ledger-confidence blend (FIX-J, item 15)", () => {
  test("the constants: the AppSetting key, the 10-call floor and the n/(n+20) shrinkage", () => {
    expect(PREDICTION_CONFIDENCE_BLEND_SETTING_KEY).toBe("prediction-confidence-blend");
    expect(CONFIDENCE_BLEND_MIN_SAMPLES).toBe(10);
    expect(CONFIDENCE_BLEND_SHRINKAGE_N).toBe(20);
  });

  test("confidenceBucketLabel: 'sector × size' with the honest '?' wildcard legs", () => {
    expect(confidenceBucketLabel("IT", "mid")).toBe("IT × mid");
    expect(confidenceBucketLabel("Consumer", "large")).toBe("Consumer × large");
    expect(confidenceBucketLabel(null, null)).toBe("? × ?");
    expect(confidenceBucketLabel("", "")).toBe("? × ?");
    expect(confidenceBucketLabel("IT", null)).toBe("IT × ?");
  });

  test("the shrinkage, hand-derived: 80% raw @ n=10 → 50 + 30×(10/30) = 60 (NOT enough to upgrade)", () => {

    const rows: ConfidenceBlendRow[] = Array.from({ length: 10 }, (_, i) => ({
      sector: "IT",
      sizeBucket: "mid",
      hit: i < 8,
      signal: "excess",
      snapshotKey: `S${i}`,
    }));
    const { next, changes, signal } = computeConfidenceBlend(null, rows, NOW);
    expect(next.version).toBe(1);
    expect(next.buckets).toHaveLength(1);
    expect(next.buckets[0]).toEqual({ sector: "IT", sizeBucket: "mid", hitRatePct: 60, n: 10 });
    expect(next.stats.bucketsWritten).toBe(1);
    expect(next.stats.evaluatedSnapshots).toBe(10);
    expect(next.stats.signal).toBe("excess");
    expect(signal).toBe("excess");
    const c = changes[0]!;
    expect(c.rawHitRatePct).toBe(80);
    expect(c.hitRatePct).toBe(60);
    expect(c.written).toBe(true);
    expect(c.signal).toBe("excess");
    expect(c.reason).toContain("8 of 10 matured calls (80% raw) → shrunk 60% by n/(n+20)");
  });

  test("deep buckets barely shrink: 90% raw @ n=40 → 50 + 40×(2/3) = 76.67; 30% @ n=30 → 38", () => {
    const strong = computeConfidenceBlend(
      null,
      Array.from({ length: 40 }, (_, i) => ({
        sector: "Consumer",
        sizeBucket: "large",
        hit: i < 36,
        signal: "excess" as const,
        snapshotKey: `S${i}`,
      })),
      NOW,
    );
    expect(strong.next.buckets[0]!.hitRatePct).toBeCloseTo(50 + 40 * (40 / 60), 2);
    expect(strong.next.buckets[0]!.hitRatePct).toBe(76.67);
    const weak = computeConfidenceBlend(
      null,
      Array.from({ length: 30 }, (_, i) => ({
        sector: "Consumer",
        sizeBucket: "large",
        hit: i < 9,
        signal: "absolute" as const,
        snapshotKey: `W${i}`,
      })),
      NOW,
    );
    expect(weak.next.buckets[0]!.hitRatePct).toBeCloseTo(50 - 20 * (30 / 50), 6);
    expect(weak.signal).toBe("absolute");
  });

  test("a PERFECT bucket at exactly the floor: 100% @ n=10 → 50 + 50/3 = 66.67 (just over the 65 line — honesty, not hype)", () => {
    const perfect = computeConfidenceBlend(
      null,
      Array.from({ length: 10 }, () => ({
        sector: "IT",
        sizeBucket: "large",
        hit: true,
        signal: "excess" as const,
        snapshotKey: "P",
      })),
      NOW,
    );
    expect(perfect.next.buckets[0]!.hitRatePct).toBeCloseTo(50 + 50 / 3, 2);
  });

  test("below the 10-call floor a bucket writes NOTHING (the previous measurement stands — compounding)", () => {
    const current: ConfidenceBlendStore = {
      version: 3,
      buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 55, n: 12 }],
      updatedAt: new Date(NOW).toISOString(),
      stats: { evaluatedSnapshots: 12, bucketsWritten: 1, signal: "excess" },
    };
    const thin = computeConfidenceBlend(
      current,
      Array.from({ length: 9 }, (_, i) => ({
        sector: "IT",
        sizeBucket: "mid",
        hit: false,
        signal: "excess" as const,
        snapshotKey: `T${i}`,
      })),
      NOW,
    );
    expect(thin.next.version).toBe(4);
    expect(thin.next.buckets[0]!.hitRatePct).toBe(55);
    expect(thin.next.buckets[0]!.n).toBe(9);
    expect(thin.next.stats.bucketsWritten).toBe(0);
    expect(thin.changes[0]!.written).toBe(false);
    expect(thin.changes[0]!.reason).toContain("below the 10-sample floor, the previous measurement stands");
    expect(thin.summary).toContain("no bucket has 10+ matured calls yet");
  });

  test("mixed signals are NAMED per bucket and per pass (never silently mixed)", () => {
    const rows: ConfidenceBlendRow[] = [
      ...Array.from({ length: 6 }, (_, i) => ({ sector: "IT", sizeBucket: "mid", hit: true, signal: "excess" as const, snapshotKey: `E${i}` })),
      ...Array.from({ length: 6 }, (_, i) => ({ sector: "IT", sizeBucket: "mid", hit: i < 2, signal: "absolute" as const, snapshotKey: `A${i}` })),
    ];
    const { next, changes, signal } = computeConfidenceBlend(null, rows, NOW);
    expect(signal).toBe("mixed");
    expect(next.stats.signal).toBe("mixed");
    expect(changes[0]!.signal).toBe("mixed");

    expect(next.buckets[0]!.hitRatePct).toBeCloseTo(50 + (8 / 12 - 0.5) * 100 * (12 / 32), 6);
    expect(signal).toBe("mixed");
    expect(changes[0]!.reason).toContain("shrunk 56.25% by n/(n+20)");
  });

  test("multiple buckets group by the sector × size CROSS (the '?' wildcard groups too); junk rows are dropped", () => {
    const rows: ConfidenceBlendRow[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ sector: "IT", sizeBucket: "mid", hit: true, signal: "excess" as const, snapshotKey: `A${i}` })),
      ...Array.from({ length: 10 }, (_, i) => ({ sector: null, sizeBucket: null, hit: i < 3, signal: "absolute" as const, snapshotKey: `B${i}` })),
      { sector: "JUNK", sizeBucket: "mid", hit: "yes" as unknown as boolean, signal: "excess" as const },
      { sector: "JUNK", sizeBucket: "mid", hit: true, signal: "sideways" as unknown as "excess" },
    ];
    const { next, changes } = computeConfidenceBlend(null, rows, NOW);
    expect(next.buckets).toHaveLength(2);
    expect(next.buckets.map((b) => confidenceBucketLabel(b.sector, b.sizeBucket)).sort()).toEqual(["? × ?", "IT × mid"]);
    expect(changes.every((c) => c.bucket !== "JUNK × mid")).toBe(true);

    const wild = next.buckets.find((b) => b.sector === null)!;
    expect(wild.hitRatePct).toBeCloseTo(50 - 20 / 3, 2);
  });

  test("an empty row set produces the honest empty version bump (nothing learned, nothing invented)", () => {
    const { next, changes, summary } = computeConfidenceBlend(null, [], NOW);
    expect(next.version).toBe(1);
    expect(next.buckets).toHaveLength(0);
    expect(next.stats.bucketsWritten).toBe(0);
    expect(next.stats.evaluatedSnapshots).toBe(0);
    expect(changes).toHaveLength(0);
    expect(summary).toContain("confidence blend store v1: 0 bucket rates written from 0 matured calls");
  });

  test("the plain-English summary names the strongest bucket and the notch rule", () => {
    const rows: ConfidenceBlendRow[] = Array.from({ length: 20 }, (_, i) => ({
      sector: "Consumer",
      sizeBucket: "large",
      hit: i < 16,
      signal: "excess",
      snapshotKey: `S${i}`,
    }));
    const { summary } = computeConfidenceBlend(null, rows, NOW);
    expect(summary).toContain("confidence blend store v1: 1 bucket rate written from 20 matured calls");
    expect(summary).toContain("strongest: Consumer × large 65% over 20 matured calls (raw 80%");
    expect(summary).toContain("a bucket at ≥ 65% upgrades the confidence tier one notch, ≤ 35% downgrades it");
    expect(summary).toContain("signal: excess — hits graded against the market (realized beat NIFTYBEES)");
  });
});

describe("self-learning-weights — parseConfidenceBlendStore (strict store validation)", () => {
  const valid = JSON.stringify({
    version: 2,
    buckets: [
      { sector: "IT", sizeBucket: "mid", hitRatePct: 61.25, n: 24 },
      { sector: null, sizeBucket: "large", hitRatePct: 43.33, n: 15 },
    ],
    updatedAt: "2026-10-11T00:00:00.000Z",
    stats: { evaluatedSnapshots: 39, bucketsWritten: 2, signal: "mixed" },
  });

  test("a well-formed store round-trips with buckets + stats intact", () => {
    const p = parseConfidenceBlendStore(valid)!;
    expect(p.version).toBe(2);
    expect(p.buckets).toHaveLength(2);
    expect(p.buckets[0]).toEqual({ sector: "IT", sizeBucket: "mid", hitRatePct: 61.25, n: 24 });
    expect(p.buckets[1]).toEqual({ sector: null, sizeBucket: "large", hitRatePct: 43.33, n: 15 });
    expect(p.updatedAt).toBe("2026-10-11T00:00:00.000Z");
    expect(p.stats).toEqual({ evaluatedSnapshots: 39, bucketsWritten: 2, signal: "mixed" });
  });

  test("damaged stores → null (the prediction-inputs builder then runs unblended, never on garbage)", () => {
    expect(parseConfidenceBlendStore("{not json")).toBeNull();
    expect(parseConfidenceBlendStore("null")).toBeNull();
    expect(parseConfidenceBlendStore("[]")).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: -1, buckets: [] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1.5, buckets: [] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: {} }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 120, n: 10 }] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: -5, n: 10 }] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 60, n: -1 }] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [{ sector: "IT", sizeBucket: "mid", hitRatePct: 60, n: 2.5 }] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [{ sector: 5, sizeBucket: "mid", hitRatePct: 60, n: 10 }] }))).toBeNull();
    expect(parseConfidenceBlendStore(JSON.stringify({ buckets: [] }))).toBeNull();
  });

  test("stats/updatedAt are coerced leniently (display-only — the rates are the load-bearing part)", () => {
    const p = parseConfidenceBlendStore(JSON.stringify({ version: 1, buckets: [] }))!;
    expect(p.stats).toEqual({ evaluatedSnapshots: 0, bucketsWritten: 0, signal: "absolute" });
    expect(p.updatedAt).toBe("");
  });
});

describe("learnWeightsRidge — v1.9.4 (Round-4 R4-1b, the investor-mathematics plan)", () => {
  const SIGNAL = "Factor A — signal";
  const NOISE = "Factor B — noise";

  const A12 = [-3, -3, -2, -2, -1, -1, 1, 1, 2, 2, 3, 3];
  const B12 = [2, -2, 2, -2, 2, -2, 2, -2, 2, -2, 2, -2];

  const orthoRows = (k = 2): RidgeLearnRow[] =>
    A12.map((a, i) => ({ factorContributions: { [SIGNAL]: a, [NOISE]: B12[i]! }, realizedExcessPct: k * a }));

  test("the hand-solvable orthogonal system: y = 2·A → β̂_A = n/(n+λ) = 12/12.1 = 120/121, β̂_B = 0 exactly; λ = 0.1 by GCV; A's weight > B's", () => {

    const res = learnWeightsRidge(orthoRows());
    expect(res).not.toBeNull();
    expect(RIDGE_SLOPE_TO_WEIGHT).toBe(0.5);
    expect(res!.lambda).toBe(0.1);
    expect(res!.gcv).toBeCloseTo(9.802960494068898e-5, 12);
    expect(res!.version).toBe(1);
    expect(res!.minSamplesMet).toBe(true);
    expect(res!.perFactor.map((p) => p.factor)).toEqual([SIGNAL, NOISE]);
    const a = res!.perFactor[0]!;
    const b = res!.perFactor[1]!;
    expect(a.slope).toBeCloseTo(120 / 121, 12);
    expect(b.slope).toBe(0);
    expect(a.se).toBe(b.se);
    expect(a.tStat).toBeCloseTo(Math.sqrt((12 * 12.1 * 10.1) / 1) / 0.1, 9);
    expect(a.tStat).toBeCloseTo(382.9516940816487, 9);
    expect(b.tStat).toBe(0);
    expect(a.weight).toBeCloseTo(181 / 121, 12);
    expect(b.weight).toBe(1);
    expect(a.weight).toBeGreaterThan(b.weight);
    expect(res!.weights[SIGNAL]).toBeCloseTo(181 / 121, 12);
    expect(res!.weights[NOISE]).toBe(1);
    for (const p of res!.perFactor) {
      expect(p.samples).toBe(12);
      expect(p.fdrVerdict).toBe("TOO FEW SAMPLES");
      expect(p.capped).toBe(false);
    }

    expect(res!.summary).toContain("ridge learn pass v1 (R4-1b): 2 factors regressed on 12 matured complete-case rows");
    expect(res!.summary).toContain("λ = 0.1 chosen by GCV over [0.1, 0.3, 1, 3, 10] (GCV 0.000098)");
    expect(res!.summary).toContain("FDR gate not engaged (n = 12 < 30 rows — the legacy convention; the slope alone moved the weights)");
    expect(FDR_GATE_MIN_SAMPLES).toBe(30);
    expect(LEARN_MIN_SAMPLES).toBe(10);
  });

  test("the [0.50, 1.50] band clamps are named (OD4): a dominant factor compounding from current 1.02 rides 1.02×181/121 = 1.5258 → 1.50 with capped=true; an anti-signal from 0.9 clamps to 0.50", () => {

    const up = learnWeightsRidge(orthoRows(), { [SIGNAL]: 1.02, "Kept — passthrough": 1.05 });
    const upA = up!.perFactor[0]!;
    expect(upA.weight).toBe(1.5);
    expect(upA.capped).toBe(true);
    expect(up!.weights[SIGNAL]).toBe(1.5);
    expect(up!.weights["Kept — passthrough"]).toBe(1.05);
    expect(up!.perFactor[1]!.weight).toBe(1);
    expect(up!.summary).toContain("every weight clamped inside [0.5, 1.5] (1 hit the cap)");
    expect(up!.summary).toContain("OD4 rails: per-pass movement widened to ±50%");
    const down = learnWeightsRidge(orthoRows(-2), { [SIGNAL]: 0.9 });
    const downA = down!.perFactor[0]!;
    expect(downA.slope).toBeCloseTo(-120 / 121, 12);
    expect(downA.weight).toBe(0.5);
    expect(downA.capped).toBe(true);
    expect(down!.summary).toContain("every weight clamped inside [0.5, 1.5] (1 hit the cap)");
  });

  test("the honest floors: 9 rows → null; a complete-case overlap of 8 rows → null; a constant outcome → null; a below-floor factor is NAMED and keeps its weight", () => {

    expect(learnWeightsRidge(orthoRows().slice(0, 9))).toBeNull();

    const overlap: RidgeLearnRow[] = A12.map((a, i) => {
      const c: Record<string, number> = {};
      if (i < 10) c[SIGNAL] = a;
      if (i >= 2) c[NOISE] = B12[i]!;
      return { factorContributions: c, realizedExcessPct: 2 * a };
    });
    expect(learnWeightsRidge(overlap)).toBeNull();

    expect(learnWeightsRidge(A12.map((a) => ({ factorContributions: { [SIGNAL]: a }, realizedExcessPct: 5 })))).toBeNull();

    const thin: RidgeLearnRow[] = A12.map((a, i) => {
      const c: Record<string, number> = { [SIGNAL]: a };
      if (i >= 3) c[NOISE] = B12[i]!;
      return { factorContributions: c, realizedExcessPct: 2 * a };
    });
    const res = learnWeightsRidge(thin);
    expect(res).not.toBeNull();
    expect(res!.perFactor.map((p) => p.factor)).toEqual([SIGNAL]);
    expect(res!.perFactor[0]!.samples).toBe(12);
    expect(res!.summary).toContain("1 factor below the 10-sample honesty floor kept their weight");
    expect(res!.weights[NOISE]).toBeUndefined();
  });

  test("the FDR gate at n ≥ 30: the noise factor is BLOCKED — its weight does not move despite a NONZERO slope; the signal survives Benjamini–Hochberg", () => {

    const S36: number[] = [];
    for (const v of [-3, -2, -1, 1, 2, 3]) for (let p = 0; p < 3; p++) S36.push(v, v);
    const E36: number[] = [];
    for (let p = 0; p < 18; p++) E36.push(1, -1);
    const N36: number[] = [];
    for (let p = 0; p < 18; p++) {
      const s = p < 10 ? 1 : -1;
      N36.push(s, -s);
    }
    const rows: RidgeLearnRow[] = S36.map((s, i) => ({
      factorContributions: { "Factor S — signal": s, "Factor N — noise": N36[i]! },
      realizedExcessPct: 2 * s + 3 * E36[i]!,
    }));
    const res = learnWeightsRidge(rows, { "Factor N — noise": 1.05 });
    expect(res).not.toBeNull();
    expect(res!.lambda).toBe(1);
    expect(res!.gcv).toBeCloseTo(0.3596065896238013, 12);
    const s = res!.perFactor.find((p) => p.factor === "Factor S — signal")!;
    const n = res!.perFactor.find((p) => p.factor === "Factor N — noise")!;
    expect(s.slope).toBeCloseTo(0.7992004946481728, 12);
    expect(n.slope).toBeCloseTo(0.06165965680778698, 12);
    expect(n.slope).not.toBe(0);
    expect(s.tStat).toBeCloseTo(8.45004918544832, 10);
    expect(n.tStat).toBeCloseTo(0.6519354483295606, 10);
    expect(s.fdrVerdict).toBe("SURVIVES");
    expect(n.fdrVerdict).toBe("NOT SIGNIFICANT");
    expect(s.weight).toBeCloseTo(1.3996002473240864, 12);
    expect(n.weight).toBe(1.05);
    expect(n.capped).toBe(false);
    expect(res!.summary).toContain("λ = 1 chosen by GCV over [0.1, 0.3, 1, 3, 10]");
    expect(res!.summary).toContain(
      "FDR gate (Benjamini–Hochberg q=0.1 over 2 testable factors at n ≥ 30): 1 survived, 1 blocked as NOT SIGNIFICANT — noise never becomes learning",
    );
  });

  test("determinism: the same rows produce a byte-identical result (GCV is closed-form — no folds, no randomness)", () => {
    const first = learnWeightsRidge(orthoRows(), { [SIGNAL]: 1.02 });
    const second = learnWeightsRidge(orthoRows(), { [SIGNAL]: 1.02 });
    expect(second).not.toBeNull();
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  test("λ is chosen from the FIXED grid — and GCV uses the whole grid: exact fit → 0.1, signal + unmodeled noise → 1, pure noise → 10", () => {

    expect(learnWeightsRidge(orthoRows())!.lambda).toBe(0.1);

    const noise: RidgeLearnRow[] = A12.map((a, i) => ({
      factorContributions: { [SIGNAL]: a },
      realizedExcessPct: i % 2 === 0 ? 1 : -1,
    }));
    const res = learnWeightsRidge(noise);
    expect(res).not.toBeNull();
    expect(res!.lambda).toBe(10);
    expect(res!.gcv).toBeCloseTo(1.0975056689342402, 12);
    expect(res!.perFactor[0]!.slope).toBe(0);
    expect(res!.perFactor[0]!.weight).toBe(1);

    for (const lambda of [learnWeightsRidge(orthoRows())!.lambda, res!.lambda]) {
      expect((RIDGE_LAMBDA_GRID as readonly number[]).includes(lambda)).toBe(true);
    }
    expect([...RIDGE_LAMBDA_GRID]).toEqual([0.1, 0.3, 1, 3, 10]);
  });

  test("collinear factors: two IDENTICAL columns split the slope stably (each n/(2n+λ) = 120/241) where OLS is singular — ridgeBeta(λ=0) refuses honestly", () => {

    const rows: RidgeLearnRow[] = A12.map((a) => ({
      factorContributions: { [SIGNAL]: a, "Factor C — collinear twin": a },
      realizedExcessPct: 2 * a,
    }));
    const res = learnWeightsRidge(rows);
    expect(res).not.toBeNull();
    expect(res!.lambda).toBe(0.1);
    const a = res!.perFactor.find((p) => p.factor === SIGNAL)!;
    const c = res!.perFactor.find((p) => p.factor === "Factor C — collinear twin")!;
    expect(a.slope).toBeCloseTo(120 / 241, 10);
    expect(c.slope).toBeCloseTo(120 / 241, 10);
    expect(a.slope + c.slope).toBeCloseTo(240 / 241, 10);
    expect(a.weight).toBeCloseTo(1 + 0.5 * (120 / 241), 10);
    expect(c.weight).toBeCloseTo(1 + 0.5 * (120 / 241), 10);
    expect(a.capped).toBe(false);
    expect(c.capped).toBe(false);

    const X = [[1, 1], [1, 1], [1, 1], [1, 1]];
    const y4 = [2, 2, 2, 2];
    expect(ridgeBeta(X, y4, 0)).toBeNull();
    const split = ridgeBeta(X, y4, 0.1)!;
    expect(split).toHaveLength(2);
    expect(split[0]).toBeCloseTo(80 / 81, 12);
    expect(split[1]).toBeCloseTo(80 / 81, 12);
  });

  test("a constant factor is listed with ZERO VARIANCE — NO SLOPE and keeps its current weight (never a silent zero-fill)", () => {
    const rows: RidgeLearnRow[] = A12.map((a, i) => ({
      factorContributions: { [SIGNAL]: a, [NOISE]: B12[i]!, "Factor Z — constant": 7 },
      realizedExcessPct: 2 * a,
    }));
    const res = learnWeightsRidge(rows, { "Factor Z — constant": 1.1 });
    const z = res!.perFactor.find((p) => p.factor === "Factor Z — constant")!;
    expect(z.slope).toBe(0);
    expect(z.se).toBe(0);
    expect(z.tStat).toBe(0);
    expect(z.fdrVerdict).toBe("ZERO VARIANCE — NO SLOPE");
    expect(z.weight).toBe(1.1);
    expect(z.capped).toBe(false);
    expect(z.samples).toBe(12);
    expect(res!.summary).toContain("1 constant factor was measured but carried no slope (weight unchanged, listed honestly)");

    expect(res!.perFactor.find((p) => p.factor === SIGNAL)!.slope).toBeCloseTo(120 / 121, 12);
  });
});
