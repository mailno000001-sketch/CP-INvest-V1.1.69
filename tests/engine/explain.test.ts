import { describe, expect, test } from "bun:test";
import { explainScore, explainSwingSignal, explainStockScope, explainInvestmentSignal, type PredictionSummaryLite, type ExitSignalEvidenceLite } from "@/lib/engine/explain";
import type { StockDetail, ScoreResult, RedFlagReport, ValuationAssessment, ComputedYearMetrics, RankerResult } from "@/lib/engine/types";
import type { SwingBoardRow } from "@/lib/engine/swing-board";

function fixtureDetail(overrides?: Partial<Record<string, unknown>>): StockDetail {
  const ii: ScoreResult = {
    total: 72,
    grade: "Good",
    summary: "fixture summary",
    components: [
      { key: "financial-strength", label: "Financial Strength", score: 21, max: 25, why: "Pillar why text", evidence: [] },
      { key: "earnings-stability", label: "Earnings Stability", score: 20, max: 25, why: "Steady earnings", evidence: [] },
      { key: "balance-sheet-quality", label: "Balance-Sheet Quality", score: 8, max: 25, why: "Debt is heavy", evidence: [] },
      { key: "cash-generation", label: "Cash Generation", score: 22, max: 25, why: "Cash conversion is strong", evidence: [] },
      { key: "valuation", label: "Valuation & Margin of Safety", score: 1, max: 15, why: "Price is stretched", evidence: [] },
      { key: "dividend-history", label: "Dividend History", score: 0, max: 5, why: "No dividends", evidence: [] },
    ],
    missingData: [],
  };
  const reds: RedFlagReport = {
    flags: [
      { key: "rf-1", rule: "Pledge", severity: "high", message: "Promoter pledge 22%", evidence: [], yearsAffected: [] },
    ],
    highCount: 1,
    mediumCount: 0,
    lowCount: 0,
    cleanCount: 4,
    checkedRules: 5,
    insufficientCount: 0,
  };
  const valuation: ValuationAssessment = {
    multiples: [],
    method: "fixture",
    assumptions: [],
    industryNotes: "",
    verdict: "Richly valued",
    why: "fixture why",
  };
  const base = {
    profile: {
      ticker: "FIXTURE",
      name: "Fixture Works Ltd",
      sector: " Industrials ",
      industry: "Capital Goods",
      companyType: "industrial",
      price: 500,
      marketCapCr: 40000,
      moatScore: 7,
      listingYear: 2001,
      currency: "INR",
      exchanges: "NSE",
    },
    financials: [],
    computed: [
      { fiscalYear: "FY24", rocePct: 22.5, roePct: 18.1 },
    ] as unknown as ComputedYearMetrics[],
    growth: {
      revenueCagr5y: 14.2,
      epsCagr10y: 16.0,
      profitableYears: 9,
      totalYears: 10,
      notes: [],
    },
    coffeeCan: {
      status: "SAURABH MUKHERJEA PASS",
      yearsTested: 10,
      yearsPassed: 9,
      yearsFailed: 1,
      yearsMissing: 0,
      strictYearByYear: true,
      revenueGrowthThresholdPct: 10,
      roceThresholdPct: 15,
      years: [],
      summary: "9/10 years passed",
      methodology: "fixture",
    },
    intelligentInvestor: ii,
    businessQuality: { ...ii, total: 66 },
    redFlags: reds,
    valuation,
    management: {
      promoterHoldingLatest: 54,
      pledgeLatest: 22,
      dividendYears: 4,
      notes: [],
    },
    investorRules: {
      rows: [
        { id: "coffee-can", investor: "Saurabh Mukherjea", approach: "fixture", score: 68, verdict: "PASS-leaning", verdictKind: "good" as const, rulesMeasured: 19, rulesPassed: 13 },
        { id: "peter-lynch", investor: "Peter Lynch", approach: "fixture", score: null, verdict: "DATA GAP", verdictKind: "neutral" as const, rulesMeasured: 0, rulesPassed: 0 },
      ],
      combinedScore: 64,
      combinedScoreRaw: 64,
      combinedVerdict: "GOOD",
      combinedKind: "good" as const,
      investorsScored: 1,
      consensusWeights: null,
      precisionWeighted: false,
      consensusPrior: null,
      effectiveMasters: null,
      consensusBootstrap: null,
      why: "fixture why",
      disclaimer: "fixture disclaimer",
    },
    orderBook: { orderBookCr: 5200 },
    growthPotential: {
      total: 74,
      max: 100,
      grade: "Solid",
      summary: "Order book and ROCE carry the case.",
      factors: [],
      unavailableFactors: [],
      note: "fixture",
    },
    dataCoverage: {
      yearsWithStatements: 10,
      firstFy: "FY15",
      lastFy: "FY24",
      firstYear: 2015,
      lastYear: 2024,
      label: "10 years of statements",
      note: "",
      shortHistory: false,
    },
    ...overrides,
  };
  return base as unknown as StockDetail;
}

