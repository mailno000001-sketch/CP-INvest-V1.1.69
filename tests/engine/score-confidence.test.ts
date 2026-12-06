import { describe, expect, test } from "bun:test";
import {
  scoreConfidence,
  stalenessPenaltyOf,
  SCORE_CI_MIN_HALF_WIDTH,
  SCORE_CI_MAX_HALF_WIDTH,
  SCORE_CI_COVERAGE_PENALTY_MAX,
  SCORE_CI_FRESH_MONTHS,
  SCORE_CI_STALENESS_PER_MONTH,
  SCORE_CI_STALENESS_CAP,
  SCORE_CI_BREADTH_PENALTY_MAX,
  SCORE_CI_HIGH_MAX,
  SCORE_CI_MEDIUM_MAX,
} from "../../src/lib/engine/score-confidence";

describe("score-confidence — the documented constants", () => {
  test("the floor is ±3 (a score is an estimate, never a measurement)", () => {
    expect(SCORE_CI_MIN_HALF_WIDTH).toBe(3);
  });
  test("the ceiling is ±40 (beyond that the score is noise dressed up as a number)", () => {
    expect(SCORE_CI_MAX_HALF_WIDTH).toBe(40);
  });
  test("zero evidence carries ±45 before clamping (half the 0–100 scale)", () => {
    expect(SCORE_CI_COVERAGE_PENALTY_MAX).toBe(45);
  });
  test("fresh window 12 months · 0.75/month beyond · capped at 12", () => {
    expect(SCORE_CI_FRESH_MONTHS).toBe(12);
    expect(SCORE_CI_STALENESS_PER_MONTH).toBe(0.75);
    expect(SCORE_CI_STALENESS_CAP).toBe(12);
  });
  test("fully-collapsed breadth adds at most 10; tiers HIGH ≤ 8 ≤ MEDIUM ≤ 18", () => {
    expect(SCORE_CI_BREADTH_PENALTY_MAX).toBe(10);
    expect(SCORE_CI_HIGH_MAX).toBe(8);
    expect(SCORE_CI_MEDIUM_MAX).toBe(18);
  });
});

describe("stalenessPenaltyOf (B6) — hand-computed", () => {
  test("≤ 12 months old ⇒ 0 (the fresh window)", () => {
    expect(stalenessPenaltyOf(0)).toBe(0);
    expect(stalenessPenaltyOf(6)).toBe(0);
    expect(stalenessPenaltyOf(12)).toBe(0);
  });
  test("13 months ⇒ the first 0.75; 18 months ⇒ 4.5; 24 months ⇒ 9", () => {
    expect(stalenessPenaltyOf(13)).toBe(0.75);
    expect(stalenessPenaltyOf(18)).toBe(4.5);
    expect(stalenessPenaltyOf(24)).toBe(9);
  });
  test("28+ months ⇒ the cap 12 (never unbounded)", () => {
    expect(stalenessPenaltyOf(28)).toBe(12);
    expect(stalenessPenaltyOf(100)).toBe(12);
  });
  test("missing/negative/non-finite age ⇒ 0 (a missing timestamp is not evidence of staleness)", () => {
    expect(stalenessPenaltyOf(null)).toBe(0);
    expect(stalenessPenaltyOf(undefined)).toBe(0);
    expect(stalenessPenaltyOf(-5)).toBe(0);
    expect(stalenessPenaltyOf(NaN)).toBe(0);
    expect(stalenessPenaltyOf(Infinity)).toBe(0);
  });
});

