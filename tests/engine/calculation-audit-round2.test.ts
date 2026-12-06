import { describe, expect, test } from "bun:test";
import {
  bucketValuationVerdict,
  computeFundStats,
  predictFundOutlook,
  rankMutualFund,
  sortMutualFunds,
  type CategoryMedians,
  type HoldingLite,
  type StockAnalysisLite,
} from "../../src/lib/engine/mutual-fund";
import { monthlyDrift, predictForward, projectFundForward } from "../../src/lib/engine/forward-prediction";
import { buildGrowthPotential } from "../../src/lib/engine/growth-potential";
import { sipForGoal, sipFutureValue, xirr } from "../../src/lib/engine/math";
import { fixedRiskPosition, lumpsumFV, sipInvested } from "../../src/lib/engine/planner-math";
import { buildOrderBookAnalysis, classifyOrderSignificance } from "../../src/lib/engine/orders";
import { buildClientConcentration, buildOrderImpact, orderTimeline } from "../../src/lib/engine/order-impact";
import { buildMarginOfSafety, cheapFairExpensive } from "../../src/lib/engine/dcf";
import { assessValuation } from "../../src/lib/engine/valuation";
import { buildComparison } from "../../src/lib/engine/comparison";
import { fmtNum, fmtPct } from "../../src/lib/format";
import { fy, profile, fund } from "./fixtures";
import type { StockDetail } from "../../src/lib/engine/types";

const NO_MED: CategoryMedians = { return3y: null, return5y: null };

function stockLite(
  ticker: string,
  ii: number | null,
  cs: number | null,
  gp: number | null,
  vv: string | null,
): StockAnalysisLite {
  return { ticker, companyName: ticker, iiScore: ii, compounderScore: cs, growthPotentialScore: gp, verdict: null, valuationVerdict: vv };
}

describe("AUDIT r2 · fmtPct / fmtNum negative zero", () => {
  test("fmtPct(-0.04, 1) renders '0.0%', never '-0.0%'", () => {
    expect(fmtPct(-0.04, 1)).toBe("0.0%");
    expect(fmtPct(-0.04, 0)).toBe("0%");
    expect(fmtPct(-0.004, 2)).toBe("0.00%");
  });
  test("fmtPct keeps the sign when the value does NOT round to zero", () => {
    expect(fmtPct(-0.06, 1)).toBe("-0.1%");
    expect(fmtPct(-12.34, 1)).toBe("-12.3%");
    expect(fmtPct(0.06, 1, true)).toBe("+0.1%");
  });
  test("fmtNum(-0.04) renders '0', never '-0'", () => {
    expect(fmtNum(-0.04)).toBe("0");
    expect(fmtNum(-0.4, 0)).toBe("0");
    expect(fmtNum(-0.06)).toBe("-0.1");
  });
});

describe("AUDIT r2 · comparison narrative median-of-the-rest", () => {
  const mkDetail = (name: string, compounder: number, roe: number): StockDetail =>
    ({
      profile: { id: name, ticker: name, name, sector: "Financials", companyType: "financial" },
      computed: [{ year: 2025, roePct: roe, rocePct: null, cfoToPat: null, debtToEquity: null, netDebtToEbitda: null, ebitdaMarginPct: null }],
      growth: { revenueCagr10y: null, epsCagr10y: null },
      management: { promoterHoldingLatest: null, pledgeLatest: null },
      coffeeCan: { yearsPassed: 0, yearsTested: 10, status: "FAIL" },
      intelligentInvestor: { total: 50 },
      redFlags: { highCount: 0 },
      compounder: { total: compounder },
    }) as unknown as StockDetail;

  test("skewed peer set (10/10/40): the cited number is the MEDIAN (10), not the mean (20)", () => {
    const cmp = buildComparison([mkDetail("Leader", 90, 15), mkDetail("A", 80, 10), mkDetail("B", 70, 10), mkDetail("C", 60, 40)]);
    const why = cmp.narrative[0];
    expect(why).toContain("10.0% median of the rest");
    expect(why).not.toContain("20.0% median of the rest");
  });
  test("even peer count uses the mean of the two middle values (kernel convention)", () => {

    const cmp = buildComparison([mkDetail("Leader", 90, 15), mkDetail("A", 80, 10), mkDetail("B", 70, 30)]);
    expect(cmp.narrative[0]).toContain("20.0% median of the rest");
  });
});