function fixtureSwingRow(overrides?: Partial<SwingBoardRow>): SwingBoardRow {
  return {
    symbol: "FIXTURE",
    trend: "UP",
    rsi14: 58,
    setup: "PULLBACK_TO_SUPPORT",
    quality: "A",
    entryLow: 480,
    entryHigh: 500,
    stop: 455,
    target: 560,
    notes: [],
    signal: "BUY",
    conviction: "HIGH",
    riskRewardRatio: 2.4,
    stopPct: 5.1,
    targetPct: 12.5,
    atr: 12,
    reasons: ["fixture reason"],
    volumeConfirm: { upVolDownVolRatio: 1.8, verdict: "CONFIRMS", barsUsed: 20, note: "" },
    earningsCollision: { dateKey: "2026-12-20", daysAway: 12, confirmed: true, note: "" },
    ...overrides,
  } as SwingBoardRow;
}

function fixtureRanker(overrides?: Partial<RankerResult>): RankerResult {
  return {
    mode: "RULE MODE",
    strictModesPassed: ["STRICT DEFENSIVE"],
    longTermInvestmentScore: 72,
    ruleModeScorePct: 75,
    pillars: [],
    gates: { anyTriggered: false, triggeredCount: 0, gates: [], effect: "" },
    categoryPasses: [],
    gated: false,
    summary: "fixture",
    weightsUsed: { businessQuality: 20, growth: 15, roceRoic: 15, financialStrength: 15, cashFlow: 15, management: 10, valuation: 10 },
    ...overrides,
  } as RankerResult;
}

function fixtureExit(overrides?: Partial<ExitSignalEvidenceLite>): ExitSignalEvidenceLite {
  return {
    verdict: "HOLD",
    conviction: "HIGH",
    horizonMonths: 6,
    reasons: ["Quality intact, valuation reasonable"],
    source: "exit-signals",
    generatedAtKey: "2026-11-28",
    ...overrides,
  };
}

