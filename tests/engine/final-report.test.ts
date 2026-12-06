import { describe, expect, test } from "bun:test";
import { classify, buildFinalReport } from "../../src/lib/engine/final-report";
import type {
  YearlyFinancials,
  ScoreResult,
  CoffeeCanResult,
  MarginOfSafetyAssessment,
  RelativeValuation,
  HardGate,
  HardGateReport,
  HardGateKey,
  RuleReportSummary,
  CategoryPass,
  RankerResult,
  RankerWeights,
  Classification,
} from "../../src/lib/engine/types";
import { compounder, bankYears, bankProfile, lossMakerYears, fy, profile, approx, redFlags } from "./fixtures";

function score(total: number, over: Partial<ScoreResult> = {}): ScoreResult {
  const half = Math.round(total / 2);
  return {
    total,
    grade: "Good",
    summary: "test score",
    components: [
      { key: "pill-a", label: "Pillar A", score: half, max: 50, why: "First sentence. Second sentence.", evidence: ["a"], missing: [] },
      { key: "pill-b", label: "Pillar B", score: total - half, max: 50, why: "Pillar B rationale.", evidence: ["b"] },
    ],
    missingData: [],
    ...over,
  };
}

function cc(over: Partial<CoffeeCanResult> = {}): CoffeeCanResult {
  return {
    status: "FAIL",
    yearsTested: 10,
    yearsPassed: 4,
    yearsFailed: 6,
    yearsMissing: 0,
    strictYearByYear: true,
    revenueGrowthThresholdPct: 10,
    roceThresholdPct: 15,
    years: [],
    summary: "test coffee can",
    methodology: "year-by-year",
    ...over,
  };
}

const GATE_KEYS: HardGateKey[] = [
  "severe-accounting-warning",
  "unsustainable-debt",
  "persistent-negative-cash-flow",
  "major-governance-warning",
  "severe-earnings-deterioration",
];
const GATE_NAMES: Record<HardGateKey, string> = {
  "severe-accounting-warning": "Severe accounting warning",
  "unsustainable-debt": "Unsustainable debt",
  "persistent-negative-cash-flow": "Persistent negative cash flow",
  "major-governance-warning": "Major governance warning",
  "severe-earnings-deterioration": "Severe earnings deterioration",
};

function gates(triggered: HardGateKey[] = []): HardGateReport {
  const gs: HardGate[] = GATE_KEYS.map((key) => ({
    key,
    name: GATE_NAMES[key],
    formula: "f",
    evidence: ["e"],
    triggered: triggered.includes(key),
    why: "w",
  }));
  return { anyTriggered: triggered.length > 0, triggeredCount: triggered.length, gates: gs, effect: "Gates cap the classification." };
}

function mos(over: Partial<MarginOfSafetyAssessment> = {}): MarginOfSafetyAssessment {
  return {
    conservativePerShare: 80,
    basePerShare: 100,
    bullPerShare: 130,
    earningsPowerPerShare: 110,
    price: 90,
    mosConservativePct: -11.1,
    mosBasePct: 11.1,
    mosBullPct: 44.4,
    uncertaintyHigh: false,
    uncertaintyWhy: "methods disagree mildly",
    verdict: "Fair margin of safety",
    why: "test",
    ...over,
  };
}

function relative(over: Partial<RelativeValuation> = {}): RelativeValuation {
  return { currentPe: 25, peVs5yPct: 5, peers: [], interpretation: "test", notes: [], ...over };
}

function weights(): RankerWeights {
  return { businessQuality: 25, growth: 15, roceRoic: 15, financialStrength: 10, cashFlow: 10, management: 10, valuation: 15 };
}

function ranker(over: Partial<RankerResult> = {}): RankerResult {
  return {
    mode: "RANKING MODE",
    strictModesPassed: ["QUALITY COMPOUNDER"],
    longTermInvestmentScore: 72,
    ruleModeScorePct: 64,
    pillars: [],
    gates: gates(),
    categoryPasses: [],
    gated: false,
    summary: "test ranker",
    weightsUsed: weights(),
    ...over,
  };
}