describe("scoreConfidence — the interval, hand-computed", () => {
  test("full coverage on fresh data ⇒ the estimation floor ±3, HIGH, 100% coverage", () => {
    const r = scoreConfidence({
      score: 72,
      maxScore: 100,
      components: [
        { score: 36, max: 40 },
        { score: 36, max: 60 },
      ],
    });
    expect(r).not.toBeNull();
    expect(r!.halfWidth).toBe(3);
    expect(r!.tier).toBe("HIGH");
    expect(r!.coveragePct).toBe(100);
    expect(r!.lower).toBe(69);
    expect(r!.upper).toBe(75);
  });

  test("20% of the designed weight abstained ⇒ 3 + 45·0.2 = 12 (MEDIUM) — the conservative floor is 60", () => {
    const r = scoreConfidence({
      score: 72,
      maxScore: 100,
      components: [
        { score: 36, max: 40 },
        { score: 36, max: 40 },
      ],
    });
    expect(r!.halfWidth).toBe(12);
    expect(r!.tier).toBe("MEDIUM");
    expect(r!.coveragePct).toBe(80);
    expect(r!.lower).toBe(60);

    expect(r!.factors.some((f) => f.includes("abstained"))).toBe(true);
  });

  test("partial evidence counts HALF: a 40-max component with missing inputs ⇒ 3 + 45·0.2 = 12", () => {
    const r = scoreConfidence({
      score: 72,
      maxScore: 100,
      components: [
        { score: 36, max: 40, missing: ["5-year dividend history"] },
        { score: 36, max: 60 },
      ],
    });
    expect(r!.halfWidth).toBe(12);

    expect(r!.coveragePct).toBe(100);
    expect(r!.factors.some((f) => f.includes("partial evidence"))).toBe(true);
  });

  test("B5: fully-collapsed breadth (n_eff 1 of 2) adds 10·0.5 = 5 ⇒ halfWidth 8 = the HIGH boundary (inclusive)", () => {
    const r = scoreConfidence({
      score: 60,
      maxScore: 100,
      components: [
        { score: 30, max: 50 },
        { score: 30, max: 50 },
      ],
      effectiveBreadthN: 1,
      componentCount: 2,
    });
    expect(r!.halfWidth).toBe(8);
    expect(r!.tier).toBe("HIGH");
    expect(r!.factors.some((f) => f.includes("effective breadth 1 of 2"))).toBe(true);
  });

  test("B5 + B6 stack: coverage 0 + staleness 12 (28 months) + breadth 3 (n_eff 1.4 of 2) ⇒ 18 = the MEDIUM ceiling (inclusive)", () => {
    const r = scoreConfidence({
      score: 60,
      maxScore: 100,
      components: [
        { score: 30, max: 50 },
        { score: 30, max: 50 },
      ],
      stalenessMonths: 28,
      effectiveBreadthN: 1.4,
      componentCount: 2,
    });
    expect(r!.halfWidth).toBe(18);
    expect(r!.tier).toBe("MEDIUM");
  });

  test("the full worked stack: 3 + 0 + 4.5 (18 months) + 5 (n_eff 2 of 4) = 12.5 MEDIUM", () => {
    const r = scoreConfidence({
      score: 62,
      maxScore: 100,
      components: [
        { score: 30, max: 40 },
        { score: 32, max: 60 },
      ],
      stalenessMonths: 18,
      effectiveBreadthN: 2,
      componentCount: 4,
    });
    expect(r!.halfWidth).toBe(12.5);
    expect(r!.tier).toBe("MEDIUM");
    expect(r!.lower).toBe(49.5);
    expect(r!.upper).toBe(74.5);
  });

  test("zero evidence ⇒ 3 + 45 = 48 clamped to the ±40 ceiling (LOW), bounds stay on the scale", () => {
    const r = scoreConfidence({ score: 50, maxScore: 100, components: [{ score: 0, max: 0 }] });
    expect(r!.halfWidth).toBe(40);
    expect(r!.tier).toBe("LOW");
    expect(r!.lower).toBe(10);
    expect(r!.upper).toBe(90);
  });

  test("a heavily-degraded score crosses into LOW (21 = 3 + 45·0.4)", () => {
    const r = scoreConfidence({
      score: 60,
      maxScore: 100,
      components: [
        { score: 30, max: 30 },
        { score: 30, max: 30 },
      ],
    });
    expect(r!.halfWidth).toBe(21);
    expect(r!.tier).toBe("LOW");
  });

  test("never silent: full-coverage fresh data still names its factor (the estimation floor)", () => {
    const r = scoreConfidence({
      score: 72,
      components: [
        { score: 36, max: 40 },
        { score: 36, max: 60 },
      ],
    });
    expect(r!.factors.length).toBeGreaterThan(0);
    expect(r!.factors[0]).toContain("estimation floor");
  });
});