describe("AUDIT r2 · MF holdings-quality null blend", () => {
  test("scored holdings all carry zero weight → pillar NULL, never a fabricated 0/25", () => {
    const holdings: HoldingLite[] = [
      { stockName: "A", ticker: "A", weightPct: 10 },
      { stockName: "B", ticker: "B", weightPct: 0 },
    ];
    const m = new Map<string, StockAnalysisLite>([
      ["A", stockLite("A", null, null, null, null)],
      ["B", stockLite("B", null, 80, null, null)],
    ]);
    const r = rankMutualFund(fund(), holdings, m, NO_MED);
    expect(r.pillars[1].score).toBeNull();
    expect(r.pillars[1].why).toContain("not computable");
  });
});

describe("AUDIT r2 · growth-potential debt capacity null-honesty", () => {
  test("null totalDebt with positive equity → DATA UNAVAILABLE, never 'D/E 0.00×' full headroom", () => {
    const fys = [fy({ year: 2023, revenue: 100, equity: 100, totalDebt: null }), fy({ year: 2024, revenue: 110, equity: 110, totalDebt: null })];
    const r = buildGrowthPotential(profile(), fys, null, null);
    const dc = r.factors.find((f) => f.key === "debt-capacity")!;
    expect(dc.basis).toBe("DATA UNAVAILABLE");
    expect(dc.score).toBe(0);
    expect(r.unavailableFactors).toContain("Debt capacity (funding headroom)");
  });
  test("measured ZERO debt still earns full headroom (0 is a measurement, null is not)", () => {
    const fys = [fy({ year: 2023, revenue: 100, equity: 100, totalDebt: 0 }), fy({ year: 2024, revenue: 110, equity: 110, totalDebt: 0 })];
    const r = buildGrowthPotential(profile(), fys, null, null);
    const dc = r.factors.find((f) => f.key === "debt-capacity")!;
    expect(dc.basis).toBe("MEASURED");
    expect(dc.score).toBe(5);
  });
  test("lender: neutral half credit WITHOUT needing a D/E measurement (deposits ≠ debt)", () => {

    const fys = [fy({ year: 2023, revenue: 100, equity: 100, totalDebt: null }), fy({ year: 2024, revenue: 110, equity: 110, totalDebt: null })];
    const r = buildGrowthPotential(profile({ companyType: "financial" }), fys, null, null);
    const dc = r.factors.find((f) => f.key === "debt-capacity")!;
    expect(dc.score).toBe(2.5);
    expect(dc.basis).toBe("QUALITATIVE INPUT");
  });
});

describe("AUDIT r2 · MoS ±80% cap honesty", () => {
  test("dcf why-text states the cap AND the raw gap when the cap bites", () => {

    const mk = (perShare: number | null) => ({ perShare, totalCr: null, assumptions: [], why: "", label: "" });
    const dcf = { results: { bear: mk(60), base: mk(100), bull: mk(140) }, assumptions: [], why: "", verdict: "" } as never;
    const r = buildMarginOfSafety({ price: 500 } as never, dcf, null, "Expensive");
    expect(r.mosBasePct).toBe(-80);
    expect(r.mosConservativePct).toBe(-80);
    expect(r.why).toContain("margin of safety -80% (display capped at ±80% — raw gap -400%)");
  });
  test("dcf why-text adds NO cap note when the raw value is inside the band", () => {
    const mk = (perShare: number | null) => ({ perShare, totalCr: null, assumptions: [], why: "", label: "" });
    const dcf = { results: { bear: mk(90), base: mk(120), bull: mk(150) }, assumptions: [], why: "", verdict: "" } as never;

    const r = buildMarginOfSafety({ price: 100 } as never, dcf, null, "Fair");
    expect(r.mosBasePct).toBeCloseTo(16.7, 1);
    expect(r.why).not.toContain("capped at ±80% — raw gap");
  });
  test("valuation why-text states the cap when the Gordon gap is extreme", () => {

    const fys = [
      fy({ fiscalYear: "FY2023", year: 2023, revenue: 100, fcf: 10, shares: 10 }),
      fy({ fiscalYear: "FY2024", year: 2024, revenue: 110, fcf: 10, shares: 10 }),
      fy({ fiscalYear: "FY2025", year: 2025, revenue: 120, fcf: 10, shares: 10 }),
    ];
    const r = assessValuation(profile({ marketCapCr: 2000, price: 200 }), fys, {});
    expect(r.marginOfSafetyPct).toBe(-80);
    expect(r.why).toContain("margin of safety -80% (display capped at ±80%");
    expect(r.assumptions).toContain("Margin of safety display is capped at ±80%");
  });
  test("cheapFairExpensive bands unchanged (convention (iv−price)/iv)", () => {
    expect(cheapFairExpensive(25, 20)).toBe("Cheap");
    expect(cheapFairExpensive(-5, -15)).toBe("Fair");
    expect(cheapFairExpensive(-20, -40)).toBe("Expensive");
    expect(cheapFairExpensive(null, 20)).toBe("Cannot assess");
  });
});