function cleanIndustrial(): YearlyFinancials[] {
  return [2021, 2022, 2023, 2024, 2025].map((year) =>
    fy({
      fiscalYear: `FY${year}`,
      year,
      revenue: 100,
      ebitda: 20,
      ebit: 20,
      interestExpense: 2,
      tax: 3.5,
      pat: 13.5,
      eps: 1.35,
      cfo: 13.5,
      capex: 0,
      fcf: 13.5,
      equity: 100,
      totalDebt: 0,
      cash: 0,
      shares: 10,
      receivables: 0,
      inventory: 0,
      currentAssets: 60,
      currentLiabilities: 30,
      totalAssets: 160,
      grossProfit: 55,
      promoterHolding: 55,
      promoterPledge: 0,
      dividendPerShare: 0.5,
      auditor: "Test & Co",
      auditorQualification: null,
    })
  );
}

type ClassifyInput = Parameters<typeof classify>[0];

function classifyInput(over: Partial<ClassifyInput> = {}): ClassifyInput {
  return {
    profile: profile(),
    financials: compounder(),
    compounder: score(50),
    businessQuality: score(60),
    coffeeCan: cc({ status: "FAIL", yearsPassed: 4, yearsTested: 10 }),
    redFlags: redFlags([]),
    mos: undefined,
    valuationVerdict: "Fair",
    valuationStage: "FULLY VALUED",
    gates: gates(),
    ...over,
  };
}

const ladder: [string, Partial<ClassifyInput>, Classification][] = [
  ["Insufficient Data — record < 5 years, even with perfect scores", { financials: compounder().slice(0, 4), compounder: score(95), businessQuality: score(95), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }) }, "Insufficient Data"],
  ["Insufficient Data — Saurabh Mukherjea itself says INSUFFICIENT DATA", { coffeeCan: cc({ status: "INSUFFICIENT DATA", yearsTested: 2, yearsPassed: 0, yearsFailed: 0, yearsMissing: 2 }) }, "Insufficient Data"],
  ["HARD GATES outrank every quality class", { compounder: score(90), businessQuality: score(90), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }), gates: gates(["unsustainable-debt"]) }, "High Risk"],
  ["≥2 high-severity red flags → High Risk", { compounder: score(85), businessQuality: score(85), redFlags: redFlags([{ severity: "high" }, { severity: "high" }]) }, "High Risk"],
  ["structural distress (no MoS + Cannot assess + BQ < 45) → High Risk", { compounder: score(30), businessQuality: score(40), valuationVerdict: "Cannot assess" }, "High Risk"],
  ["Exceptional Compounder at the exact thresholds (78 / CC PASS / 80 / 0 flags)", { compounder: score(78), businessQuality: score(80), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }) }, "Exceptional Compounder"],
  ["Exceptional Compounder beats Quality-at-Reasonable-Price (stage CHEAP)", { compounder: score(85), businessQuality: score(85), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }), valuationStage: "CHEAP", valuationVerdict: "Cheap" }, "Exceptional Compounder"],
  ["one high flag blocks Exceptional (falls to QRP at CHEAP)", { compounder: score(85), businessQuality: score(85), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }), valuationStage: "CHEAP", valuationVerdict: "Cheap", redFlags: redFlags([{ severity: "high" }]) }, "Quality at Reasonable Price"],
  ["Quality at Reasonable Price — quality case + CHEAP", { compounder: score(62), businessQuality: score(70), valuationStage: "CHEAP" }, "Quality at Reasonable Price"],
  ["Quality at Reasonable Price — REASONABLE also qualifies", { compounder: score(62), businessQuality: score(70), valuationStage: "REASONABLE" }, "Quality at Reasonable Price"],
  ["Quality Compounder — quality case but stage FULLY VALUED", { compounder: score(62), businessQuality: score(70), valuationStage: "EXPENSIVE" }, "Quality Compounder"],
  ["Quality Compounder tolerates exactly one high flag", { compounder: score(65), businessQuality: score(72), valuationStage: "EXPENSIVE", redFlags: redFlags([{ severity: "high" }]) }, "Quality Compounder"],
  ["just below Exceptional (77) with EXPENSIVE stage → Quality Compounder", { compounder: score(77), businessQuality: score(80), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }), valuationStage: "EXPENSIVE" }, "Quality Compounder"],
  ["Saurabh Mukherjea Candidate — strict PASS without the quality case", { compounder: score(50), businessQuality: score(60), coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10 }) }, "Saurabh Mukherjea Candidate"],
  ["Value Opportunity — CHEAP + Cheap verdict + MoS ≥ 10 + BQ ≥ 55 + score ≥ 45", { compounder: score(50), businessQuality: score(60), valuationStage: "CHEAP", valuationVerdict: "Cheap", mos: mos({ mosConservativePct: 10 }) }, "Value Opportunity"],
  ["Value Opportunity refused when the verdict is only Fair", { compounder: score(50), businessQuality: score(60), valuationStage: "CHEAP", valuationVerdict: "Fair", mos: mos({ mosConservativePct: 25 }) }, "Watchlist"],
  ["Value Opportunity refused when MoS < 10", { compounder: score(50), businessQuality: score(60), valuationStage: "CHEAP", valuationVerdict: "Cheap", mos: mos({ mosConservativePct: 5 }) }, "Watchlist"],
  ["Watchlist at exactly 45", { compounder: score(45) }, "Watchlist"],
  ["fallback High Risk below 45", { compounder: score(30) }, "High Risk"],
];