describe("explainScore — why this score, in plain language", () => {
  test("headline and score summary carry the ticker, score, grade and valuation verdict", () => {
    const e = explainScore(fixtureDetail());
    expect(e.ticker).toBe("FIXTURE");
    expect(e.headline).toContain("Fixture Works Ltd");
    expect(e.headline).toContain("72/100");
    expect(e.scoreSummary.iiScore).toBe(72);
    expect(e.scoreSummary.grade).toBe("Good");
    expect(e.scoreSummary.verdict).toBe("Richly valued");
  });

  test("strong pillars land in positives, weak pillars in negatives", () => {
    const e = explainScore(fixtureDetail());
    const posTitles = e.positives.map((d) => d.title);
    const negTitles = e.negatives.map((d) => d.title);
    expect(posTitles).toContain("Cash Generation");
    expect(posTitles).toContain("Financial Strength");
    expect(negTitles).toContain("Balance-Sheet Quality");
    expect(negTitles).toContain("Valuation & Margin of Safety");
  });

  test("coffee-can pass and fast EPS compounding narrate as positives", () => {
    const e = explainScore(fixtureDetail());
    expect(e.positives.some((d) => d.title === "Saurabh Mukherjea compounder")).toBe(true);
    expect(e.positives.some((d) => d.title === "Profits compound fast")).toBe(true);
  });

  test("high-severity red flags and promoter pledge narrate as negatives", () => {
    const e = explainScore(fixtureDetail());
    expect(e.negatives.some((d) => d.title === "Promoter shares are pledged")).toBe(true);
    expect(e.redFlags.length).toBe(1);
    expect(e.redFlags[0]!.plain).toContain("serious warning");
  });

  test("every pillar gets a plain sentence with its question", () => {
    const e = explainScore(fixtureDetail());
    expect(e.pillars.length).toBe(6);
    for (const p of e.pillars) {
      expect(p.plain.length).toBeGreaterThan(10);
      expect(p.plain).toContain(`${p.score}/${p.max}`);
    }
  });

  test("master rows translate score + abstain honestly", () => {
    const e = explainScore(fixtureDetail());
    const mukherjea = e.masters.find((m) => m.investor === "Saurabh Mukherjea")!;
    expect(mukherjea.plain).toContain("68/100");
    expect(mukherjea.plain).toContain("13/19");
    const lynch = e.masters.find((m) => m.investor === "Peter Lynch")!;
    expect(lynch.plain).toContain("honest abstain");
  });

  test("master consensus block present and overall paragraph names the masters", () => {
    const e = explainScore(fixtureDetail());
    expect(e.masterConsensus!.score).toBe(64);
    expect(e.overall).toContain("long-term masters");
    expect(e.overall).toContain("1 serious red flag");
    expect(e.widerMasters).toContain("Five masters are whitelisted");
  });

  test("short history produces a data caveat, long history does not", () => {
    const short = fixtureDetail({
      dataCoverage: {
        yearsWithStatements: 3,
        firstFy: "FY22",
        lastFy: "FY24",
        firstYear: 2022,
        lastYear: 2024,
        label: "3 years of statements",
        note: "",
        shortHistory: true,
      },
    });
    expect(explainScore(short).dataCaveat).toContain("Short history");
    expect(explainScore(fixtureDetail()).dataCaveat).toBeNull();
  });
});

describe("explainSwingSignal — why the swing engine said what it said", () => {
  test("BUY row narrates trend, entry, stop, target and the earnings risk", () => {
    const e = explainSwingSignal(fixtureSwingRow());
    expect(e.signal).toBe("BUY");
    expect(e.conviction).toBe("HIGH");
    expect(e.headline).toContain("BUY");
    expect(e.plain).toContain("reward-to-risk");
    expect(e.entry).toContain("480");
    expect(e.stop).toContain("455");
    expect(e.target).toContain("560");
    expect(e.risks.some((r) => r.includes("Results are due"))).toBe(true);
  });

  test("bullets include the trend and RSI sentences in plain words", () => {
    const e = explainSwingSignal(fixtureSwingRow());
    expect(e.bullets.some((b) => b.includes("trend is UP"))).toBe(true);
    expect(e.bullets.some((b) => b.includes("RSI"))).toBe(true);
    expect(e.bullets.some((b) => b.includes("pullback to support"))).toBe(true);
  });

  test("WATCH row reads as watch-not-buyable; NONE row reads as no-signal", () => {
    const watch = explainSwingSignal(fixtureSwingRow({ signal: "WATCH", conviction: "LOW" }));
    expect(watch.headline).toContain("WATCH");
    expect(watch.plain).toContain("not all met");
    const none = explainSwingSignal(fixtureSwingRow({ signal: "NONE", conviction: null }));
    expect(none.headline).toContain("none");
  });

  test("null row explains the honest not-on-board state", () => {
    const e = explainSwingSignal(null);
    expect(e.signal).toBe("NOT ON BOARD");
    expect(e.plain).toContain("did not make the cut");
    expect(e.risks.length).toBeGreaterThan(0);
    expect(e.entry).toBe("—");
  });

  test("overbought RSI narrates the top-chasing risk", () => {
    const e = explainSwingSignal(fixtureSwingRow({ rsi14: 78 }));
    expect(e.bullets.some((b) => b.includes("overbought"))).toBe(true);
  });

  test("volume verdicts translate faithfully: DRY is balanced participation, CHURN is distribution", () => {
    const dry = explainSwingSignal(
      fixtureSwingRow({ volumeConfirm: { upVolDownVolRatio: 0.98, verdict: "DRY", barsUsed: 20, note: "" } }),
    );
    expect(dry.bullets.some((b) => b.includes("balanced") && b.includes("neither backs nor warns"))).toBe(true);
    expect(dry.bullets.some((b) => b.includes("fading"))).toBe(false);
    const churn = explainSwingSignal(
      fixtureSwingRow({ volumeConfirm: { upVolDownVolRatio: 0.6, verdict: "CHURN", barsUsed: 20, note: "" } }),
    );
    expect(churn.bullets.some((b) => b.includes("down-day volume outweighs") && b.includes("distribution"))).toBe(true);
  });
});