describe("AUDIT r2 · verified: MF pillar math (hand-computed)", () => {
  test("performance bands vs category medians + 3y/5y average + rescale", () => {

    const r = rankMutualFund(
      fund({ return3yCagrPct: 18, return5yCagrPct: 12, expenseRatioPct: 0.5, aumCr: 20_000, riskLevel: "Moderate" }),
      [], new Map(), { return3y: 16, return5y: 13.7 },
    );
    expect(r.pillars[0].score).toBe(18);
    expect(r.pillars[2].score).toBe(22);
    expect(r.pillars[3].score).toBe(18);
    expect(r.score).toBe(77.3);
    expect(r.scoreCoverage).toBe(75);
  });
  test("1y-only window caps the performance pillar at 20/25", () => {
    const r = rankMutualFund(fund({ return1yPct: 20, return3yCagrPct: null, return5yCagrPct: null }), [], new Map(), NO_MED);
    expect(r.pillars[0].score).toBe(20);
  });
  test("holdings blend = 0.6·CS + 0.4·II per holding, weight-averaged, ×25/100", () => {

    const holdings: HoldingLite[] = [
      { stockName: "A", ticker: "A", weightPct: 10 },
      { stockName: "B", ticker: "B", weightPct: 5 },
    ];
    const m = new Map<string, StockAnalysisLite>([
      ["A", stockLite("A", 60, 80, null, null)],
      ["B", stockLite("B", null, 40, null, null)],
    ]);
    const r = rankMutualFund(fund({ return3yCagrPct: 12 }), holdings, m, { return3y: 10, return5y: null });
    expect(r.pillars[1].score).toBe(15.3);
  });
  test("costs rescale to /25 when one input is missing (15·25/15 = 25; 8·25/10 = 20)", () => {
    expect(rankMutualFund(fund({ expenseRatioPct: 0.2, aumCr: null }), [], new Map(), NO_MED).pillars[2].score).toBe(25);
    expect(rankMutualFund(fund({ expenseRatioPct: null, aumCr: 60_000 }), [], new Map(), NO_MED).pillars[2].score).toBe(20);
  });
  test("risk drawdown flag −6 (Very Low 23 − 6 = 17)", () => {
    const r = rankMutualFund(fund({ riskLevel: "Very Low", return1yPct: -20, return3yCagrPct: 5 }), [], new Map(), NO_MED);
    expect(r.pillars[3].score).toBe(17);
  });
  test("outlook labels: FAVOURABLE ≥62 growth, CAUTION <45 or rich-heavy; HIGH needs ≥6 holdings", () => {
    const holdings: HoldingLite[] = Array.from({ length: 4 }, (_, i) => ({ stockName: `S${i}`, ticker: `S${i}`, weightPct: 25 }));
    const mk = (verdicts: string[]) => {
      const m = new Map<string, StockAnalysisLite>();
      verdicts.forEach((v, i) => m.set(`S${i}`, stockLite(`S${i}`, null, null, 70, v)));
      return predictFundOutlook(fund(), holdings, m);
    };

    expect(mk(["EXPENSIVE", "EXPENSIVE", "EXPENSIVE", "FAIR"]).label).toBe("CAUTION");

    const fav = predictFundOutlook(
      fund(),
      [
        { stockName: "A", ticker: "A", weightPct: 40 },
        { stockName: "B", ticker: "B", weightPct: 35 },
        { stockName: "C", ticker: "C", weightPct: 25 },
      ],
      new Map<string, StockAnalysisLite>([
        ["A", stockLite("A", null, null, 70, "UNDERVALUED")],
        ["B", stockLite("B", null, null, 60, "FAIRLY VALUED")],
        ["C", stockLite("C", null, null, 65, "CHEAP")],
      ]),
    );
    expect(fav.label).toBe("FAVOURABLE");
    expect(fav.weightedGrowth).toBe(65.3);
    expect(fav.conviction).toBe("MEDIUM");
  });
  test("computeFundStats medians (even = mean of middle two) and sort nulls last BOTH directions", () => {
    const stats = computeFundStats([
      fund({ category: "Flexi Cap", return3yCagrPct: 10 }),
      fund({ category: "Flexi Cap", return3yCagrPct: 12 }),
      fund({ category: "Flexi Cap", return3yCagrPct: 15 }),
      fund({ category: "Flexi Cap", return3yCagrPct: 20 }),
    ]);
    expect(stats.byCategory[0].median3y).toBe(13.5);
    const list = [
      fund({ schemeName: "B", return3yCagrPct: 10 }),
      fund({ schemeName: "A", return3yCagrPct: null }),
      fund({ schemeName: "C", return3yCagrPct: 5 }),
    ];
    expect(sortMutualFunds(list, "return3y", "asc").map((f) => f.schemeName)).toEqual(["C", "B", "A"]);
    expect(sortMutualFunds(list, "return3y", "desc").map((f) => f.schemeName)).toEqual(["B", "C", "A"]);
    expect(bucketValuationVerdict("UNDERVALUED")).toBe("cheap");
    expect(bucketValuationVerdict("EXPENSIVE")).toBe("rich");
    expect(bucketValuationVerdict("FAIRLY VALUED")).toBe("fair");
  });
});