describe("scoreConfidence — null-honesty (never a fabricated interval)", () => {
  test("no components ⇒ null", () => {
    expect(scoreConfidence({ score: 50, components: [] })).toBeNull();
  });
  test("non-finite score ⇒ null", () => {
    expect(scoreConfidence({ score: NaN, components: [{ score: 1, max: 10 }] })).toBeNull();
    expect(scoreConfidence({ score: Infinity, components: [{ score: 1, max: 10 }] })).toBeNull();
  });
  test("non-positive designedMax ⇒ null (nothing honest to interval-ize)", () => {
    expect(scoreConfidence({ score: 50, maxScore: 0, components: [{ score: 1, max: 10 }] })).toBeNull();
    expect(scoreConfidence({ score: 50, maxScore: -10, components: [{ score: 1, max: 10 }] })).toBeNull();
  });
  test("components with non-finite max are junk (dropped, never fabricated)", () => {

    const r = scoreConfidence({
      score: 50,
      components: [
        { score: 25, max: 50 },
        { score: NaN, max: NaN },
      ],
    });
    expect(r).not.toBeNull();
    expect(r!.halfWidth).toBe(3 + 45 * 0.5);
  });
  test("a custom scale respects its own maxScore (the interval is not hardcoded to 100)", () => {
    const r = scoreConfidence({
      score: 40,
      maxScore: 50,
      components: [{ score: 40, max: 50 }],
    });
    expect(r!.halfWidth).toBe(3);
    expect(r!.upper).toBe(43);
    expect(r!.lower).toBe(37);
  });
});

import { combineScoresWithPrecision, PRECISION_COMBINE_MIN_CARRYING } from "../../src/lib/engine/score-confidence";

describe("B4 3.3 — combineScoresWithPrecision (the intervals are never thrown away)", () => {
  test("the floor constant: one score weighted by itself is not a combination", () => {
    expect(PRECISION_COMBINE_MIN_CARRYING).toBe(2);
  });

  test("hand-derived inverse-variance weights: hw 4 counts 4× the hw 8 instrument", () => {

    const r = combineScoresWithPrecision([
      { label: "A", score: 60, halfWidth: 4 },
      { label: "B", score: 70, halfWidth: 8 },
      { label: "LTS", score: 55, halfWidth: null },
    ])!;
    expect(r).not.toBeNull();
    expect(r.combined).toBe(62);
    expect(r.halfWidth).toBe(3.6);
    expect(r.weights).toEqual([
      { label: "A", weight: 0.8, score: 60, halfWidth: 4 },
      { label: "B", weight: 0.2, score: 70, halfWidth: 8 },
    ]);
    expect(r.excluded).toEqual(["LTS"]);
    expect(r.note).toContain("EXCLUDED (no measured interval): LTS");
    expect(r.note).toContain("A 80%");
  });

  test("the clone floor: 5 identical hw-4 instruments do not halve the truth below ±2 (0.5 × the most precise)", () => {

    const r = combineScoresWithPrecision([
      { label: "A", score: 60, halfWidth: 4 },
      { label: "B", score: 60, halfWidth: 4 },
      { label: "C", score: 60, halfWidth: 4 },
      { label: "D", score: 60, halfWidth: 4 },
      { label: "E", score: 60, halfWidth: 4 },
    ])!;
    expect(r.combined).toBe(60);
    expect(r.halfWidth).toBe(2);
    expect(r.excluded).toEqual([]);
  });

  test("fewer than 2 carrying scores → null (the read abstains rather than pretending)", () => {
    expect(combineScoresWithPrecision([{ label: "A", score: 60, halfWidth: 4 }])).toBeNull();
    expect(combineScoresWithPrecision([])).toBeNull();
    expect(combineScoresWithPrecision([{ label: "A", score: 60, halfWidth: null }, { label: "B", score: 70, halfWidth: null }])).toBeNull();
  });

  test("junk rows (NaN score · hw 0 · negative hw) are excluded like the interval-less, never fabricated into weights", () => {

    expect(
      combineScoresWithPrecision([
        { label: "A", score: 60, halfWidth: 4 },
        { label: "B", score: NaN, halfWidth: 4 },
        { label: "C", score: 60, halfWidth: 0 },
        { label: "D", score: 60, halfWidth: -3 },
      ]),
    ).toBeNull();

    const r = combineScoresWithPrecision([
      { label: "A", score: 60, halfWidth: 4 },
      { label: "B", score: 70, halfWidth: 8 },
      { label: "C", score: NaN, halfWidth: 4 },
    ])!;
    expect(r.weights).toHaveLength(2);
    expect(r.excluded).toEqual(["C"]);
  });
});