describe("explainStockScope — future scope and investment thesis", () => {
  test("drivers narrate revenue compounding, ROCE and order book in plain rupee terms", () => {
    const e = explainStockScope(fixtureDetail());
    expect(e.growthDrivers.some((d) => d.title.includes("Revenue growth"))).toBe(true);
    expect(e.growthDrivers.some((d) => d.title.startsWith("ROCE"))).toBe(true);
    expect(e.growthDrivers.some((d) => d.title.includes("Order book"))).toBe(true);
    expect(e.growthDrivers.some((d) => d.title.includes("Moat score"))).toBe(true);
  });

  test("prediction band lands in the scope block with bear/base/bull", () => {
    const p: PredictionSummaryLite = { basePct: 11.5, bearPct: -6.2, bullPct: 24.0, confidence: "MEDIUM" };
    const e = explainStockScope(fixtureDetail(), p);
    expect(e.prediction!.basePct12m).toBe(11.5);
    expect(e.prediction!.bearPct12m).toBe(-6.2);
    expect(e.prediction!.bullPct12m).toBe(24);
    expect(e.prediction!.plain).toContain("11.5%");
    expect(e.headline).toContain("solid");
  });

  test("abstained prediction narrates the honest abstain, never a guessed band", () => {
    const e = explainStockScope(fixtureDetail(), { basePct: null, bearPct: null, bullPct: null, confidence: null, insufficientReason: "insufficient inputs" });
    expect(e.prediction!.plain).toContain("abstained");
    expect(e.prediction!.plain).toContain("insufficient inputs");
  });

  test("richly valued narrates the price warning; thesis names the company", () => {
    const e = explainStockScope(fixtureDetail());
    expect(e.valuationPlain).toContain("expensive");
    expect(e.investmentThesis).toContain("Fixture Works Ltd");
    expect(e.horizon).toContain("long-term core");
  });

  test("thin detail (no drivers) refuses to narrate a case", () => {
    const e = explainStockScope(
      fixtureDetail({
        profile: {
          ticker: "FIXTURE",
          name: "Fixture Works Ltd",
          sector: " Industrials ",
          industry: "Capital Goods",
          companyType: "industrial",
          price: 500,
          marketCapCr: 40000,
          moatScore: null,
          listingYear: 2001,
          currency: "INR",
          exchanges: "NSE",
        },
        growth: { profitableYears: 0, totalYears: 0, notes: [] },
        growthPotential: null,
        orderBook: null,
        computed: [],
      }),
      null,
    );
    expect(e.growthDrivers.length).toBe(0);
    expect(e.investmentThesis).toContain("does not yet make a measurable case");
  });
});