describe("AUDIT r2 · verified: forward-prediction compounding (NO annual/12 shortcut)", () => {
  test("monthlyDrift = (1+a/100)^(1/12) − 1 and compounds back exactly", () => {
    expect(monthlyDrift(12)).toBeCloseTo(Math.pow(1.12, 1 / 12) - 1, 12);
    expect((Math.pow(1 + monthlyDrift(12), 12) - 1) * 100).toBeCloseTo(12, 9);
    expect(monthlyDrift(0)).toBe(0);
  });
  test("full 12-month path, drift terms and √time bands (hand-computed case)", () => {
    const p = predictForward({
      ticker: "T", name: "T", price: 100, earningsCagrPct: 15, revenueCagrPct: 10,
      rocePct: 20, pe: 20, sectorMedianPe: 25, iiScore: 70, qualityScore: 60,
      orderMomentumPct: 8, orderWins12m: 4, scoreTrendPct: 3,
    });

    expect(p.fundamentalsRatePct).toBe(13);
    expect(p.valuationGapPct).toBe(25);
    expect(p.confidence).toBe("HIGH");

    expect(p.months[11].basePct).toBeCloseTo(32.3530950261, 6);
    expect(p.months[11].bearPct).toBeCloseTo(17.3530950261, 6);
    expect(p.months[11].bullPct).toBeCloseTo(47.3530950261, 6);
    expect(p.months[0].bullPct - p.months[0].basePct).toBeCloseTo(15 * Math.sqrt(1 / 12), 6);

    const s = p.swing!;
    expect(s.horizonMonths).toBe(2);
    expect(s.direction).toBe("bullish");

    expect(s.expectedMovePct).toBeCloseTo(4.7957000877, 6);
    const mhw = 15 * Math.sqrt(1 / 12);
    expect(s.entryZone![0]).toBeCloseTo(100 * (1 - 1.5 * mhw / 100), 6);
    expect(s.stopPrice).toBeCloseTo(100 * (1 - 2 * mhw / 100), 6);
    expect(s.riskRewardRatio).toBeCloseTo((s.targetPrice! - 100) / (100 - s.stopPrice!), 9);
  });
  test("bearish path: gap −37.5% clamps to −12%/yr and risk/reward stays positive", () => {
    const p = predictForward({
      ticker: "T", name: "T", price: 100, earningsCagrPct: -20, revenueCagrPct: -18,
      pe: 40, sectorMedianPe: 25, iiScore: 30, qualityScore: 30,
      orderMomentumPct: null, orderWins12m: null, scoreTrendPct: null, rocePct: null,
    });

    expect(p.months[11].basePct).toBeCloseTo(-35.2, 6);
    expect(p.swing!.direction).toBe("bearish");
    expect(p.swing!.riskRewardRatio!).toBeGreaterThan(0);
  });
  test("fund projection: weighted gross − expense, bands 10 + 12×unknown-share", () => {
    const f = projectFundForward({
      fundName: "F", category: "Flexi", expenseRatioPct: 1,
      holdings: [
        { name: "A", ticker: "A", weightPct: 60, expectedReturnPct: 20, valuationVerdict: null },
        { name: "B", ticker: "B", weightPct: 40, expectedReturnPct: 10, valuationVerdict: null },
      ],
    });
    expect(f.coveragePct).toBe(100);
    expect(f.conviction).toBe("HIGH");
    expect(f.months[11].basePct).toBeCloseTo(15, 6);
    expect(f.months[11].bullPct - f.months[11].basePct).toBeCloseTo(10, 6);
    const g = projectFundForward({
      fundName: "F", category: "Flexi", expenseRatioPct: 0,
      holdings: [
        { name: "A", ticker: "A", weightPct: 40, expectedReturnPct: 10, valuationVerdict: null },
        { name: "U", ticker: null, weightPct: 60, expectedReturnPct: null, valuationVerdict: null },
      ],
    });
    expect(g.months[11].bullPct - g.months[11].basePct).toBeCloseTo(10 + 12 * 0.6, 6);
    expect(g.conviction).toBe("MEDIUM");
  });
});