describe("classify — documented ladder order (most-overriding first)", () => {
  for (const [name, over, expected] of ladder) {
    test(name, () => {
      expect(classify(classifyInput(over)).classification).toBe(expected);
    });
  }

  test("hard-gate why names the triggered gate and states it cannot be outranked", () => {
    const { classification, why } = classify(classifyInput({ gates: gates(["unsustainable-debt"]) }));
    expect(classification).toBe("High Risk");
    expect(why).toContain("HARD GATE TRIGGERED — unsustainable debt");
    expect(why).toContain("A high numerical score can never compensate");
  });

  test("Insufficient Data why reports the year count and asks for more data, never a score", () => {
    const { why } = classify(classifyInput({ financials: compounder().slice(0, 4) }));
    expect(why).toContain("Only 4 fiscal years of data on record");
    expect(why).toContain("do not score it yet");
  });

  test("no classification or why ever says BUY or SELL", () => {
    for (const [, over] of ladder) {
      const { why } = classify(classifyInput(over));
      expect(why).not.toMatch(/BUY|SELL/i);
    }
  });
});

type ReportInput = Parameters<typeof buildFinalReport>[0];

function reportInput(over: Partial<ReportInput> = {}): ReportInput {
  return {
    profile: profile(),
    financials: cleanIndustrial(),
    growth: { revenueCagr10y: 15, epsCagr10y: 14, profitableYears: 5, totalYears: 5, notes: [] },
    businessQuality: score(60),
    intelligentInvestor: score(55),
    compounder: score(50),
    coffeeCan: cc({ status: "FAIL", yearsPassed: 4, yearsTested: 10 }),
    redFlags: redFlags([{ severity: "high", message: "Potential Risk — Requires Investigation: receivables growing faster than sales." }]),
    mos: undefined,
    relative: undefined,
    valuationVerdict: "Fair",
    ruleSummarySource: undefined,
    valuationStage: "REASONABLE",
    valuationStageWhy: "multi-method vote lands in the middle band",
    gates: gates(),
    ranker: undefined,
    ...over,
  };
}

