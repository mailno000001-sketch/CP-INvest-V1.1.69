import { describe, expect, test } from "bun:test";
import { buildStockCard } from "../../src/lib/engine/final-card";
import { buildOrderBookAnalysis } from "../../src/lib/engine/orders";
import type {
  StockDetail,
  StockCard,
  CoffeeCanResult,
  ScoreResult,
  RuleReport,
  RuleReportSummary,
  CategoryPass,
  RankerResult,
  RankerWeights,
  MarginOfSafetyAssessment,
  ValuationStageAssessment,
  GrowthPotentialResult,
  PriceScenarios,
  ScenarioPoint,
  FinalReport,
  HardGate,
  HardGateReport,
  HardGateKey,
} from "../../src/lib/engine/types";
import { compounder, compounderProfile, profile, approx, redFlags } from "./fixtures";

function orderRecord(over: { announcedOn?: string; orderValueCr?: number } = {}) {
  return {
    id: "o1",
    announcedOn: over.announcedOn ?? "2024-06-01",
    orderValueCr: over.orderValueCr ?? 60,
    customer: "Ministry of Defence",
    customerType: "government",
    orderType: "supply",
    executionMonths: 12,
    expectedCompletion: null,
    source: "exchange filing",
    sourceRef: null,
    note: null,
    flaggedEstimate: false,
  };
}

function obYear(year: number, orderBookCr: number) {
  return { year, fiscalYear: `FY${year}`, orderBookCr, orderIntakeCr: null, source: "AR" };
}

function cc(over: Partial<CoffeeCanResult> = {}): CoffeeCanResult {
  return {
    status: "NEAR PASS",
    yearsTested: 10,
    yearsPassed: 8,
    yearsFailed: 2,
    yearsMissing: 0,
    strictYearByYear: true,
    revenueGrowthThresholdPct: 10,
    roceThresholdPct: 15,
    years: [],
    summary: "test",
    methodology: "test",
    ...over,
  };
}

function score(total: number): ScoreResult {
  return { total, grade: "Good", summary: "s", components: [], missingData: [] };
}

const GATE_KEYS: HardGateKey[] = [
  "severe-accounting-warning",
  "unsustainable-debt",
  "persistent-negative-cash-flow",
  "major-governance-warning",
  "severe-earnings-deterioration",
];

function gates(triggered: HardGateKey[] = []): HardGateReport {
  const gs: HardGate[] = GATE_KEYS.map((key, i) => ({
    key,
    name: `Gate ${i}`,
    formula: "f",
    evidence: [],
    triggered: triggered.includes(key),
    why: "w",
  }));
  return { anyTriggered: triggered.length > 0, triggeredCount: triggered.length, gates: gs, effect: "e" };
}

function weights(): RankerWeights {
  return { businessQuality: 25, growth: 15, roceRoic: 15, financialStrength: 10, cashFlow: 10, management: 10, valuation: 15 };
}

function ranker(over: Partial<RankerResult> = {}): RankerResult {
  return {
    mode: "RANKING MODE",
    strictModesPassed: ["STRICT DEFENSIVE", "QUALITY COMPOUNDER"],
    longTermInvestmentScore: 72,
    ruleModeScorePct: 64,
    pillars: [],
    gates: gates(),
    categoryPasses: [],
    gated: false,
    summary: "s",
    weightsUsed: weights(),
    ...over,
  };
}

function mos(over: Partial<MarginOfSafetyAssessment> = {}): MarginOfSafetyAssessment {
  return {
    conservativePerShare: 80,
    basePerShare: 100,
    bullPerShare: 130,
    earningsPowerPerShare: 110,
    price: 90,
    mosConservativePct: -11,
    mosBasePct: 11,
    mosBullPct: 44,
    uncertaintyHigh: false,
    uncertaintyWhy: "w",
    verdict: "Fair margin of safety",
    why: "w",
    ...over,
  };
}

function stageAssessment(over: Partial<ValuationStageAssessment> = {}): ValuationStageAssessment {
  return {
    stage: "CHEAP",
    netVote: 2,
    maxVote: 8,
    methodsAvailable: 6,
    methodsTotal: 8,
    disagreement: false,
    disagreementWhy: "w",
    evidence: [],
    why: "Multi-method vote leans cheap.",
    ladder: "l",
    ...over,
  };
}

function gp(over: Partial<GrowthPotentialResult> = {}): GrowthPotentialResult {
  return {
    total: 70,
    max: 100,
    grade: "Strong",
    summary: "Measured drivers are solid. Sector tailwind is strong.",
    factors: [],
    unavailableFactors: [],
    note: "n",
    ...over,
  };
}