describe("AUDIT r2 · verified: planner math (annuity-due SIP, XIRR, position sizer)", () => {
  test("SIP FV is ANNUITY-DUE (start-of-month): ordinary × (1+i)", () => {
    const closed = 10_000 * 1.01 * (Math.pow(1.01, 12) - 1) / 0.01;
    expect(sipFutureValue(10_000, 12, 1)).toBeCloseTo(closed, 6);
    expect(sipFutureValue(10_000, 12, 1)).toBeCloseTo((10_000 * (Math.pow(1.01, 12) - 1) / 0.01) * 1.01, 6);
  });
  test("SIP annual step-up compounds every 12 instalments", () => {
    let fv = 0;
    const i = 10 / 100 / 12;
    for (let m = 0; m < 24; m++) fv = (fv + 10_000 * Math.pow(1.1, Math.floor(m / 12))) * (1 + i);
    expect(sipFutureValue(10_000, 10, 2, 10)).toBeCloseTo(fv, 6);
  });
  test("sipForGoal is the exact inverse (and 0-rate → target/n)", () => {
    expect(sipForGoal(128_093.3, 12, 1)).toBeCloseTo(10_000, 1);
    expect(sipForGoal(120_000, 0, 1)).toBe(10_000);
  });
  test("XIRR: act/365 day count, Newton + bisection agree with an independent solver", () => {

    const r = xirr([{ dateKey: "2020-01-01", amount: -1000 }, { dateKey: "2021-01-01", amount: 1100 }]);
    expect(r).toBeCloseTo((Math.pow(1.1, 365 / 366) - 1) * 100, 6);
    const flows = [
      { dateKey: "2020-01-01", amount: -1000 },
      { dateKey: "2020-07-01", amount: -500 },
      { dateKey: "2021-01-01", amount: 1800 },
    ];
    const d0 = Date.parse("2020-01-01T00:00:00Z") / 86_400_000;
    const rel = flows.map((f) => ({ t: (Date.parse(`${f.dateKey}T00:00:00Z`) / 86_400_000 - d0) / 365, a: f.amount }));
    const npv = (x: number) => rel.reduce((s, f) => s + f.a / Math.pow(1 + x, f.t), 0);
    let lo = -0.99, hi = 10;
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid;
    }
    expect(xirr(flows)).toBeCloseTo(((lo + hi) / 2) * 100, 4);
    const root = xirr(flows);
    expect(xirr(flows, 900)).toBeCloseTo(root as number, 9);
  });

  test("fixed-risk sizer: budget ÷ per-share risk, capital-capped, honest actual risk", () => {
    const normal = fixedRiskPosition(100_000, 2, 100, "long", 90)!;
    expect(normal.shares).toBe(200);
    expect(normal.riskAmount).toBe(2000);
    const capped = fixedRiskPosition(10_000, 50, 100, "long", 99.5)!;
    expect(capped.shares).toBe(100);
    expect(capped.amount).toBe(10_000);
    expect(capped.riskAmount).toBe(50);
    expect(fixedRiskPosition(100_000, 2, 100, "long", 110)).toBeNull();
  });
  test("lumpsum / invested-total basics", () => {
    expect(lumpsumFV(1000, 10, 2)).toBeCloseTo(1210, 9);
    expect(sipInvested(5000, 3)).toBe(180_000);
  });
});