describe("buildFinalReport — score passthrough + internally computed quality scores", () => {
  test("seven scores, valuation verdict, stage and MoS come straight from the inputs", () => {
    const r = buildFinalReport(
      reportInput({ mos: mos({ mosBasePct: 18.4 }), valuationStage: "CHEAP", valuationStageWhy: "why-cheap", compounder: score(51), businessQuality: score(62), intelligentInvestor: score(58) })
    );
    expect(r.businessQuality).toBe(62);
    expect(r.defensiveStrengthScore).toBe(58);
    expect(r.compounderScore).toBe(51);
    expect(r.valuationVerdict).toBe("Fair");
    expect(r.valuationStage).toBe("CHEAP");
    expect(r.valuationStageWhy).toBe("why-cheap");
    expect(approx(r.marginOfSafetyPct, 18.4, 0.001)).toBe(true);
  });

  test("coffeeCanScore = yearsPassed ÷ yearsTested × 100 (rounded)", () => {
    expect(buildFinalReport(reportInput({ coffeeCan: cc({ yearsPassed: 8, yearsTested: 10 }) })).coffeeCanScore).toBe(80);
    expect(buildFinalReport(reportInput({ coffeeCan: cc({ yearsPassed: 1, yearsTested: 3 }) })).coffeeCanScore).toBe(33);
  });

  test("coffeeCanScore is null when zero years were testable (division refused, never 0)", () => {
    expect(buildFinalReport(reportInput({ coffeeCan: cc({ yearsPassed: 0, yearsTested: 0, status: "INSUFFICIENT DATA" }) })).coffeeCanScore).toBeNull();
  });

  test("Financial Quality on the clean industrial fixture = 98 (hand-computed band blend)", () => {

    const r = buildFinalReport(reportInput());
    expect(r.financialQuality).toBe(98);
  });

  test("Growth Quality on the flat 5-year record = 20 (only profitability component scores)", () => {

    const r = buildFinalReport(reportInput());
    expect(r.growthQuality).toBe(20);
  });

  test("Management quality on the clean fixture = 95 (hand-computed)", () => {

    const r = buildFinalReport(reportInput());
    expect(r.management).toBe(95);
  });

  test("v4.16.2: no auditor on record → the clean-audit leg abstains (score AND max): 80/85 → 94, not a fabricated 95", () => {
    const rows = cleanIndustrial().map((row, i) => (i === 4 ? { ...row, auditor: null } : row));
    const r2 = buildFinalReport(reportInput({ financials: rows }));

    expect(r2.management).toBe(94);
  });

  test("lender Financial Quality uses the bank branch (ROE / book CAGR / payout) and stays 0–100", () => {
    const r = buildFinalReport(
      reportInput({ profile: bankProfile(), financials: bankYears(), growth: { profitableYears: 11, totalYears: 11, notes: [] } })
    );
    expect(r.financialQuality).not.toBeNull();
    expect(r.financialQuality as number).toBeGreaterThanOrEqual(0);
    expect(r.financialQuality as number).toBeLessThanOrEqual(100);
    expect(r.financialQuality).toBe(77);
  });

  test("empty financials: no crash, Financial/Management null, Insufficient Data classification", () => {
    const r = buildFinalReport(reportInput({ financials: [] }));
    expect(r.financialQuality).toBeNull();
    expect(r.management).toBeNull();
    expect(r.classification).toBe("Insufficient Data");
    expect(r.classificationWhy).toContain("Only 0 fiscal years");
  });

  test("MoS undefined → marginOfSafetyPct null (never 0)", () => {
    expect(buildFinalReport(reportInput()).marginOfSafetyPct).toBeNull();
  });
});

describe("buildFinalReport — major risks", () => {
  test("red flags sorted by severity, reworded to 'Potential risk (requires investigation)'", () => {
    const r = buildFinalReport(
      reportInput({
        redFlags: redFlags([
          { severity: "low", message: "Potential Risk — Requires Investigation: low note." },
          { severity: "high", message: "Potential Risk — Requires Investigation: high note." },
          { severity: "medium", message: "Potential Risk — Requires Investigation: medium note." },
        ]),
      })
    );
    expect(r.majorRisks.length).toBe(3);
    expect(r.majorRisks[0]).toBe("Potential risk (requires investigation): high note.");
    expect(r.majorRisks[1]).toBe("Potential risk (requires investigation): medium note.");
    expect(r.majorRisks[2]).toBe("Potential risk (requires investigation): low note.");
  });

  test("riskNotes sentences are the backstop only when fewer than 3 flags exist", () => {
    const longNotes = "Input cost volatility compresses margins. Regulatory approvals delay projects. Competition intensity keeps rising.";
    const r = buildFinalReport(reportInput({ profile: profile({ riskNotes: longNotes }), redFlags: redFlags([{ severity: "medium", message: "Potential Risk — Requires Investigation: m." }]) }));
    expect(r.majorRisks.length).toBe(3);
    expect(r.majorRisks[1]).toBe("Input cost volatility compresses margins.");
    expect(r.majorRisks[2]).toBe("Regulatory approvals delay projects.");
  });

  test("capped at 5 lines when the flag stack is deep", () => {
    const r = buildFinalReport(
      reportInput({ redFlags: redFlags([1, 2, 3, 4, 5, 6].map((i) => ({ severity: "high", message: `Potential Risk — Requires Investigation: flag ${i}.` }))) })
    );
    expect(r.majorRisks.length).toBe(5);
  });
});

