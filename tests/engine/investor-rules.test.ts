import { describe, expect, test } from "bun:test";
import { buildInvestorRulesSummary, consensusWeightsOf, masterEvidenceFactor, bayesianConsensusOf, calibrateConsensusPrior, effectiveIndependentMasters, CALIBRATION_MIN_PAIRS, CONSENSUS_BAYES_PRIOR_SCORE, CONSENSUS_BAYES_PRIOR_STRENGTH, type InvestorRulesInput, type InvestorScoreRow, type ConsensusPriorPair } from "../../src/lib/engine/investor-rules";
import { joelGreenblattRules } from "../../src/lib/engine/joel-greenblatt";
import { peterLynchRules } from "../../src/lib/engine/peter-lynch";
import { saurabhMukherjeaRules } from "../../src/lib/engine/saurabh-mukherjea";
import type { CoffeeCanResult } from "../../src/lib/engine/types";
import { makeFacts, fy } from "./fixtures";

function mukherjeaCcFixture(over: Partial<CoffeeCanResult> = {}): CoffeeCanResult {
  return {
    status: "SAURABH MUKHERJEA PASS",
    yearsTested: 11, yearsPassed: 11, yearsFailed: 0, yearsMissing: 0,
    strictYearByYear: true, revenueGrowthThresholdPct: 10, roceThresholdPct: 15,
    years: [
      { fiscalYear: "FY2015", year: 2015, revenueGrowthPct: 12, rocePct: 19, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2016", year: 2016, revenueGrowthPct: 13, rocePct: 20, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2017", year: 2017, revenueGrowthPct: 11, rocePct: 17, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2018", year: 2018, revenueGrowthPct: 14, rocePct: 21, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2019", year: 2019, revenueGrowthPct: 12, rocePct: 18, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2020", year: 2020, revenueGrowthPct: 13, rocePct: 19, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2021", year: 2021, revenueGrowthPct: 11, rocePct: 16, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2022", year: 2022, revenueGrowthPct: 12, rocePct: 20, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2023", year: 2023, revenueGrowthPct: 14, rocePct: 22, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2024", year: 2024, revenueGrowthPct: 13, rocePct: 18, growthPass: true, rocePass: true, overallPass: true },
      { fiscalYear: "FY2025", year: 2025, revenueGrowthPct: 12, rocePct: 17, growthPass: true, rocePass: true, overallPass: true },
    ] as CoffeeCanResult["years"],
    summary: "investor-rules synthetic twin-filter input (11/11 clean years)",
    methodology: "investor-rules fixture — a distinct value set from the engine test's ccResult",
    stats: {
      revenueCagr10y: 12.5, averageRoce: 18.8, medianRoce: 19, minimumRoce: 16,
      maximumRoce: 22, minimumRevenueGrowthPct: 11, returnMetricName: "ROCE",
    },
    ...over,
  };
}

function mukherjeaFactsFixture(): ReturnType<typeof makeFacts> {
  return makeFacts({
    marketCapCr: 5000, pe: 45, impliedGrowthPct: 24.5, debtCagr5y: 5, ebitdaCagr5yForDebtCheck: 12,
    revenueCagr5y: 12, revenueCagr10y: 14, debtToEquity: 0.3, cfoPatAvg3y: 0.9,
    otherIncomePctOfPbt: 8, exceptionalPctOfPbt: 2, promoterPledgeLatest: 0,
    relatedPartySharePct: 2, sharesCagr10y: 1, moatScore: 7, roceAvg10y: 18, rocePct: 20,
    fcfPatAvg5y: 0.8, dividendPayoutLatestPct: 40,
  });
}

function fullInput(over: Partial<InvestorRulesInput> = {}): InvestorRulesInput {
  return {
    lynch: peterLynchRules(makeFacts({
      epsCagr10y: 22, pe: 18, netDebtCr: -100, debtToEquity: 0.2, sectorMedianPe: 25,
      peVs5yPct: -8, inventoryGrowthExcessPp: -2, revenueGrowthConsistencyPct: 80, lossYears: 0,
      cfoPatAvg5y: 1.0, dividendYearsPaid: 11, dividendYearsTotal: 11, dividendPayoutAvgPct: 40,
      promoterHoldingFirst: 50, promoterHoldingLatest: 52, priceToTangibleBook: 3,
      earningsYieldPct: 5.5, dividendPayoutLatestPct: 40,

      pFcf: 13, quickRatio: 1.2, otherIncomePctOfPbt: 7, exceptionalPctOfPbt: 2,
      epsDeclineStreakYears: 0, epsCagr3y: 21, cfoToDebtYears: 1.2,
      workingCapitalCr: 220, roaAvg10y: 12, interestCoverage: 9, epsDepthRatio: 1.15,
    })),
    mukherjea: saurabhMukherjeaRules(mukherjeaFactsFixture(), mukherjeaCcFixture()),
    ...over,
  };
}

describe("buildInvestorRulesSummary — per-master separation", () => {
  test("two investor rows, each with its own score and approach", () => {
    const s = buildInvestorRulesSummary(fullInput());
    expect(s.rows.length).toBe(2);
    expect(s.rows.map((r) => r.id)).toEqual(["coffee-can", "peter-lynch"]);
    for (const r of s.rows) {
      expect(r.investor.length).toBeGreaterThan(3);
      expect(r.approach.length).toBeGreaterThan(10);
      expect(r.verdict.length).toBeGreaterThan(3);
    }
  });

  test("v2.7.0: the Greenblatt Magic Formula row joins as the third Long-term master (the 2026-12-02 owner order)", () => {
    const greenblatt = joelGreenblattRules(
      makeFacts({
        marketCapCr: 850,
        latest: fy({ ebit: 90, totalDebt: 100, cash: 50, currentAssets: 80, currentLiabilities: 30, fixedAssets: 180 }),
      }),
      { gsec10yPct: 7 },
    );
    const s = buildInvestorRulesSummary(fullInput({ greenblatt }));
    expect(s.rows.map((r) => r.id)).toEqual(["coffee-can", "peter-lynch", "greenblatt-magic"]);
    expect(s.rows.find((r) => r.id === "greenblatt-magic")?.investor).toBe("Joel Greenblatt");
    expect(s.investorsScored).toBeGreaterThanOrEqual(2);
    expect(s.why).toContain("masters");
  });

  test("v2.7.0: an EXCLUDED Greenblatt (financial) still shows the row but abstains from the consensus", () => {
    const excluded = joelGreenblattRules(makeFacts({ financial: true }));
    expect(excluded.score).toBeNull();
    const s = buildInvestorRulesSummary(fullInput({ greenblatt: excluded }));
    expect(s.rows.length).toBe(3);
    expect(s.investorsScored).toBeLessThan(3);
    expect(s.rows.find((r) => r.id === "greenblatt-magic")?.score).toBeNull();
  });

  test("v4.23.0: the coffee-can row is Mukherjea's full rules engine (relabelled honestly)", () => {
    const s = buildInvestorRulesSummary(fullInput());
    const cc = s.rows.find((r) => r.id === "coffee-can")!;
    expect(cc.investor).toBe("Saurabh Mukherjea");
    expect(cc.score).not.toBeNull();

    const engineResult = fullInput().mukherjea!;
    expect(cc.score).toBe(engineResult.score);
    expect(cc.rulesMeasured).toBe(engineResult.applicable);
    expect(cc.rulesPassed).toBe(engineResult.passed);
    expect(cc.verdict).toBe(engineResult.verdict);

    const failEngine = saurabhMukherjeaRules(mukherjeaFactsFixture(), mukherjeaCcFixture({ status: "FAIL", yearsPassed: 4, yearsFailed: 6 }));
    const fail = buildInvestorRulesSummary(fullInput({ mukherjea: failEngine }));
    const failRow = fail.rows.find((r) => r.id === "coffee-can")!;
    expect(failRow.score).toBe(failEngine.score);
    expect(failRow.verdict).toBe(failEngine.verdict);
    expect(failEngine.checks.find((c) => c.id === "LT-02")!.pass).toBe(false);
  });

  test("the lynch row carries the engine verdict", () => {
    const s = buildInvestorRulesSummary(fullInput());
    expect(s.rows.find((r) => r.id === "peter-lynch")!.verdict).toContain("LYNCH");
  });
});

describe("buildInvestorRulesSummary — combined consensus (v4.26.0 10-d, E2: evidence-weighted)", () => {
  test("REGRESSION GUARD: the 2-master consensus clamps to an exact 50/50 split ⇒ the plain equal-weight mean (the pre-10-d consensus)", () => {
    const s = buildInvestorRulesSummary(fullInput());
    expect(s.investorsScored).toBe(2);

    const scored = s.rows.filter((r) => r.score !== null);
    const rawUnrounded = scored.reduce((t, r) => t + (r.score ?? 0), 0) / scored.length;

    expect(s.combinedScoreRaw).toBe(Math.round(rawUnrounded));
    expect(s.combinedScore).toBe(Math.round(0.5 * rawUnrounded + 0.5 * 50));
    expect(s.why).toContain("Equal-weight raw consensus");
    expect(s.consensusWeights).toHaveLength(2);
    for (const w of s.consensusWeights!) {
      expect(w.sharePct).toBe(50);
    }
    expect(s.consensusWeights![0].weight).toBe(s.consensusWeights![1].weight);
  });

  test("the weights are exposed: the 2-master clamp degrades to 50/50 regardless of rules measured (the best feasible split)", () => {
    const s = buildInvestorRulesSummary(fullInput());
    expect(s.investorsScored).toBe(2);

    expect(s.consensusWeights).toHaveLength(2);
    const byId = new Map(s.consensusWeights!.map((w) => [w.id, w]));
    expect(byId.get("peter-lynch")!.applicableRules).toBe(19);
    expect(byId.get("coffee-can")!.applicableRules).toBe(10);
    expect(byId.get("peter-lynch")!.weight).toBe(0.96);
    expect(byId.get("coffee-can")!.weight).toBe(0.96);

    for (const w of s.consensusWeights!) {
      expect(w.sharePct).toBe(50);
    }
    expect(s.why).toContain("Equal-weight raw consensus");
    expect(s.why).toContain("2 scored masters");
  });

  test("abstaining masters never enter the weights (the consensus re-weights over who scored)", () => {
    const withoutLynch = buildInvestorRulesSummary(fullInput({
      lynch: peterLynchRules(makeFacts({ yearsCount: 0 })),
    }));
    expect(withoutLynch.rows.find((r) => r.id === "peter-lynch")!.score).toBeNull();
    expect(withoutLynch.investorsScored).toBe(1);
    expect(withoutLynch.consensusWeights).toBeNull();
    expect(withoutLynch.combinedScore).toBeNull();
    expect(withoutLynch.why).toContain("withheld");
  });

  test("fewer than 2 scored masters → combined withheld AND weights withheld", () => {
    const s = buildInvestorRulesSummary({
      lynch: peterLynchRules(makeFacts({ yearsCount: 0 })),
      mukherjea: saurabhMukherjeaRules(makeFacts({ yearsCount: 0 }), null),
    });
    expect(s.combinedScore).toBeNull();
    expect(s.consensusWeights).toBeNull();
    expect(s.combinedVerdict).toContain("CONSENSUS UNAVAILABLE");
    expect(s.combinedKind).toBe("neutral");
  });

  test("consensus verdict bands: ≥ 70 good, 50–69 warn, < 50 bad", () => {
    const strong = buildInvestorRulesSummary(fullInput({
      lynch: peterLynchRules(makeFacts({ epsCagr10y: 22, pe: 12, netDebtCr: -100, debtToEquity: 0.1, sectorMedianPe: 25, peVs5yPct: -10, inventoryGrowthExcessPp: -2, revenueGrowthConsistencyPct: 90, lossYears: 0, cfoPatAvg5y: 1.05, dividendYearsPaid: 11, dividendYearsTotal: 11, dividendPayoutAvgPct: 30, promoterHoldingFirst: 50, promoterHoldingLatest: 53, priceToTangibleBook: 2, earningsYieldPct: 8, dividendPayoutLatestPct: 30 })),
    }));
    expect(strong.combinedKind).toBe("good");
    expect(strong.combinedScore!).toBeGreaterThanOrEqual(70);
  });

  test("disclaimer explains the honest separation (the evidence-weighted + Bayesian wording)", () => {
    const s = buildInvestorRulesSummary(fullInput());
    expect(s.disclaimer).toContain("never lower a score");
    expect(s.disclaimer).toContain("Bayesian-shrunk, evidence-weighted consensus");

    expect(s.why).toContain("Equal-weight raw consensus");
    expect(s.why).toContain(`→ Bayesian ${s.combinedScore}/100`);
  });
});

describe("consensusWeightsOf + masterEvidenceFactor — the E2 weight machinery", () => {
  const row = (id: string, investor: string, score: number, rulesMeasured: number): InvestorScoreRow =>
    ({ id, investor, approach: "fixture", score, verdict: "fixture", verdictKind: "good", rulesMeasured, rulesPassed: Math.floor(rulesMeasured / 2) });

  test("the base weight ladder: 0 rules → 0.5, 12+ rules → 1.0 (0.5 + 0.5×rules/12 between)", () => {
    const w = consensusWeightsOf([row("a", "A", 80, 0), row("b", "B", 40, 6), row("c", "C", 60, 12), row("d", "D", 50, 40)]);
    expect(w.unrounded).toEqual([0.5, 0.75, 1, 1]);
    expect(w.rows.map((r) => r.weight)).toEqual([0.5, 0.75, 1, 1]);

    const shareSum = w.rows.reduce((t, r) => t + r.sharePct, 0);
    expect(Math.abs(shareSum - 100)).toBeLessThan(0.5);
  });

  test("the weighted mean, hand-computed: (80×1 + 40×1 + 30×0.5) / 2.5 = 54 (the plain mean would be 50)", () => {
    const w = consensusWeightsOf([row("a", "A", 80, 12), row("b", "B", 40, 12), row("c", "C", 30, 0)]);
    const total = w.unrounded.reduce((s, x) => s + x, 0);
    const weighted = Math.round(
      [80, 40, 30].reduce((s, v, i) => s + v * w.unrounded[i], 0) / total,
    );
    expect(weighted).toBe(54);
    expect((80 + 40 + 30) / 3).toBe(50);
  });

  test("the 40% clamp: a thick master at 50% share is capped to 40% and the others rescaled proportionally", () => {

    const w = consensusWeightsOf([row("a", "A", 80, 12), row("b", "B", 40, 0), row("c", "C", 60, 0)]);
    expect(w.unrounded).toEqual([0.8, 0.6, 0.6]);
    expect(w.rows[0].sharePct).toBe(40);
    expect(w.rows[1].sharePct).toBe(30);
    expect(w.rows[2].sharePct).toBe(30);

    const total = w.unrounded.reduce((s, x) => s + x, 0);
    expect(Math.round([80, 40, 60].reduce((s, v, i) => s + v * w.unrounded[i], 0) / total)).toBe(62);
  });

  test("with exactly 2 scored masters the clamp degrades to 50/50 (the best feasible split)", () => {
    const w = consensusWeightsOf([row("a", "A", 80, 12), row("b", "B", 40, 0)]);
    expect(w.unrounded).toEqual([0.75, 0.75]);
    expect(w.rows.every((r) => r.sharePct === 50)).toBe(true);
  });

  test("masterEvidenceFactor: absent → 1 · a coin → 1 · full-effect and clamp boundaries hand-computed", () => {
    expect(masterEvidenceFactor(undefined)).toBe(1);
    expect(masterEvidenceFactor(null)).toBe(1);
    expect(masterEvidenceFactor({})).toBe(1);
    expect(masterEvidenceFactor({ hitRate: 0.5, n: 100 })).toBe(1);
    expect(masterEvidenceFactor({ hitRate: 0.8, n: 40 })).toBe(1.5);
    expect(masterEvidenceFactor({ hitRate: 0.8, n: 10 })).toBe(1.3);
    expect(masterEvidenceFactor({ hitRate: 0.8, n: 0 })).toBe(1);
    expect(masterEvidenceFactor({ hitRate: 0.2, n: 40 })).toBe(0.5);
    expect(masterEvidenceFactor({ hitRate: 0.2, n: 10 })).toBe(0.7);
  });

  test("the learned evidence factor multiplies a master's weight (and the 40% clamp still holds)", () => {

    const w = consensusWeightsOf(
      [row("a", "A", 80, 12), row("b", "B", 40, 12), row("c", "C", 60, 12)],
      { a: { hitRate: 0.8, n: 40 } },
    );

    w.unrounded.forEach((x, i) => expect(x).toBeCloseTo([1.4, 1.05, 1.05][i], 9));
    expect(w.rows.map((r) => r.weight)).toEqual([1.4, 1.05, 1.05]);
    expect(w.rows[0].sharePct).toBe(40);

    const total = w.unrounded.reduce((s, x) => s + x, 0);
    expect(Math.round([80, 40, 60].reduce((s, v, i) => s + v * w.unrounded[i], 0) / total)).toBe(62);
  });

  test("a POOR learned record lowers a master's weight (0.5 floor) — the ledger can demote, not only promote", () => {
    const w = consensusWeightsOf(
      [row("a", "A", 80, 12), row("b", "B", 40, 12), row("c", "C", 60, 12)],
      { a: { hitRate: 0.2, n: 40 } },
    );

    w.unrounded.forEach((x, i) => expect(x).toBeCloseTo([0.5, 1, 1][i], 9));
    expect(w.rows[0].sharePct).toBe(20);
  });

  test("the evidence map flows through buildInvestorRulesSummary (row id keyed)", () => {
    const base = buildInvestorRulesSummary(fullInput());
    const learned = buildInvestorRulesSummary(fullInput({ masterEvidence: { "peter-lynch": { hitRate: 0.8, n: 40 } } }));
    const baseW = base.consensusWeights!.find((w) => w.id === "peter-lynch")!;
    const learnedW = learned.consensusWeights!.find((w) => w.id === "peter-lynch")!;
    expect(baseW.weight).toBe(0.96);
    expect(learnedW.weight).toBe(1.21);
    expect(learnedW.sharePct).toBeLessThanOrEqual(50);

    const ignored = buildInvestorRulesSummary(fullInput({ masterEvidence: { "nobody": { hitRate: 1, n: 99 } } }));
    expect(ignored.combinedScore).toBe(base.combinedScore);
  });
});

describe("bayesianConsensusOf (A2) — w = n/(n+2) toward the neutral 50, hand-computed", () => {
  test("the documented constants: prior 50, priorStrength 2", () => {
    expect(CONSENSUS_BAYES_PRIOR_SCORE).toBe(50);
    expect(CONSENSUS_BAYES_PRIOR_STRENGTH).toBe(2);
  });

  test("raw 80 with 2 masters → 65 (halfway: w = 2/4); with 5 masters → 71.4 (w = 5/7)", () => {
    expect(bayesianConsensusOf(80, 2)).toBe(65);
    expect(bayesianConsensusOf(80, 5)).toBeCloseTo(500 / 7, 10);
  });

  test("n = 0 → exactly the neutral prior (no crowd, no opinion)", () => {
    expect(bayesianConsensusOf(80, 0)).toBe(50);
  });

  test("a raw score AT the prior is a fixed point (nothing to shrink)", () => {
    expect(bayesianConsensusOf(50, 5)).toBe(50);
  });

  test("the pull is symmetric: 20 and 80 shrink to mirror images around 50", () => {
    expect(bayesianConsensusOf(20, 4)).toBe(30);
    expect(bayesianConsensusOf(80, 4)).toBe(70);
  });

  test("guards: non-finite inputs → null (never a fabricated consensus)", () => {
    expect(bayesianConsensusOf(NaN, 5)).toBeNull();
    expect(bayesianConsensusOf(80, NaN)).toBeNull();
    expect(bayesianConsensusOf(Infinity, 5)).toBeNull();
  });

  test("an extreme single-direction crowd still cannot cross the prior (positive-part honesty)", () => {

    expect(bayesianConsensusOf(100, 2)).toBe(75);
    expect(bayesianConsensusOf(0, 2)).toBe(25);
  });
});

describe("investor-rules · consensusWeightsOf precision layer (C12 wiring)", () => {

  const row = (id: string, rules: number): InvestorScoreRow => ({
    id,
    investor: id,
    approach: "fixture",
    score: 70,
    verdict: "v",
    verdictKind: "good",
    rulesMeasured: rules,
    rulesPassed: rules,
  });

  test("byte-compat: hit-rate evidence alone does NOT engage the precision layer (hand-derived [1.1, 1.1])", () => {

    const withHitRates = consensusWeightsOf([row("a", 12), row("b", 12)], {
      a: { hitRate: 0.6, n: 20 },
      b: { hitRate: 0.5, n: 20 },
    });
    expect(withHitRates.precisionWeighted).toBe(false);
    expect(withHitRates.unrounded[0]).toBeCloseTo(1.1, 10);
    expect(withHitRates.unrounded[1]).toBeCloseTo(1.1, 10);

    const stripped = consensusWeightsOf([row("a", 12), row("b", 12)], {
      a: { hitRate: 0.6, n: 20 },
      b: { hitRate: 0.5, n: 20 },
    });
    expect(stripped.unrounded).toEqual(withHitRates.unrounded);
  });

  test("engaged with 3 masters: scoreVariance [4, 1, null] → pre-clamp [0.5, 2.0, 1.0] survive the 40% cap", () => {

    const res = consensusWeightsOf([row("a", 12), row("b", 12), row("c", 12)], {
      a: { scoreVariance: 4 },
      b: { scoreVariance: 1 },
      c: {},
    });
    expect(res.precisionWeighted).toBe(true);
    expect(res.unrounded[0]).toBeCloseTo(0.7, 10);
    expect(res.unrounded[1]).toBeCloseTo(1.4, 10);
    expect(res.unrounded[2]).toBeCloseTo(1.4, 10);
    expect(res.unrounded[1] / res.unrounded[0]).toBeCloseTo(2, 10);
  });

  test("a single measured scoreVariance does not engage (nothing to be relative to)", () => {
    const res = consensusWeightsOf([row("a", 12), row("b", 12)], {
      a: { hitRate: 0.5, n: 20, scoreVariance: 4 },
    });
    expect(res.precisionWeighted).toBe(false);
  });
});

describe("T5.2 — calibrateConsensusPrior (the learned prior, grid-fitted)", () => {
  test("the honesty gate is 100 pairs — fewer (or empty/junk) → null, the hand-set 50/2 stands", () => {
    expect(CALIBRATION_MIN_PAIRS).toBe(100);
    const ninetyNine: ConsensusPriorPair[] = Array.from({ length: 99 }, (_, i) => ({
      consensus: 30 + (i % 41),
      realizedOutcome: 50,
      mastersScored: 8,
    }));
    expect(calibrateConsensusPrior(ninetyNine)).toBeNull();
    expect(calibrateConsensusPrior([])).toBeNull();

    const mixed: ConsensusPriorPair[] = [
      ...Array.from({ length: 100 }, (_, i) => ({ consensus: 40 + (i % 21), realizedOutcome: 50, mastersScored: 8 })),
      { consensus: NaN, realizedOutcome: 50 } as unknown as ConsensusPriorPair,
      null as unknown as ConsensusPriorPair,
    ];
    expect(calibrateConsensusPrior(mixed)).not.toBeNull();
  });

  test("exact-fittable sample: outcomes generated at prior 45, strength 2 (n=8) → the fit recovers (45, 2) with zero MSE, deterministically", () => {
    const pairs: ConsensusPriorPair[] = [];
    for (let i = 0; i < 120; i++) {
      const c = 30 + (i % 41);
      const w = 8 / (8 + 2);
      pairs.push({ consensus: c, realizedOutcome: w * c + (1 - w) * 45, mastersScored: 8 });
    }
    const fit = calibrateConsensusPrior(pairs);
    expect(fit).not.toBeNull();
    expect(fit!.priorScore).toBe(45);
    expect(fit!.priorStrength).toBe(2);
    expect(fit!.nUsed).toBe(120);

    expect(calibrateConsensusPrior(pairs)).toEqual(fit);
  });

  test("a consensus that systematically overstates → the fit pulls the prior DOWN (the grid stays inside its honest [40, 60] rail)", () => {

    const pairs: ConsensusPriorPair[] = Array.from({ length: 150 }, (_, i) => {
      const c = 35 + (i % 31);
      return { consensus: c, realizedOutcome: c - 12, mastersScored: 4 };
    });
    const fit = calibrateConsensusPrior(pairs);
    expect(fit).not.toBeNull();
    expect(fit!.priorScore).toBeLessThan(50);
    expect(fit!.priorScore).toBeGreaterThanOrEqual(40);
    expect(fit!.priorStrength).toBeGreaterThanOrEqual(1);
    expect(fit!.priorStrength).toBeLessThanOrEqual(8);
  });
});

describe("T5.4 — effectiveIndependentMasters (overlap-deflated vote count)", () => {
  test("3 equal masters, pairwise ρ=0.5 → n_eff = 9/6 = 1.5 (hand-derived: Σw²=9, Σwᵢwⱼρ = 3·1 + 6·0.5 = 6)", () => {
    const r = effectiveIndependentMasters([1, 1, 1], [
      [1, 0.5, 0.5],
      [0.5, 1, 0.5],
      [0.5, 0.5, 1],
    ]);
    expect(r).toBe(1.5);
  });

  test("independent votes (ρ=0) → n_eff = the headcount", () => {
    const r = effectiveIndependentMasters([1, 1, 1, 1], [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ]);
    expect(r).toBe(4);
  });

  test("the diagonal is overridden, never trusted: caller-passed garbage diagonal still behaves as ρᵢᵢ=1", () => {
    const bad = [
      [9, 0.5, 0.5],
      [0.5, -3, 0.5],
      [0.5, 0.5, 42],
    ];
    expect(effectiveIndependentMasters([1, 1, 1], bad)).toBe(1.5);
  });

  test("weight concentration deflates too: one dominant master ≈ fewer effective votes (ρ=0, weights [10,1,1] → 144/102)", () => {
    const r = effectiveIndependentMasters([10, 1, 1], [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(r).toBeCloseTo(144 / 102, 10);
  });

  test("degenerate inputs → null, never a fabricated count (empty, negative weight, non-square, non-finite cell, dead denominator)", () => {
    expect(effectiveIndependentMasters([], [])).toBeNull();
    expect(effectiveIndependentMasters([1, -1, 1], [[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toBeNull();

    expect(effectiveIndependentMasters([1, 1], [[1], [1]])).toBeNull();

    expect(effectiveIndependentMasters([1, 1], [[1, 0], [0]])).toBeNull();

    expect(effectiveIndependentMasters([1, 1], [[1, Infinity], [Infinity, 1]])).toBeNull();

    expect(effectiveIndependentMasters([1, 1], [[1, -1], [-1, 1]])).toBeNull();

    const r = effectiveIndependentMasters([1, 1], [[1, 0.95], [0.95, 1]]);
    expect(r).not.toBeNull();
    expect(r!).toBeGreaterThanOrEqual(1);
  });
});