describe("AUDIT r2 · verified: orders & order-impact percentages", () => {
  test("significance ladder: revenue primary, market cap only escalates", () => {
    expect(classifyOrderSignificance(12.5, 8)).toBe("SIGNIFICANT");
    expect(classifyOrderSignificance(25, 5)).toBe("VERY SIGNIFICANT");
    expect(classifyOrderSignificance(5, 15)).toBe("MODERATE");
    expect(classifyOrderSignificance(15, 12)).toBe("VERY SIGNIFICANT");
    expect(classifyOrderSignificance(null, 25)).toBe("DATA UNAVAILABLE");
  });
  test("order-book analysis: growth, CAGR, coverage ratios (hand-computed) + non-positive endpoint refusal", () => {
    const prof = {
      ticker: "T", name: "T", sector: "Industrials", industry: "x", companyType: "industrial",
      marketCapCr: 10_000, price: 100, moatScore: 5, dataProvenance: { asOf: "2026-01-15" },
    } as never;
    const fys = [
      { year: 2024, revenue: 4000, ebitda: 400, pat: 400, equity: 2000, totalDebt: 1000, cash: 200, receivables: 500, fiscalYear: "FY2024" },
      { year: 2025, revenue: 4400, ebitda: 440, pat: 440, equity: 2200, totalDebt: 1000, cash: 200, receivables: 550, fiscalYear: "FY2025" },
    ] as never[];
    const obYears = [
      { year: 2022, orderBookCr: 8000, orderIntakeCr: 5000, fiscalYear: "FY2022" },
      { year: 2023, orderBookCr: 9000, orderIntakeCr: 6000, fiscalYear: "FY2023" },
      { year: 2024, orderBookCr: 10_000, orderIntakeCr: 7000, fiscalYear: "FY2024" },
      { year: 2025, orderBookCr: 12_000, orderIntakeCr: 9000, fiscalYear: "FY2025" },
    ] as never[];
    const orders = [
      { orderValueCr: 500, executionMonths: 24, announcedOn: "2025-12-01", customer: "NTPC", customerType: "PSU", flaggedEstimate: false },
    ] as never[];
    const r = buildOrderBookAnalysis(prof, fys, orders, obYears);
    expect(r.orderBookGrowthPct).toBeCloseTo(20, 9);
    expect(r.orderBookCagrPct).toBeCloseTo((Math.pow(12_000 / 8000, 1 / 3) - 1) * 100, 9);
    expect(r.obToRevenuePct).toBeCloseTo((12_000 / 4400) * 100, 9);
    expect(r.intakeToRevenuePct).toBeCloseTo((9000 / 4400) * 100, 9);
    expect(r.revenueVisibilityYears).toBeCloseTo(12_000 / 4400, 9);
    expect(r.orders[0].significance).toBe("SIGNIFICANT");
    expect(r.orders[0].estimatedMarginPct).toBeCloseTo(10, 9);
    expect(r.recent12mValueCr).toBeCloseTo(500, 9);

    const bad = buildOrderBookAnalysis(prof, fys, [], [
      { year: 2022, orderBookCr: 8000, orderIntakeCr: null, fiscalYear: "FY2022" },
      { year: 2023, orderBookCr: 9000, orderIntakeCr: null, fiscalYear: "FY2023" },
      { year: 2024, orderBookCr: -100, orderIntakeCr: null, fiscalYear: "FY2024" },
    ] as never[]);
    expect(bad.orderBookCagrPct).toBeNull();
    expect(Number.isNaN(bad.orderBookCagrPct as number)).toBe(false);
  });
  test("even-recognition pacing (REAL code path): order 12.5% of revenue over 24 months → ~6.25%/yr", () => {

    const NOW = Date.UTC(2026, 2, 30);
    const financials = [2024, 2025, 2026].map((y) =>
      fy({ fiscalYear: `FY${y}`, year: y, revenue: 1000, ebit: 100, pat: 60, eps: 6, shares: 10 })
    );
    const r = buildOrderImpact({
      companyName: "Pacing Co",
      ticker: "PACE",
      orderValueCr: 125,
      receivedMs: NOW,
      executionMonths: 24,
      marketCapCr: 5000,
      financials,
      nowMs: NOW,
    });
    const base = r.growth.scenarios.find((s) => s.name === "BASE");
    expect(base).toBeDefined();
    const y1 = base?.years[0];

    expect(y1?.upliftPct).toBeCloseTo(6.25, 1);
    const y2 = base?.years[1];
    expect(y2?.upliftPct).toBeCloseTo(6.25, 1);

    const y3 = base?.years[2];
    expect(y3?.upliftPct).toBeCloseTo(0, 1);
  });
  test("timeline: 30.44-day months, elapsed capped at total, overdue detection", () => {
    const t0 = Date.UTC(2025, 0, 1);
    const t = orderTimeline(t0, 12, t0 + 6 * 30.44 * 86_400_000);
    expect(t.monthsTotal).toBe(12);
    expect(t.monthsElapsed!).toBeCloseTo(6, 2);
    expect(t.monthsRemaining!).toBeCloseTo(6, 2);
    expect(t.status).toBe("EXECUTING");
    expect(orderTimeline(t0, 12, t0 + 13 * 30.44 * 86_400_000).status).toBe("OVERDUE");
  });
  test("client concentration HHI = Σ share² (60/40 → 5200)", () => {
    const c = buildClientConcentration([
      { clientName: "A", valueCr: 600 },
      { clientName: "B", valueCr: 400 },
    ]);
    expect(c.hhi).toBe(5200);
    expect(c.topClients[0].share).toBeCloseTo(60, 9);
  });
});