describe("combineScoresWithPrecision — Wave B2 measured-overlap aggregate", () => {
  const two = [
    { label: "A", score: 60, halfWidth: 10 },
    { label: "B", score: 80, halfWidth: 10 },
  ];

  test("B2: absent overlap → the independence aggregate, byte-identical (no effectiveBreadthN key)", () => {
    const r = combineScoresWithPrecision(two);
    expect(r).not.toBeNull();

    expect(r!.halfWidth).toBe(7.1);
    expect(r!.effectiveBreadthN).toBeUndefined();
    expect(r!.note).not.toContain("measured overlap");
  });

  test("B2: ρ = 0 → same as independence (the degenerate equicorrelation)", () => {
    const r0 = combineScoresWithPrecision(two, { avgAbsCorrelation: 0 });
    const rInd = combineScoresWithPrecision(two);
    expect(r0!.halfWidth).toBe(rInd!.halfWidth);
    expect(r0!.effectiveBreadthN).toBe(2);
  });

  test("B2: two equal-h clones at ρ → σ = h·√((1+ρ)/2) — the hand-derived equicorrelated form", () => {

    for (const rho of [0.25, 0.5, 0.8]) {
      const r = combineScoresWithPrecision(two, { avgAbsCorrelation: rho });
      expect(r!.halfWidth).toBeCloseTo(10 * Math.sqrt((1 + rho) / 2), 1);
      expect(r!.effectiveBreadthN).toBeCloseTo(2 / (1 + rho), 1);
      expect(r!.note).toContain("measured overlap");
    }
  });

  test("B2: ρ → 1 (perfect clones) → NO narrowing at all — σ = the single h", () => {
    const r = combineScoresWithPrecision(two, { avgAbsCorrelation: 0.999 });
    expect(r!.halfWidth).toBeCloseTo(10, 1);
    expect(r!.effectiveBreadthN).toBeCloseTo(2 / 1.999, 1);
  });

  test("B2: out-of-band ρ (negative, ≥1, NaN) and null → the independence aggregate stands", () => {
    for (const bad of [-0.2, 1.0, Number.NaN, null]) {
      const r = combineScoresWithPrecision(two, { avgAbsCorrelation: bad as number | null });
      const rInd = combineScoresWithPrecision(two);
      expect(r!.halfWidth).toBe(rInd!.halfWidth);
      expect(r!.effectiveBreadthN).toBeUndefined();
    }
  });

  test("B2: unequal h — the exact three-term variance, re-derived from first principles", () => {
    const scores = [
      { label: "A", score: 50, halfWidth: 8 },
      { label: "B", score: 70, halfWidth: 16 },
    ];
    const rho = 0.6;
    const r = combineScoresWithPrecision(scores, { avgAbsCorrelation: rho });

    const wA = 0.8, wB = 0.2, hA = 8, hB = 16;
    const sigma = Math.sqrt(wA*wA*hA*hA + wB*wB*hB*hB + rho * 2 * wA * wB * hA * hB);
    expect(r!.halfWidth).toBeCloseTo(Math.round(sigma * 10) / 10, 5);
    expect(r!.effectiveBreadthN).toBeCloseTo(Math.round((2 / (1 + rho)) * 10) / 10, 5);
  });
});

import { buildRanker } from "../../src/lib/engine/rules/ranker";
import { DEFAULT_RULE_CONFIG } from "../../src/lib/engine/rules/config";
import type { CategoryPass, CoffeeCanResult, HardGateReport, ScorePillar } from "../../src/lib/engine/types";