describe("buildFinalReport — generated thesis", () => {
  test("cites the delivered growth, the return on capital and the strongest quality pillar", () => {
    const r = buildFinalReport(reportInput({ businessQuality: score(60) }));
    expect(r.thesis).toContain("Test Company Ltd compounding case, in the numbers: revenue compounded 15.0% and EPS 14.0% over the decade");
    expect(r.thesis).toContain("earning 20.0% on capital in the latest year");
    expect(r.thesis).toContain("Its strongest quality pillar is Pillar A (30/50)");
    expect(r.thesis).toContain("First sentence.");
    expect(r.thesis).toContain("do not fall in love with it");
  });

  test("null growth numbers render as em-dashes, never invented", () => {
    const r = buildFinalReport(reportInput({ growth: { revenueCagr10y: null, epsCagr10y: null, profitableYears: 5, totalYears: 5, notes: [] } }));
    expect(r.thesis).toContain("revenue compounded — and EPS — over the decade");
  });

  test("Saurabh Mukherjea status drives the middle sentence of the thesis", () => {
    const pass = buildFinalReport(reportInput({ coffeeCan: cc({ status: "SAURABH MUKHERJEA PASS", yearsPassed: 10, yearsTested: 10 }) })).thesis;
    expect(pass).toContain("survives the strict Saurabh Mukherjea test (10/10 years of ≥10% growth AND ≥15% returns)");
    const near = buildFinalReport(reportInput({ coffeeCan: cc({ status: "NEAR PASS", yearsPassed: 8, yearsTested: 10 }) })).thesis;
    expect(near).toContain("nearly survives the Saurabh Mukherjea test (8/10 qualifying years)");
    const fail = buildFinalReport(reportInput({ coffeeCan: cc({ status: "FAIL", yearsPassed: 4, yearsTested: 10 }) })).thesis;
    expect(fail).toContain("FAILS the Saurabh Mukherjea test (4/10 qualifying years)");
    const short = buildFinalReport(reportInput({ coffeeCan: cc({ status: "INSUFFICIENT DATA", yearsTested: 2, yearsPassed: 0 }) })).thesis;
    expect(short).toContain("Insufficient history for the Saurabh Mukherjea test");
  });

  test("lender thesis uses ROE on book, not ROCE on capital", () => {
    const r = buildFinalReport(reportInput({ profile: bankProfile(), financials: bankYears(), growth: { profitableYears: 11, totalYears: 11, notes: [] } }));

    expect(r.thesis).toContain("earning 18.0% on capital in the latest year");
  });
});