describe("AUDIT r2 · verified: growth-potential factor ramps", () => {
  test("revenue CAGR ramp: 2× over 10y (7.18%/yr) → 7.2/15 at 1dp", () => {
    const fys = Array.from({ length: 11 }, (_, i) =>
      fy({ year: 2015 + i, revenue: 100 * Math.pow(2, i / 10), equity: 100, totalDebt: 50 }),
    );
    const r = buildGrowthPotential(profile(), fys, null, null);
    const rev = r.factors.find((f) => f.key === "rev-cagr")!;
    expect(rev.score).toBeCloseTo(Math.round(Math.min(1, (Math.pow(2, 0.1) - 1) * 100 / 15) * 15 * 10) / 10, 9);

    expect(r.factors.find((f) => f.key === "debt-capacity")!.score).toBeCloseTo(2.5, 9);

    expect(r.factors.find((f) => f.key === "opportunity")!.score).toBeCloseTo(3, 9);

    expect(r.max).toBe(100);
    expect(r.unavailableFactors).toContain("Management guidance");
  });
  test("capacity: 12% capex intensity + expansion vs 4% prior → full 10/10", () => {
    const fys = [4, 4, 4, 12, 12, 12].map((cx, i) => fy({ year: 2015 + i, revenue: 100, capex: cx, equity: 100, totalDebt: 0 }));
    const r = buildGrowthPotential(profile(), fys, null, null);
    expect(r.factors.find((f) => f.key === "capacity")!.score).toBeCloseTo(10, 9);
  });
  test("margin: latest 23% vs 5y avg 20% → ratio 1.15 → full 5/5", () => {
    const fys = [null, null, null, 19, 18, 23].map((eb, i) => fy({ year: 2015 + i, revenue: 100, ebitda: eb, equity: 100, totalDebt: 0 }));
    const r = buildGrowthPotential(profile(), fys, null, null);
    expect(r.factors.find((f) => f.key === "margin")!.score).toBeCloseTo(5, 9);
  });
});