describe("Wave K6 — the LTS joins the precision combine when it carries an interval", () => {
  test("hand-derived: II ±5 + LTS ±10 → w 0.8/0.2, combined 62, σ = √20 → 4.5, excluded []", () => {
    const r = combineScoresWithPrecision([
      { label: "Defensive Strength", score: 60, halfWidth: 5 },
      { label: "Long-Term score", score: 70, halfWidth: 10 },
    ])!;

    expect(r).not.toBeNull();
    expect(r.combined).toBe(62);
    expect(r.halfWidth).toBe(4.5);
    expect(r.excluded).toEqual([]);
    expect(r.weights.map((w) => w.label)).toEqual(["Defensive Strength", "Long-Term score"]);
    expect(r.weights[0]!.weight).toBe(0.8);
    expect(r.weights[1]!.weight).toBe(0.2);
  });

  test("hand-derived: three carrying members (II ±5 · BQ ±10 · LTS ±20) → 62.9 ± 4.4", () => {
    const r = combineScoresWithPrecision([
      { label: "Defensive Strength", score: 60, halfWidth: 5 },
      { label: "Business Quality", score: 70, halfWidth: 10 },
      { label: "Long-Term score", score: 80, halfWidth: 20 },
    ])!;

    expect(r.combined).toBe(62.9);
    expect(r.halfWidth).toBe(4.4);
    expect(r.excluded).toEqual([]);
  });

  test("byte-identity-absent: an interval-less LTS still stays OUT, named in excluded (the pre-K6 law)", () => {

    const r = combineScoresWithPrecision([
      { label: "Defensive Strength", score: 60, halfWidth: 5 },
      { label: "Business Quality", score: 70, halfWidth: 10 },
      { label: "Long-Term score", score: 80, halfWidth: null },
    ])!;
    expect(r.excluded).toEqual(["Long-Term score"]);
    expect(r.weights.map((w) => w.label)).toEqual(["Defensive Strength", "Business Quality"]);
    expect(r.note).toContain("EXCLUDED (no measured interval): Long-Term score");
  });
});