describe("buildFinalReport — thesis breakers", () => {
  test("industrial gets the ROCE breaker, lender the ROE breaker", () => {
    const ind = buildFinalReport(reportInput()).thesisBreakers;
    expect(ind[0]).toContain("ROCE falls and stays below ~12%");
    const bank = buildFinalReport(reportInput({ profile: bankProfile(), financials: bankYears(), growth: { profitableYears: 11, totalYears: 11, notes: [] } })).thesisBreakers;
    expect(bank[0]).toContain("ROE falls and stays below ~12% (cost of equity)");
  });

  test("leverage breaker cites the CURRENT D/E only when it exceeds 0.5", () => {
    const low = buildFinalReport(reportInput()).thesisBreakers;
    expect(low.some((b) => b.includes("currently"))).toBe(false);
    const high = buildFinalReport(
      reportInput({ financials: cleanIndustrial().map((f) => fy({ ...f, totalDebt: 120, interestExpense: 2 })) })
    ).thesisBreakers;
    expect(high.some((b) => b.includes("D/E beyond ~1.5× (currently 1.20×)"))).toBe(true);
  });

  test("pledge breaker appears only above 5% and quotes the current level", () => {
    const clean = buildFinalReport(reportInput()).thesisBreakers;
    expect(clean.some((b) => b.includes("Promoter pledge"))).toBe(false);
    const pledged = buildFinalReport(reportInput({ financials: cleanIndustrial().map((f) => fy({ ...f, promoterPledge: 10 })) })).thesisBreakers;
    expect(pledged.some((b) => b.includes("Promoter pledge climbing above ~20% of holdings (currently 10%)"))).toBe(true);
  });

  test("auditor-issues red flag adds the paper-trail breaker", () => {
    const r = buildFinalReport(reportInput({ redFlags: redFlags([{ key: "auditor-issues", severity: "medium" }]) })).thesisBreakers;
    expect(r.some((b) => b.includes("fresh auditor qualification"))).toBe(true);
  });

  test("falling multiple on uncertain fundamentals adds the valuation breaker", () => {
    const r = buildFinalReport(
      reportInput({ mos: mos({ uncertaintyHigh: true }), relative: relative({ peVs5yPct: -30 }) })
    ).thesisBreakers;
    expect(r.some((b) => b.includes("falling multiple on a weakening business"))).toBe(true);
  });

  test("at most 6 breakers are returned", () => {
    const r = buildFinalReport(
      reportInput({
        financials: cleanIndustrial().map((f) => fy({ ...f, totalDebt: 120, promoterPledge: 10 })),
        redFlags: redFlags([{ key: "auditor-issues", severity: "medium" }]),
        mos: mos({ uncertaintyHigh: true }),
        relative: relative({ peVs5yPct: -30 }),
      })
    ).thesisBreakers;
    expect(r.length).toBe(6);
    expect(r.every((b) => b.length > 20)).toBe(true);
  });
});