function pt(label: "Bear" | "Base" | "Bull", price: number | null): ScenarioPoint {
  return { label, price, changePct: null, assumedEps: null, assumedPe: null, epsGrowthPct: null, formulaNote: "note" };
}

function scenarios(over: Partial<PriceScenarios> = {}): PriceScenarios {
  return {
    currentPrice: 100,
    currentEps: 10,
    label: "MODEL SCENARIO — NOT A PREDICTION",
    disclaimer: "d",
    refusal: null,
    basis: "delivered 5Y EPS CAGR",
    defaults: { epsGrowthPct: 10, peBear: 15, peBase: 20, peBull: 25 },
    threeMonth: { horizon: "3-MONTH", points: [pt("Bear", 90), pt("Base", 100), pt("Bull", 120)] },
    sixMonth: { horizon: "6-MONTH", points: [pt("Bear", 80), pt("Base", 105), pt("Bull", 130)] },
    w52: { high: 120, low: 80, positionPct: 50 },
    ...over,
  };
}

function cat(key: string, passPct: number | null): CategoryPass {
  return { key, letter: "A", title: key, passed: passPct ?? 0, failed: 0, testable: 10, passPct, verdict: "v", verdictKind: "good" };
}

function ruleSummary(over: Partial<RuleReportSummary> = {}): RuleReportSummary {
  return {
    totalRules: 60,
    passed: 40,
    failed: 10,
    notApplicable: 5,
    dataUnavailable: 5,
    coffeeCan: "NEAR PASS",
    compounderProfile: "COMPOUNDER PROFILE",
    financialStrength: "STRONG",
    earningsQuality: "HIGH",
    categories: [cat("financial-strength", 90), cat("earnings-quality", 70), cat("cash-flow", 50)],
    management: "STRONG",
    competitiveAdvantage: "WIDE",
    cashFlow: "STRONG",
    marginOfSafety: "NONE",
    risk: "LOW",
    sectorEngine: null,
    banner: "b",
    ...over,
  };
}

function ruleReport(over: Partial<RuleReportSummary> = {}): RuleReport {
  return { version: "2.1.0", determinismNote: "d", groups: [], summary: ruleSummary(over), configUsed: {} };
}

function finalReport(thesis: string): FinalReport {
  return {
    businessQuality: 75,
    financialQuality: 70,
    growthQuality: 60,
    management: 65,
    coffeeCanScore: 80,
    defensiveStrengthScore: 55,
    compounderScore: 68,
    valuationVerdict: "Fair",
    marginOfSafetyPct: 11,
    majorRisks: ["risk one"],
    thesis,
    thesisBreakers: ["breaker one"],
    classification: "Quality Compounder",
    classificationWhy: "why",
    disclaimer: "d",
  };
}