describe("Wave K6 — the ranker's scoreConfidence interval over the 7 pillars (hand-derived weight-share mapping)", () => {

  const mkCategories = (): CategoryPass[] => [
    { key: "profitability", letter: "H", title: "Profitability", passed: 8, failed: 2, testable: 10, passPct: 80, verdict: "8/10 pass", verdictKind: "good" },
    { key: "competitive-advantage", letter: "K", title: "Competitive Advantage", passed: 8, failed: 2, testable: 10, passPct: 80, verdict: "8/10 pass", verdictKind: "good" },
    { key: "growth", letter: "G", title: "Growth", passed: 6, failed: 4, testable: 10, passPct: 60, verdict: "6/10 pass", verdictKind: "good" },
    { key: "financial-strength", letter: "E", title: "Financial Strength", passed: 7, failed: 3, testable: 10, passPct: 70, verdict: "7/10 pass", verdictKind: "good" },
    { key: "valuation", letter: "L", title: "Valuation", passed: 5, failed: 5, testable: 10, passPct: 50, verdict: "5/10 pass", verdictKind: "warn" },
    { key: "margin-of-safety", letter: "M", title: "Margin of Safety", passed: 0, failed: 0, testable: 0, passPct: null, verdict: "not testable", verdictKind: "neutral" },
  ];
  const mkCoffeeCan = (): CoffeeCanResult => ({
    status: "INSUFFICIENT DATA",
    yearsTested: 0,
    yearsPassed: 0,
    yearsFailed: 0,
    yearsMissing: 0,
    strictYearByYear: true,
    revenueGrowthThresholdPct: 10,
    roceThresholdPct: 15,
    years: [],
    summary: "fixture",
    methodology: "fixture",
  });
  const mkGates = (): HardGateReport => ({ anyTriggered: false, triggeredCount: 0, gates: [], effect: "fixture — no gate triggered" });
  const mkInput = (reliability?: { stalenessMonths?: number | null; effectiveBreadthN?: number | null }) => ({
    facts: {
      financial: false,
      roceAvg10y: null,
      roicAvg10y: null,
      roeAvg10y: null,
      roaAvg10y: null,
      roePct: null,
      fcfPatAvg5y: null,
      ebitdaMarginRetention: null,
      debtToEquity: null,
      crarPct: null,
      nimAvg5y: null,
      revenueCagr5y: null,
      sharesCagr10y: null,
      pe: null,
    },
    categories: mkCategories(),
    gates: mkGates(),
    coffeeCan: mkCoffeeCan(),
    defensiveVerdict: "FAIL",
    mosBasePct: null,
    mosConservativePct: null,
    ...(reliability !== undefined ? { reliability } : {}),
  });

  test("the LTS itself: 4300/65 = 66.15… → 66 (the fixture's own hand-derivation)", () => {
    const r = buildRanker(mkInput(), DEFAULT_RULE_CONFIG);
    const scored: ScorePillar[] = r.pillars.filter((p) => p.pillarScore !== null);
    expect(scored.map((p) => p.key)).toEqual(["businessQuality", "growth", "financialStrength", "valuation"]);

    expect(r.longTermInvestmentScore).toBe(66);
  });

  test("fresh + no breadth: halfWidth = 3 + 45×(35/100) = 18.75 → 18.8 LOW, coverage 65%", () => {

    const r = buildRanker(mkInput({ stalenessMonths: 6, effectiveBreadthN: null }), DEFAULT_RULE_CONFIG);
    expect(r.confidence).toBeDefined();
    expect(r.confidence!.halfWidth).toBe(18.8);
    expect(r.confidence!.tier).toBe("LOW");
    expect(r.confidence!.coveragePct).toBe(65);

    expect(r.confidence!.factors.some((f) => f.includes("abstained"))).toBe(true);
  });

  test("stacked staleness (18 months): 3 + 15.75 + 4.5 = 23.25 → 23.3 LOW", () => {
    const r = buildRanker(mkInput({ stalenessMonths: 18, effectiveBreadthN: null }), DEFAULT_RULE_CONFIG);
    expect(r.confidence!.halfWidth).toBe(23.3);
    expect(r.confidence!.tier).toBe("LOW");
    expect(r.confidence!.factors.some((f) => f.includes("months old"))).toBe(true);
  });

  test("all 7 pillars scored → full coverage → the ±3 estimation floor, HIGH (hand-derived)", () => {

    const cats = mkCategories();
    cats.push(
      { key: "cash-flow", letter: "I", title: "Cash Flow", passed: 6, failed: 4, testable: 10, passPct: 60, verdict: "6/10 pass", verdictKind: "good" },
      { key: "management", letter: "J", title: "Management", passed: 6, failed: 4, testable: 10, passPct: 60, verdict: "6/10 pass", verdictKind: "good" },
    );
    const input = {
      ...mkInput({ stalenessMonths: 0 }),
      categories: cats,
      facts: {
        ...mkInput().facts,

        roceAvg10y: 20,
        roicAvg10y: 20,
      },
    };
    const r = buildRanker(input, DEFAULT_RULE_CONFIG);
    expect(r.pillars.every((p) => p.pillarScore !== null)).toBe(true);
    expect(r.confidence!.halfWidth).toBe(3);
    expect(r.confidence!.tier).toBe("HIGH");
    expect(r.confidence!.coveragePct).toBe(100);
  });

  test("byte-identity-absent: NO reliability threaded → NO confidence key at all (the pre-K6 payload, exactly)", () => {

    const r = buildRanker(mkInput(), DEFAULT_RULE_CONFIG);
    expect("confidence" in r).toBe(false);
    expect(r.confidence).toBeUndefined();

    const rNullLegs = buildRanker(mkInput({ stalenessMonths: null, effectiveBreadthN: null }), DEFAULT_RULE_CONFIG);
    expect(rNullLegs.confidence).toBeDefined();
    expect(rNullLegs.confidence!.halfWidth).toBe(18.8);
  });
});