describe("buildFinalReport — rule summary (§11, 7 lines)", () => {
  function cat(key: string, passPct: number | null, verdict = "STRONG"): CategoryPass {
    return {
      key,
      letter: "A",
      title: key,
      passed: passPct ?? 0,
      failed: 0,
      testable: 10,
      passPct,
      verdict,
      verdictKind: "good",
    };
  }

  function summary(over: Partial<RuleReportSummary> = {}): RuleReportSummary {
    return {
      totalRules: 60,
      passed: 40,
      failed: 10,
      notApplicable: 5,
      dataUnavailable: 5,
      coffeeCan: "SAURABH MUKHERJEA PASS",
      compounderProfile: "COMPOUNDER PROFILE",
      financialStrength: "STRONG",
      earningsQuality: "HIGH",
      categories: [
        cat("growth", 80),
        cat("profitability", 80),
        cat("competitive-advantage", 60),
        cat("valuation", 50, "MIXED"),
        cat("margin-of-safety", 40, "STRETCHED"),
        cat("financial-strength", 90),
        cat("earnings-quality", 70),
        cat("cash-flow", 50, "MIXED"),
      ],
      management: "STRONG",
      competitiveAdvantage: "WIDE",
      cashFlow: "STRONG",
      marginOfSafety: "NONE",
      risk: "HIGH",
      sectorEngine: null,
      banner: "test banner",
      ...over,
    };
  }

  test("absent ruleSummarySource → no rule summary (optional, never fabricated)", () => {
    expect(buildFinalReport(reportInput()).ruleSummary).toBeUndefined();
  });

  test("exactly 7 lines with the documented labels, in order", () => {
    const lines = buildFinalReport(reportInput({ ruleSummarySource: summary() })).ruleSummary ?? [];
    expect(lines.map((l) => l.label)).toEqual(["Defensive Strength", "Saurabh Mukherjea", "Financial Strength", "Growth", "Quality", "Valuation", "Risk"]);
  });

  test("Quality line blends profitability + moat pass%; Valuation line blends stage + rule pass%", () => {
    const lines = buildFinalReport(reportInput({ ruleSummarySource: summary(), valuationStage: "REASONABLE" })).ruleSummary ?? [];
    const quality = lines.find((l) => l.label === "Quality");
    expect(quality?.verdict).toBe("PASS (Profitability 80% · Moat 60%)");
    expect(quality?.kind).toBe("good");
    const valuation = lines.find((l) => l.label === "Valuation");
    expect(valuation?.verdict).toBe("REASONABLE · rules 50% · MoS 40%");
    expect(valuation?.kind).toBe("warn");
  });

  test("HIGH risk verdict is coloured bad (never good)", () => {
    const lines = buildFinalReport(reportInput({ ruleSummarySource: summary() })).ruleSummary ?? [];
    expect(lines.find((l) => l.label === "Risk")?.kind).toBe("bad");
    const lowRisk = buildFinalReport(reportInput({ ruleSummarySource: summary({ risk: "LOW" }) })).ruleSummary ?? [];
    expect(lowRisk.find((l) => l.label === "Risk")?.kind).toBe("good");
    const critical = buildFinalReport(reportInput({ ruleSummarySource: summary({ risk: "CRITICAL" }) })).ruleSummary ?? [];
    expect(critical.find((l) => l.label === "Risk")?.kind).toBe("bad");
  });

  test("Defensive Strength / Saurabh Mukherjea lines carry their verdicts and details", () => {
    const lines = buildFinalReport(reportInput({ ruleSummarySource: summary({ coffeeCan: "NEAR PASS" }) })).ruleSummary ?? [];
    const defensive = lines.find((l) => l.label === "Defensive Strength");
    expect(defensive?.verdict).toBe("NEAR PASS");
    expect(defensive?.kind).toBe("warn");
    const ccLine = lines.find((l) => l.label === "Saurabh Mukherjea");
    expect(ccLine?.verdict).toBe("NEAR PASS");
    expect(ccLine?.kind).toBe("warn");
    expect(ccLine?.detail).toContain("revenue ≥10% AND ROCE ≥15%");
  });

  test("untestable growth rules → neutral Growth line with the honest detail", () => {
    const s = summary();
    s.categories = s.categories.filter((c) => c.key !== "growth");
    const lines = buildFinalReport(reportInput({ ruleSummarySource: s })).ruleSummary ?? [];
    const growth = lines.find((l) => l.label === "Growth");
    expect(growth?.verdict).toBe("NOT ASSESSABLE");
    expect(growth?.detail).toBe("Growth rules not testable on this record");
  });
});

describe("buildFinalReport — ranker passthrough + disclaimer", () => {
  test("strict modes and long-term score flow from the ranker; absent → null", () => {
    const withRanker = buildFinalReport(reportInput({ ranker: ranker() }));
    expect(withRanker.strictModesPassed).toEqual(["QUALITY COMPOUNDER"]);
    expect(withRanker.longTermInvestmentScore).toBe(72);
    const without = buildFinalReport(reportInput());
    expect(without.strictModesPassed).toBeUndefined();
    expect(without.longTermInvestmentScore).toBeNull();
  });

  test("disclaimer states it is not advice and asks for verification", () => {
    const d = buildFinalReport(reportInput()).disclaimer;
    expect(d).toContain("not investment advice");
    expect(d).toContain("Verify every number");
  });

  test("loss-maker record never crashes and lands on High Risk", () => {
    const r = buildFinalReport(
      reportInput({
        financials: lossMakerYears(6),
        compounder: score(12),
        businessQuality: score(25),
        coffeeCan: cc({ status: "FAIL", yearsPassed: 0, yearsTested: 5 }),
        growth: { profitableYears: 0, totalYears: 6, notes: [] },
      })
    );
    expect(r.classification).toBe("High Risk");
    expect(r.thesisBreakers.length).toBeGreaterThan(0);
    expect(r.majorRisks.length).toBeGreaterThan(0);
  });
});