function cardDetail(over: Partial<StockDetail> = {}): StockDetail {
  const base: StockDetail = {
    profile: compounderProfile(),
    financials: [],
    computed: [],
    dataCoverage: {
      yearsWithStatements: 0,
      firstFy: null,
      lastFy: null,
      firstYear: null,
      lastYear: null,
      label: "No statements yet",
      note: "test fixture",
      shortHistory: false,
    },
    growth: { profitableYears: 0, totalYears: 0, notes: [] },

    factorScores: [],
    pead: null,

    lynchRules: { investor: "Peter Lynch", score: null, verdict: "LYNCH VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 43, category: "UNCLASSIFIED (insufficient growth data)", why: "fixture" },
    investorRules: { rows: [], combinedScore: null, combinedScoreRaw: null, combinedVerdict: "CONSENSUS UNAVAILABLE (too few scored masters)", combinedKind: "neutral", investorsScored: 0, consensusWeights: null, precisionWeighted: false, consensusPrior: null, effectiveMasters: null, consensusBootstrap: null, why: "fixture", disclaimer: "fixture" },

    mukherjeaRules: { investor: "Saurabh Mukherjea", score: null, verdict: "MUKHERJEA VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 12, coffeeCan: null, maxEntryPe: null, why: "fixture" },
    greenblattRules: { investor: "Joel Greenblatt", score: null, verdict: "GREENBLATT VERDICT: INSUFFICIENT DATA", verdictKind: "neutral", checks: [], principles: [], applicable: 0, passed: 0, dataGap: 8, excluded: false, earningsYieldPct: null, returnOnCapitalPct: null, why: "fixture" },
    coffeeCan: cc(),
    intelligentInvestor: score(60),
    businessQuality: score(75),
    redFlags: redFlags(),
    valuation: { multiples: [], method: "test", assumptions: [], industryNotes: "test", verdict: "Cannot assess", why: "test" },
    management: { dividendYears: 0, notes: [] },
  };
  return { ...base, ...over };
}

const joined = (lines: string[]) => lines.join(" \n ");

describe("buildStockCard — minimal detail (no computed panels)", () => {
  const card = buildStockCard(cardDetail());

  test("identity fields trace to the profile", () => {
    expect(card.ticker).toBe("CMPND");
    expect(card.name).toBe("Compounder Industries Ltd");
    expect(card.sector).toBe("Information Technology");
    expect(card.industry).toBe("IT Services");
    expect(card.price).toBe(500);
    expect(card.marketCapCr).toBe(5000);
  });

  test("the defensive verdict defaults to DATA GAP with the itemised-gaps wording", () => {
    const gap = buildStockCard(cardDetail({ intelligentInvestor: undefined }));
    expect(gap.defensive).toBe("DATA GAP");
    expect(gap.defensiveWhy).toContain("Insufficient data to compute the Defensive Strength score");
    expect(gap.defensiveWhy).toContain("never guessed");
  });

  test("Saurabh Mukherjea status, why and the failure side are both present", () => {
    expect(card.coffeeCan).toBe("NEAR PASS");
    expect(card.coffeeCanWhy).toBe("Year-by-year test: 8/10 years passed (10% revenue growth AND 15% ROCE per year).");
    expect(joined(card.whyQualifies)).toContain("Saurabh Mukherjea: NEAR PASS — 8/10 years passed");
    expect(joined(card.whyItMayFail)).toContain("Saurabh Mukherjea misses 2 of 10 tested years");
  });

  test("scores and valuation fall back to honest nulls, never zeros", () => {
    expect(card.financialQuality).toBeNull();
    expect(card.growthPotential).toBeNull();
    expect(card.orderBookCr).toBeNull();
    expect(card.obToRevenuePct).toBeNull();
    expect(card.marginOfSafetyPct).toBeNull();
    expect(card.valuation).toBe("CANNOT ASSESS");
    expect(card.valuationWhy).toBe("Valuation stage not computed.");
    expect(card.threeMonth).toBeNull();
    expect(card.sixMonth).toBeNull();
  });

  test("thesis falls back to the honest 'no composite thesis' line", () => {
    expect(card.thesis).toContain("no composite thesis computed");
  });

  test("strict modes empty, major risks fall back to riskNotes, disclaimer present", () => {
    expect(card.strictModes).toEqual([]);
    expect(card.majorRisks).toEqual(["Synthetic fixture company"]);
    expect(card.disclaimer).toContain("not a recommendation");
    expect(card.disclaimer).toContain("not predictions");
  });

  test("the minimal card's iiScore 60 reads NEAR PASS honestly", () => {
    expect(card.defensive).toBe("NEAR PASS");
    expect(card.defensiveWhy).toContain("Defensive Strength criteria met");
    expect(joined(card.whyQualifies)).toContain("Defensive Strength engine: NEAR PASS");
  });

  test("business quality passes through; the card never says BUY or SELL", () => {
    expect(card.businessQuality).toBe(75);
    expect(JSON.stringify(card)).not.toMatch(/BUY|SELL/);
  });
});

describe("buildStockCard — whyQualifies / whyItMayFail", () => {
  test("Defensive PASS and NEAR PASS qualify; FAIL is listed on the failure side", () => {
    const pass = buildStockCard(cardDetail({ intelligentInvestor: score(80) }));
    expect(joined(pass.whyQualifies)).toContain("Defensive Strength engine: PASS");
    expect(pass.defensiveWhy).toContain("Defensive Strength criteria met");
    const near = buildStockCard(cardDetail({ intelligentInvestor: score(60) }));
    expect(joined(near.whyQualifies)).toContain("Defensive Strength engine: NEAR PASS — the 0–100 defensive score sits in the 55–69 band");
    const fail = buildStockCard(cardDetail({ intelligentInvestor: score(40) }));
    expect(joined(fail.whyItMayFail)).toContain("Defensive Strength engine: FAIL");
    expect(fail.defensiveWhy).toContain("below the defensive bar");
  });

  test("Saurabh Mukherjea PASS / FAIL / INSUFFICIENT DATA wording", () => {
    const pass = buildStockCard(cardDetail({ coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10, yearsTested: 10, yearsFailed: 0 }) }));
    expect(joined(pass.whyQualifies)).toContain("Saurabh Mukherjea: 10/10 years cleared the 10% growth + 15% ROCE bar");
    expect(joined(pass.whyItMayFail)).not.toContain("Saurabh Mukherjea");
    const fail = buildStockCard(cardDetail({ coffeeCan: cc({ status: "FAIL", yearsPassed: 4, yearsFailed: 6 }) }));
    expect(joined(fail.whyItMayFail)).toContain("Saurabh Mukherjea: 4/10 years passed — fails the year-by-year consistency test");
    const short = buildStockCard(cardDetail({ coffeeCan: cc({ status: "INSUFFICIENT DATA", yearsTested: 2, yearsPassed: 1, yearsFailed: 1, yearsMissing: 0 }) }));
    expect(joined(short.whyItMayFail)).toContain("Saurabh Mukherjea: INSUFFICIENT DATA — only 2 testable year(s)");
  });

  test("strict modes qualify one line each; triggered hard gates always appear on the failure side", () => {
    const card = buildStockCard(cardDetail({ ranker: ranker() }));
    expect(card.strictModes).toEqual(["STRICT DEFENSIVE", "QUALITY COMPOUNDER"]);
    expect(card.whyQualifies.filter((l) => l.includes("Satisfies the")).length).toBe(2);
    const gated = buildStockCard(cardDetail({ ranker: ranker({ gates: gates(["unsustainable-debt"]) }) }));
    expect(joined(gated.whyItMayFail)).toContain("HARD GATES TRIGGERED: Gate 1");
    expect(joined(gated.whyItMayFail)).toContain("outrank every score");
  });

  test("margin of safety signs route to the two sides; null appears on neither", () => {
    const pos = buildStockCard(cardDetail({ marginOfSafety: mos({ mosBasePct: 25.4 }) }));
    expect(joined(pos.whyQualifies)).toContain("Margin of safety +25% vs the base DCF value");
    expect(pos.marginOfSafetyPct).toBe(25.4);
    const neg = buildStockCard(cardDetail({ marginOfSafety: mos({ mosBasePct: -12.6 }) }));
    expect(joined(neg.whyItMayFail)).toContain("Margin of safety -13% — the base DCF value sits BELOW the current price");
    const none = buildStockCard(cardDetail());
    expect(joined(none.whyQualifies)).not.toContain("Margin of safety");
    expect(joined(none.whyItMayFail)).not.toContain("Margin of safety");
  });

  test("valuation stage CHEAP/REASONABLE qualifies; expensive stages fail; CANNOT ASSESS is neutral", () => {
    const cheap = buildStockCard(cardDetail({ valuationStage: stageAssessment({ stage: "CHEAP" }) }));
    expect(joined(cheap.whyQualifies)).toContain("Valuation stage: CHEAP");
    expect(cheap.valuation).toBe("CHEAP");
    expect(cheap.valuationWhy).toBe("Multi-method vote leans cheap.");
    const reasonable = buildStockCard(cardDetail({ valuationStage: stageAssessment({ stage: "REASONABLE" }) }));
    expect(joined(reasonable.whyQualifies)).toContain("Valuation stage: REASONABLE");
    const expensive = buildStockCard(cardDetail({ valuationStage: stageAssessment({ stage: "EXTREMELY EXPENSIVE" }) }));
    expect(joined(expensive.whyItMayFail)).toContain("Valuation stage: EXTREMELY EXPENSIVE");
    const neutral = buildStockCard(cardDetail({ valuationStage: stageAssessment({ stage: "CANNOT ASSESS" }) }));
    expect(joined(neutral.whyQualifies)).not.toContain("Valuation stage");
    expect(joined(neutral.whyItMayFail)).not.toContain("Valuation stage");
    expect(neutral.valuation).toBe("CANNOT ASSESS");
  });

  test("growth potential ≥55 qualifies with the summary's second sentence; <35 fails; middle is silent", () => {
    const strong = buildStockCard(cardDetail({ growthPotential: gp({ total: 70 }) }));
    expect(joined(strong.whyQualifies)).toContain("Growth potential 70/100 (Strong) — Sector tailwind is strong.");
    expect(strong.growthPotential).toBe(70);
    const thin = buildStockCard(
      cardDetail({ growthPotential: gp({ total: 20, grade: "Poor", unavailableFactors: ["management-guidance", "capex-trend"] }) })
    );
    expect(joined(thin.whyItMayFail)).toContain("Growth potential 20/100 (Poor)");
    expect(joined(thin.whyItMayFail)).toContain("2 factors had no data");
    const middle = buildStockCard(cardDetail({ growthPotential: gp({ total: 40, grade: "Moderate" }) }));
    expect(joined(middle.whyQualifies)).not.toContain("Growth potential");
    expect(joined(middle.whyItMayFail)).not.toContain("Growth potential");
  });

  test("order book lines come from the real order-book engine output", () => {
    const ob = buildOrderBookAnalysis(
      compounderProfile(),
      compounder(),
      [orderRecord({ orderValueCr: 60 })],
      [obYear(2023, 300), obYear(2024, 400), obYear(2025, 500)]
    );
    const card = buildStockCard(cardDetail({ orderBook: ob }));
    expect(card.orderBookCr).toBe(500);
    expect(approx(card.obToRevenuePct, (500 / 404.56) * 100, 0.05)).toBe(true);
    expect(joined(card.whyQualifies)).toContain("Order book ₹500 cr covers 124% of a year's revenue (ESTIMATE — execution pace applies)");
  });

  test("a shrinking order book lands on the failure side", () => {
    const ob = buildOrderBookAnalysis(compounderProfile(), compounder(), [], [obYear(2024, 400), obYear(2025, 350)]);
    const card = buildStockCard(cardDetail({ orderBook: ob }));
    expect(joined(card.whyItMayFail)).toContain("Order book shrank 12.5% YoY — order inflow is trailing execution");
    expect(joined(card.whyQualifies)).not.toContain("Order book");
  });

  test("HIGH / CRITICAL risk verdicts appear on the failure side", () => {
    const high = buildStockCard(cardDetail({ ruleReport: ruleReport({ risk: "HIGH" }) }));
    expect(joined(high.whyItMayFail)).toContain("Risk engine verdict: HIGH");
    const low = buildStockCard(cardDetail({ ruleReport: ruleReport({ risk: "LOW" }) }));
    expect(joined(low.whyItMayFail)).not.toContain("Risk engine verdict");
  });

  test("both sides are capped at 7 lines even when many conditions fire", () => {
    const ob = buildOrderBookAnalysis(compounderProfile(), compounder(), [], [obYear(2024, 400), obYear(2025, 350)]);
    const card = buildStockCard(
      cardDetail({
        ruleReport: ruleReport({ risk: "HIGH" }),
        intelligentInvestor: score(40),
        coffeeCan: cc({ status: "FAIL", yearsPassed: 4, yearsFailed: 6 }),
        ranker: ranker({ gates: gates(["unsustainable-debt"]) }),
        marginOfSafety: mos({ mosBasePct: -10 }),
        valuationStage: stageAssessment({ stage: "EXPENSIVE" }),
        growthPotential: gp({ total: 20, grade: "Poor" }),
        orderBook: ob,
      })
    );

    expect(card.whyItMayFail.length).toBe(7);

    expect(card.whyQualifies.length).toBe(2);
  });
});