describe("explainInvestmentSignal — the long-term investing engine narrated", () => {
  test("healthy ranker + HOLD exit reads as a long-term candidate with rule-mode and strict-discipline bullets", () => {
    const e = explainInvestmentSignal(fixtureDetail({ ranker: fixtureRanker() }), fixtureExit());
    expect(e.ticker).toBe("FIXTURE");
    expect(e.headline).toContain("long-term candidate");
    expect(e.ltis).toBe(72);
    expect(e.ruleModeScorePct).toBe(75);
    expect(e.mode).toBe("RULE MODE");
    expect(e.strictModesPassed).toEqual(["STRICT DEFENSIVE"]);
    expect(e.bullets.some((b) => b.includes("75%"))).toBe(true);
    expect(e.bullets.some((b) => b.includes("STRICT DEFENSIVE"))).toBe(true);
    expect(e.bullets.some((b) => b.includes("Quality intact"))).toBe(true);
    expect(e.plain).toContain("72/100");
    expect(e.plain).toContain("HOLD");
    expect(e.exitVerdict).toBe("HOLD");
    expect(e.exitConviction).toBe("HIGH");
    expect(e.holdHorizonMonths).toBe(6);
    expect(e.exitGeneratedAtKey).toBe("2026-11-28");
    expect(e.gated).toBe(false);
    expect(e.gateCount).toBe(0);
    expect(e.dataCaveat).toBeNull();
  });

  test("gated ranker narrates the hard-gate risk and the handle-with-care headline", () => {
    const e = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker({ gated: true, longTermInvestmentScore: 80, gates: { anyTriggered: true, triggeredCount: 2, gates: [], effect: "" } }) }),
      null,
    );
    expect(e.headline).toContain("gated — handle with care");
    expect(e.gateCount).toBe(2);
    expect(e.risks.some((r) => r.includes("hard gate"))).toBe(true);
    expect(e.plain).toContain("hard gate(s) tripped");
    expect(e.dataCaveat).toContain("exit-signal read");
  });

  test("EXIT verdict flips the headline to exit review and argues against new buys", () => {
    const e = explainInvestmentSignal(fixtureDetail({ ranker: fixtureRanker() }), fixtureExit({ verdict: "EXIT REVIEW", conviction: "HIGH", reasons: ["Thesis breaker tripped"] }));
    expect(e.headline).toContain("exit review");
    expect(e.risks.some((r) => r.includes("questioning the position"))).toBe(true);
    expect(e.bullets.some((b) => b.includes("Thesis breaker tripped"))).toBe(true);
    expect(e.plain).toContain("EXIT REVIEW");
  });

  test("null ranker and null exit → the honest blank, never a guessed verdict", () => {
    const e = explainInvestmentSignal(fixtureDetail(), null);
    expect(e.ltis).toBeNull();
    expect(e.ruleModeScorePct).toBeNull();
    expect(e.strictModesPassed).toEqual([]);
    expect(e.headline).toContain("no clean long-term read");
    expect(e.plain).toContain("honest blank");
    expect(e.dataCaveat).toContain("ranker abstained");
  });

  test("abstaining ranker (null LTIS) names the refusal; weak rule-mode pass narrates the failure", () => {
    const abstain = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker({ longTermInvestmentScore: null, ruleModeScorePct: null, strictModesPassed: [] }) }),
      null,
    );
    expect(abstain.plain).toContain("could not be computed");
    const weak = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker({ ruleModeScorePct: 30, strictModesPassed: [], longTermInvestmentScore: 40 }) }),
      null,
    );
    expect(weak.bullets.some((b) => b.includes("30%"))).toBe(true);
    expect(weak.bullets.some((b) => b.includes("no strict discipline"))).toBe(true);
    expect(weak.headline).toContain("no clean long-term read");
  });

  test("REVIEW SOON verdict narrates the warning lights; exit reasons are capped at the top three", () => {
    const e = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker() }),
      fixtureExit({ verdict: "REVIEW SOON", reasons: ["Reason one", "Reason two", "Reason three", "Reason four"] }),
    );
    expect(e.plain).toContain("REVIEW SOON");
    expect(e.plain).toContain("warning lights");
    expect(e.exitReasons.length).toBe(4);
    expect(e.bullets.filter((b) => b.startsWith("Reason")).length).toBe(3);
  });

  test("HOLD & ACCUMULATE narrates the accumulation window — never collapsed into a plain HOLD", () => {
    const e = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker() }),
      fixtureExit({ verdict: "HOLD & ACCUMULATE" }),
    );
    expect(e.plain).toContain("HOLD & ACCUMULATE");
    expect(e.plain).toContain("accumulation window");
    expect(e.plain).toContain("adding");
    const plainHold = explainInvestmentSignal(
      fixtureDetail({ ranker: fixtureRanker() }),
      fixtureExit({ verdict: "HOLD" }),
    );
    expect(plainHold.plain).toContain("verdict is HOLD");
    expect(plainHold.plain).not.toContain("accumulation window");
  });
});