describe("buildStockCard — financial quality blend", () => {
  test("average of financial-strength / earnings-quality / cash-flow pass%", () => {
    const card = buildStockCard(
      cardDetail({ ruleReport: ruleReport({ categories: [cat("financial-strength", 80), cat("earnings-quality", null), cat("cash-flow", 60)] }) })
    );
    expect(card.financialQuality).toBe(70);
  });

  test("single available category is used alone; all-null stays null", () => {
    const one = buildStockCard(cardDetail({ ruleReport: ruleReport({ categories: [cat("financial-strength", null), cat("earnings-quality", null), cat("cash-flow", 55.4)] }) }));
    expect(one.financialQuality).toBe(55);
    const none = buildStockCard(cardDetail({ ruleReport: ruleReport({ categories: [cat("financial-strength", null), cat("earnings-quality", null), cat("cash-flow", null)] }) }));
    expect(none.financialQuality).toBeNull();
  });

  test("missing rule report entirely → null (never a zero FQ)", () => {
    expect(buildStockCard(cardDetail()).financialQuality).toBeNull();
  });
});

describe("buildStockCard — 3M/6M scenario strips", () => {
  test("Bear/Base/Bull prices map straight through", () => {
    const card = buildStockCard(cardDetail({ priceScenarios: scenarios() }));
    expect(card.threeMonth).toEqual({ horizon: "3-MONTH", bear: 90, base: 100, bull: 120 });
    expect(card.sixMonth).toEqual({ horizon: "6-MONTH", bear: 80, base: 105, bull: 130 });
  });

  test("a missing scenario point becomes null, never a fabricated price", () => {
    const card = buildStockCard(
      cardDetail({
        priceScenarios: scenarios({
          threeMonth: { horizon: "3-MONTH", points: [pt("Base", 100), pt("Bull", 120)] },
          sixMonth: { horizon: "6-MONTH", points: [pt("Bear", null), pt("Base", 105), pt("Bull", 130)] },
        }),
      })
    );
    expect(card.threeMonth?.bear).toBeNull();
    expect(card.sixMonth?.bear).toBeNull();
    expect(card.sixMonth?.base).toBe(105);
  });
});

describe("buildStockCard — major risks & thesis", () => {
  test("high-severity flags first (their rules), capped at three flag lines", () => {
    const card = buildStockCard(
      cardDetail({ redFlags: redFlags([{ rule: "Rule high 1", severity: "high" }, { rule: "Rule high 2", severity: "high" }, { rule: "Rule high 3", severity: "high" }, { rule: "Rule high 4", severity: "high" }]) })
    );
    expect(card.majorRisks).toEqual(["Rule high 1", "Rule high 2", "Rule high 3"]);
  });

  test("risk verdict backfills when fewer than 3 flag lines exist", () => {
    const card = buildStockCard(
      cardDetail({ redFlags: redFlags([{ rule: "Rule high 1", severity: "high" }]), ruleReport: ruleReport({ risk: "ELEVATED" }) })
    );

    expect(card.majorRisks).toEqual(["Rule high 1", "Rule-engine risk verdict: ELEVATED (see risk rules).", "Synthetic fixture company"]);
  });

  test("riskNotes sentence is the last backstop; NOT ASSESSABLE/LOW never backfill", () => {
    const card = buildStockCard(
      cardDetail({
        profile: profile({ riskNotes: "Input costs swing wildly each quarter. Customer concentration at the top end." }),
        ruleReport: ruleReport({ risk: "NOT ASSESSABLE" }),
      })
    );
    expect(card.majorRisks).toEqual(["Input costs swing wildly each quarter."]);
  });

  test("thesis passes through from the final report", () => {
    const card = buildStockCard(cardDetail({ finalReport: finalReport("The compounding case rests on reinvestment at 20% returns.") }));
    expect(card.thesis).toBe("The compounding case rests on reinvestment at 20% returns.");
  });
});

describe("buildStockCard — assembled from real engine outputs", () => {
  const ob = buildOrderBookAnalysis(
    compounderProfile(),
    compounder(),
    [orderRecord({ orderValueCr: 60 }), orderRecord({ announcedOn: "2023-10-15", orderValueCr: 40 })],
    [obYear(2023, 300), obYear(2024, 400), obYear(2025, 500)]
  );
  const card: StockCard = buildStockCard(
    cardDetail({
      ruleReport: ruleReport({ risk: "LOW" }),
      intelligentInvestor: score(80),
      coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10, yearsTested: 10, yearsFailed: 0 }),
      ranker: ranker(),
      marginOfSafety: mos({ mosBasePct: 18 }),
      valuationStage: stageAssessment({ stage: "REASONABLE" }),
      growthPotential: gp({ total: 72 }),
      orderBook: ob,
      priceScenarios: scenarios(),
      finalReport: finalReport("Compounder thesis: growth and returns arrived together."),
      businessQuality: score(82),
    })
  );

  test("every §17 field is populated and traceable", () => {
    expect(card.defensive).toBe("PASS");
    expect(card.coffeeCan).toBe("SAURABH MUKHERJEA PASS");
    expect(card.financialQuality).toBe(70);
    expect(card.businessQuality).toBe(82);
    expect(card.growthPotential).toBe(72);
    expect(card.orderBookCr).toBe(500);
    expect(card.marginOfSafetyPct).toBe(18);
    expect(card.valuation).toBe("REASONABLE");
    expect(card.thesis).toContain("Compounder thesis");
    expect(card.strictModes).toEqual(["STRICT DEFENSIVE", "QUALITY COMPOUNDER"]);
  });

  test("both sides are non-empty and never say BUY/SELL", () => {
    expect(card.whyQualifies.length).toBe(7);
    expect(card.whyItMayFail.length).toBe(0);
    expect(JSON.stringify(card)).not.toMatch(/BUY|SELL/);
  });
});
