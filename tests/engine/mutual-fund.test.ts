import { describe, expect, test } from "bun:test";
import { fund } from "./fixtures";
import {
  amfiSchemeCategory,
  bucketValuationVerdict,
  computeFundStats,
  fundRankList,
  navHistoryStats,
  parseAmfiNavList,
  predictFundOutlook,
  rankMutualFund,
  sortMutualFunds,
  type CategoryMedians,
  type FundLite,
  type HoldingLite,
  type StockAnalysisLite,
} from "../../src/lib/engine/mutual-fund";

const NO_MED: CategoryMedians = { return3y: null, return5y: null };

function stock(ticker: string, partial: Partial<StockAnalysisLite> = {}): StockAnalysisLite {
  return {
    ticker,
    companyName: ticker + " Ltd",
    iiScore: null,
    compounderScore: null,
    growthPotentialScore: null,
    verdict: null,
    valuationVerdict: null,
    ...partial,
  };
}

function mapOf(...rows: StockAnalysisLite[]): Map<string, StockAnalysisLite> {
  return new Map(rows.map((r) => [r.ticker, r]));
}

const AMFI_6COL = [
  "Scheme Code;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date",
  " ",
  "Open Ended Schemes(Equity Scheme - Large Cap Fund)",
  " ",
  "HDFC Mutual Fund",
  " ",
  "119551;INF209K01Z9;-;HDFC Large Cap Fund;1023.45;04-Sep-2026",
  "119552;INF209K01Z0;-;HDFC Mid Cap Opportunities Fund;N.A.;04-Sep-2026",
  "119553;INF209K01Z1;-;HDFC Debt Cash Management Fund;21.5;05-Sept-2026",
].join("\r\n");

const AMFI_8COL = [
  "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date",
  " ",
  "Open Ended Schemes(Children's Fund - Childrens' Fund)",
  " ",
  "Axis Mutual Fund",
  " ",
  "135762;INF846K01WO1;-;Axis Children's Fund;Direct Plan;Growth Option;30.3228;04-Sep-2026",
  "106290;INF109K01KM3;-;ICICI Prudential Interval Fund - Annual Interval Plan - I;;;10.7894;26-Sep-2017",
  "0;; ;SBI Mutual Fund;;",
  "106291;INF109K01KN1;-;SBI Small Cap Fund;Direct Plan;Growth;abc;26-Sep-2017",
].join("\r\n");

describe("parseAmfiNavList — AMFI NAVAll.txt parser", () => {
  test("6-column legacy format: header + section + fund house + data rows, CRLF tolerated", () => {
    const rows = parseAmfiNavList(AMFI_6COL);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      schemeCode: "119551",
      schemeName: "HDFC Large Cap Fund",
      nav: 1023.45,
      navDate: "2026-09-04",
      fundHouse: "HDFC Mutual Fund",
    });
  });

  test("date normalization: 3-letter and 'Sept' months, ISO passthrough, raw on garbage", () => {
    const rows = parseAmfiNavList(AMFI_6COL);
    expect(rows[1].navDate).toBe("2026-09-05");
    const iso = parseAmfiNavList("Scheme Code;ISIN;ISIN2;Scheme Name;Net Asset Value;Date\n1;;-;X Fund;10;2026-09-04");
    expect(iso[0].navDate).toBe("2026-09-04");
    const raw = parseAmfiNavList("Scheme Code;ISIN;ISIN2;Scheme Name;Net Asset Value;Date\n1;;-;X Fund;10;whenever");
    expect(raw[0].navDate).toBe("whenever");
  });

  test("NAV non-numeric / non-positive rows are skipped", () => {
    const rows = parseAmfiNavList(AMFI_8COL);

    expect(rows).toHaveLength(2);
  });

  test("8-column current format: plan/option captured, empty plan/option stay null", () => {
    const rows = parseAmfiNavList(AMFI_8COL);
    expect(rows[0]).toMatchObject({
      schemeCode: "135762",
      schemeName: "Axis Children's Fund",
      nav: 30.3228,
      navDate: "2026-09-04",
      fundHouse: "Axis Mutual Fund",
      plan: "Direct Plan",
      option: "Growth Option",
    });
    expect(rows[1]).toMatchObject({
      schemeName: "ICICI Prudential Interval Fund - Annual Interval Plan - I",
      plan: null,
      option: null,
      nav: 10.7894,
      navDate: "2017-09-26",
    });
  });

  test("scheme-code-0 row is fund-house context, not a scheme", () => {
    const rows = parseAmfiNavList(AMFI_8COL);
    expect(rows.find((r) => r.schemeCode === "0")).toBeUndefined();
  });

  test("empty and garbage input → []", () => {
    expect(parseAmfiNavList("")).toEqual([]);
    expect(parseAmfiNavList("hello world")).toEqual([]);
    expect(parseAmfiNavList("random ; junk ; text ; everywhere")).toEqual([]);
  });
});

describe("amfiSchemeCategory — keyword classifier (documented map)", () => {
  const cases: Array<[string, string]> = [
    ["Quant ELSS Tax Saver Fund", "ELSS"],
    ["Mirae Asset Tax Saver Fund", "ELSS"],
    ["Kotak Large & Mid Cap Fund", "Large & Mid Cap"],
    ["ICICI Prudential Large and Mid Cap Fund", "Large & Mid Cap"],
    ["Axis Bluechip Fund", "Large Cap"],
    ["HDFC Mid Cap Opportunities Fund", "Mid Cap"],
    ["Nippon India Small Cap Fund", "Small Cap"],
    ["Testhouse Flexi Cap Fund", "Flexi Cap"],
    ["Nippon India Multi Cap Fund", "Multi Cap"],
    ["SBI Focused Equity Fund", "Focused"],
    ["ICICI Prudential Value Discovery Fund", "Value"],
    ["UTI Nifty 50 Index Fund", "Index"],
    ["ICICI Prudential Balanced Advantage Fund", "Hybrid"],
    ["Aditya Birla Sun Life Liquid Fund", "Liquid"],
    ["HDFC Corporate Bond Fund", "Debt"],
    ["ICICI Prudential Gilt Fund", "Debt"],
    ["Franklin India Short-Term Income Plan", "Debt"],
    ["Axis Long Term Equity Fund", "Equity"],
    ["Nippon India Growth Fund", "Other"],
    ["Tata Retirement Fund", "Other"],
  ];
  for (const [name, expected] of cases) {
    test(`"${name}" → ${expected}`, () => {
      expect(amfiSchemeCategory(name, null)).toBe(expected);
    });
  }
  test("empty name falls back to the fund house text, else Other", () => {
    expect(amfiSchemeCategory("", "Axis Mutual Fund")).toBe("Other");
    expect(amfiSchemeCategory("", null)).toBe("Other");
  });
});

describe("rankMutualFund — pillar nulls", () => {
  test("no returns at all → PERFORMANCE null (never fabricated)", () => {
    const r = rankMutualFund(fund({ return1yPct: null, return3yCagrPct: null, return5yCagrPct: null }), [], mapOf(), NO_MED);
    const perf = r.pillars.find((p) => p.label === "PERFORMANCE")!;
    expect(perf.score).toBeNull();
    expect(perf.why).toContain("No disclosed returns");
  });

  test("no holdings → HOLDINGS QUALITY null, holdingsQuality all-zero/null", () => {
    const r = rankMutualFund(fund(), [], mapOf(), NO_MED);
    const hq = r.pillars.find((p) => p.label === "HOLDINGS QUALITY")!;
    expect(hq.score).toBeNull();
    expect(r.holdingsQuality).toMatchObject({ analysedCount: 0, unresolvedCount: 0, weightedIi: null, weightedCompounder: null, weightedGrowth: null });
  });

  test("all four pillars null → fundScore null (insufficient data)", () => {
    const bare = fund({ aumCr: null, expenseRatioPct: null, riskLevel: null });
    const r = rankMutualFund(bare, [], mapOf(), NO_MED);
    expect(r.pillars.every((p) => p.score == null)).toBe(true);
    expect(r.score).toBeNull();
  });
});

describe("rankMutualFund — holdings quality weighted math (verified by hand)", () => {

  const holdings: HoldingLite[] = [
    { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 10 },
    { stockName: "Reliance", ticker: "RELIANCE", weightPct: 5 },
  ];
  const stockMap = mapOf(
    stock("HDFCBANK", { compounderScore: 80, iiScore: null }),
    stock("RELIANCE", { compounderScore: 60, iiScore: null }),
  );

  test("weighted compounder 73.3, pillar 18.3, why cites top contributors by weight", () => {
    const r = rankMutualFund(fund({ aumCr: null, expenseRatioPct: null }), holdings, stockMap, NO_MED);
    const hq = r.pillars.find((p) => p.label === "HOLDINGS QUALITY")!;
    expect(r.holdingsQuality.weightedCompounder).toBe(73.3);
    expect(r.holdingsQuality.weightedIi).toBeNull();
    expect(hq.score).toBe(18.3);
    expect(hq.why).toContain("HDFCBANK 10% (CS 80)");
    expect(hq.why).toContain("RELIANCE 5% (CS 60)");

    expect(r.score).toBeNull();
    expect(r.scoreCoverage).toBe(25);
  });

  test("60/40 blend when both CS and II present: weighted CS 73.3 / II 63.3, blended pillar 17.3", () => {
    const sm = mapOf(
      stock("HDFCBANK", { compounderScore: 80, iiScore: 70 }),
      stock("RELIANCE", { compounderScore: 60, iiScore: 50 }),
    );
    const r = rankMutualFund(fund({ aumCr: null, expenseRatioPct: null }), holdings, sm, NO_MED);

    expect(r.holdingsQuality.weightedCompounder).toBe(73.3);
    expect(r.holdingsQuality.weightedIi).toBe(63.3);
    const hq = r.pillars.find((p) => p.label === "HOLDINGS QUALITY")!;
    expect(hq.score).toBe(17.3);
  });

  test("coverage below 40% → pillar NULL with an insufficient-coverage note", () => {
    const mix: HoldingLite[] = [
      { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 10 },
      { stockName: "Unknown Co", ticker: null, weightPct: 20 },
      { stockName: "Also Unknown", ticker: "NOPE", weightPct: 3 },
    ];
    const r = rankMutualFund(fund({ aumCr: null, expenseRatioPct: null }), mix, stockMap, NO_MED);
    const hq = r.pillars.find((p) => p.label === "HOLDINGS QUALITY")!;
    expect(hq.score).toBeNull();
    expect(hq.why).toContain("Insufficient coverage");
    expect(r.holdingsQuality.analysedCount).toBe(1);
    expect(r.holdingsQuality.unresolvedCount).toBe(2);
  });
});

describe("rankMutualFund — performance bands", () => {
  test("3y/5y vs category medians (excess bands), averaged", () => {

    const r = rankMutualFund(fund({ return3yCagrPct: 18.4, return5yCagrPct: 16 }), [], mapOf(), { return3y: 15.1, return5y: 15 });
    const perf = r.pillars.find((p) => p.label === "PERFORMANCE")!;
    expect(perf.score).toBe(18);
    expect(perf.why).toContain("+3.3pp");
  });

  test("only 1y available → short-window note and cap at 20/25", () => {
    const r = rankMutualFund(fund({ return1yPct: 40 }), [], mapOf(), NO_MED);
    const perf = r.pillars.find((p) => p.label === "PERFORMANCE")!;
    expect(perf.score).toBe(20);
    expect(perf.why).toContain("SHORT WINDOW");
    expect(perf.why).toContain("capped at 20/25");
  });

  test("no category median → absolute bands, stated in why", () => {
    const r = rankMutualFund(fund({ return3yCagrPct: 12 }), [], mapOf(), NO_MED);
    const perf = r.pillars.find((p) => p.label === "PERFORMANCE")!;
    expect(perf.score).toBe(21);
    expect(perf.why).toContain("no category median — absolute bands");
  });

  test("severe underperformance lands in the bottom band", () => {
    const r = rankMutualFund(fund({ return3yCagrPct: 2 }), [], mapOf(), { return3y: 20, return5y: null });
    const perf = r.pillars.find((p) => p.label === "PERFORMANCE")!;
    expect(perf.score).toBe(4);
  });
});

describe("rankMutualFund — costs & scale bands", () => {
  test("≤0.3% + moderate AUM → full 25", () => {
    const r = rankMutualFund(fund({ expenseRatioPct: 0.25, aumCr: 12_000 }), [], mapOf(), NO_MED);
    const c = r.pillars.find((p) => p.label === "COSTS & SCALE")!;
    expect(c.score).toBe(25);
    expect(c.why).toContain("DIRECT-plan norms");
  });

  test(">1.2% + tiny AUM → poor with closure-risk note", () => {
    const r = rankMutualFund(fund({ expenseRatioPct: 1.5, aumCr: 200 }), [], mapOf(), NO_MED);
    const c = r.pillars.find((p) => p.label === "COSTS & SCALE")!;
    expect(c.score).toBe(9);
    expect(c.why).toContain("closure/merge risk");
  });

  test("very large AUM gets the agility note", () => {
    const r = rankMutualFund(fund({ expenseRatioPct: 0.5, aumCr: 80_000 }), [], mapOf(), NO_MED);
    const c = r.pillars.find((p) => p.label === "COSTS & SCALE")!;
    expect(c.score).toBe(20);
    expect(c.why).toContain("agility");
  });

  test("single input missing → the other rescaled to /25", () => {
    const a = rankMutualFund(fund({ expenseRatioPct: 0.6, aumCr: null }), [], mapOf(), NO_MED);
    expect(a.pillars.find((p) => p.label === "COSTS & SCALE")!.score).toBe(20);
    const b = rankMutualFund(fund({ expenseRatioPct: null, aumCr: 10_000 }), [], mapOf(), NO_MED);
    expect(b.pillars.find((p) => p.label === "COSTS & SCALE")!.score).toBe(25);
  });

  test("both missing → NULL", () => {
    const r = rankMutualFund(fund({ expenseRatioPct: null, aumCr: null }), [], mapOf(), NO_MED);
    expect(r.pillars.find((p) => p.label === "COSTS & SCALE")!.score).toBeNull();
  });

  test("B — the turnover-cost drag estimate: printed beside TER, never folded into the score", () => {

    const withT = rankMutualFund(fund({ expenseRatioPct: 0.6, aumCr: 12_000, portfolioTurnoverPct: 80 }), [], mapOf(), NO_MED);
    const c = withT.pillars.find((p) => p.label === "COSTS & SCALE")!;
    expect(c.why).toContain("Portfolio turnover 80% p.a.");
    expect(c.why).toContain("drag estimate 0.24%");
    expect(c.why).toContain("0.30% per full turn");
    expect(c.why).toContain("all-in annual drag ≈ 0.84%");
    expect(c.why).toContain("ESTIMATE");

    const without = rankMutualFund(fund({ expenseRatioPct: 0.6, aumCr: 12_000 }), [], mapOf(), NO_MED);
    expect(c.score).toBe(without.pillars.find((p) => p.label === "COSTS & SCALE")!.score);
    expect(c.score).toBe(22);

    const hidden = rankMutualFund(fund({ expenseRatioPct: 0.6, aumCr: 12_000, portfolioTurnoverPct: null }), [], mapOf(), NO_MED);
    expect(hidden.pillars.find((p) => p.label === "COSTS & SCALE")!.why).toContain("turnover undisclosed");

    const bare = rankMutualFund(fund({ expenseRatioPct: null, aumCr: null, portfolioTurnoverPct: 120 }), [], mapOf(), NO_MED);
    expect(bare.pillars.find((p) => p.label === "COSTS & SCALE")!.why).toContain("drag estimate 0.36%");
    expect(bare.pillars.find((p) => p.label === "COSTS & SCALE")!.score).toBeNull();
  });
});

describe("rankMutualFund — risk discipline", () => {
  test("Very High label + 1y drawdown vs positive 3y → inconsistency flag", () => {
    const r = rankMutualFund(fund({ riskLevel: "Very High", return1yPct: -20, return3yCagrPct: 12 }), [], mapOf(), NO_MED);
    const rd = r.pillars.find((p) => p.label === "RISK DISCIPLINE")!;
    expect(rd.score).toBe(2);
    expect(rd.why).toContain("inconsistency flag");
    expect(rd.why).toContain("flagged — very high risk label");
  });

  test("Low label, no returns → label-only conservative score", () => {
    const r = rankMutualFund(fund({ riskLevel: "Low" }), [], mapOf(), NO_MED);
    const rd = r.pillars.find((p) => p.label === "RISK DISCIPLINE")!;
    expect(rd.score).toBe(22);
    expect(rd.why).toContain("conservative labelling");
  });

  test("riskLevel AND returns both missing → NULL", () => {
    const r = rankMutualFund(fund({ riskLevel: null }), [], mapOf(), NO_MED);
    expect(r.pillars.find((p) => p.label === "RISK DISCIPLINE")!.score).toBeNull();
  });

  test("riskLevel undisclosed + behaviour-only drawdown flag", () => {
    const r = rankMutualFund(fund({ riskLevel: null, return1yPct: -18, return3yCagrPct: 9 }), [], mapOf(), NO_MED);
    const rd = r.pillars.find((p) => p.label === "RISK DISCIPLINE")!;
    expect(rd.score).toBe(8);
  });
});

describe("rankMutualFund — fundScore rescale to /100 of available max", () => {
  test("3 of 4 pillars score → sum/75 rescaled ×100", () => {

    const r = rankMutualFund(
      fund({ return3yCagrPct: 18.4, return5yCagrPct: 16, expenseRatioPct: 0.58, aumCr: 12_000, riskLevel: "Moderate" }),
      [],
      mapOf(),
      { return3y: 15.1, return5y: 15 },
    );
    expect(r.score).toBe(77.3);
    expect(r.max).toBe(100);

    expect(r.pillars.find((p) => p.label === "HOLDINGS QUALITY")!.score).toBeNull();
  });
});

describe("predictFundOutlook — MODEL ESTIMATE", () => {
  const holdings: HoldingLite[] = [
    { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 25 },
    { stockName: "ICICI Bank", ticker: "ICICIBANK", weightPct: 25 },
    { stockName: "Reliance", ticker: "RELIANCE", weightPct: 25 },
  ];

  test("< 3 analysed holdings → INSUFFICIENT DATA, LOW conviction, honest thesis", () => {
    const o = predictFundOutlook(fund(), holdings.slice(0, 2), mapOf(stock("HDFCBANK", { growthPotentialScore: 70 })));
    expect(o.label).toBe("INSUFFICIENT DATA");
    expect(o.conviction).toBe("LOW");
    expect(o.thesis).toContain("MODEL ESTIMATE");
    expect(o.thesis).toContain("insufficient data");
  });

  test("coverage below 30% → INSUFFICIENT DATA", () => {
    const mix: HoldingLite[] = [
      { stockName: "A", ticker: "AAA", weightPct: 10 },
      { stockName: "B", ticker: "BBB", weightPct: 5 },
      { stockName: "C", ticker: "CCC", weightPct: 2 },
      { stockName: "Unknown", ticker: null, weightPct: 40 },
    ];
    const sm = mapOf(stock("AAA"), stock("BBB"), stock("CCC"));
    const o = predictFundOutlook(fund(), mix, sm);

    expect(o.label).toBe("INSUFFICIENT DATA");
  });

  test("FAVOURABLE: strong weighted growth + non-rich mix; thesis cites top holding", () => {
    const sm = mapOf(
      stock("HDFCBANK", { companyName: "HDFC Bank", growthPotentialScore: 72, compounderScore: 78, valuationVerdict: "Cheap" }),
      stock("ICICIBANK", { growthPotentialScore: 70, valuationVerdict: "Fair" }),
      stock("RELIANCE", { growthPotentialScore: 68, valuationVerdict: "Fair" }),
    );
    const o = predictFundOutlook(fund(), holdings, sm);
    expect(o.label).toBe("FAVOURABLE");
    expect(o.conviction).toBe("MEDIUM");
    expect(o.weightedGrowth).toBe(70);
    expect(o.valuationMix).toEqual({ cheap: 1, fair: 2, rich: 0 });
    expect(o.thesis).toContain("HDFC Bank 25%");
    expect(o.thesis).toContain("MODEL ESTIMATE");
  });

  test("conviction HIGH needs coverage ≥60% AND ≥6 analysed holdings", () => {
    const hs: HoldingLite[] = Array.from({ length: 8 }, (_, i) => ({ stockName: `S${i}`, ticker: `T${i}`, weightPct: 10 }));
    const sm = mapOf(...Array.from({ length: 8 }, (_, i) => stock(`T${i}`, { growthPotentialScore: 60 })));
    const o = predictFundOutlook(fund(), hs, sm);
    expect(o.conviction).toBe("HIGH");
  });

  test("conviction capped at MEDIUM when coverage < 60% (honest uncertainty)", () => {
    const hs: HoldingLite[] = Array.from({ length: 6 }, (_, i) => ({ stockName: `S${i}`, ticker: `T${i}`, weightPct: 10 }));
    hs.push({ stockName: "Unknown Co", ticker: null, weightPct: 45 });
    const sm = mapOf(...Array.from({ length: 6 }, (_, i) => stock(`T${i}`, { growthPotentialScore: 60 })));
    const o = predictFundOutlook(fund(), hs, sm);
    expect(o.conviction).toBe("MEDIUM");
  });

  test("rich-heavy mix → CAUTION even with strong growth", () => {
    const sm = mapOf(
      stock("HDFCBANK", { growthPotentialScore: 75, valuationVerdict: "Expensive" }),
      stock("ICICIBANK", { growthPotentialScore: 74, valuationVerdict: "Richly valued" }),
      stock("RELIANCE", { growthPotentialScore: 73, valuationVerdict: "Cheap" }),
    );
    const o = predictFundOutlook(fund(), holdings, sm);
    expect(o.label).toBe("CAUTION");
    expect(o.valuationMix).toEqual({ cheap: 1, fair: 0, rich: 2 });
  });

  test("weak weighted growth (<45) → CAUTION", () => {
    const sm = mapOf(
      stock("HDFCBANK", { growthPotentialScore: 40 }),
      stock("ICICIBANK", { growthPotentialScore: 42 }),
      stock("RELIANCE", { growthPotentialScore: 44 }),
    );
    const o = predictFundOutlook(fund(), holdings, sm);
    expect(o.label).toBe("CAUTION");
    expect(o.weightedGrowth).toBe(42);
  });

  test("no valuation verdicts on file → valuationMix null, thesis says so", () => {
    const sm = mapOf(stock("HDFCBANK", { growthPotentialScore: 55 }), stock("ICICIBANK", { growthPotentialScore: 55 }), stock("RELIANCE", { growthPotentialScore: 55 }));
    const o = predictFundOutlook(fund(), holdings, sm);
    expect(o.valuationMix).toBeNull();
    expect(o.label).toBe("NEUTRAL");
    expect(o.thesis).toContain("not on file");
  });

  test("bucketValuationVerdict keyword buckets", () => {
    expect(bucketValuationVerdict("Cheap")).toBe("cheap");
    expect(bucketValuationVerdict("Potentially undervalued")).toBe("cheap");
    expect(bucketValuationVerdict("Fair")).toBe("fair");
    expect(bucketValuationVerdict("Expensive")).toBe("rich");
    expect(bucketValuationVerdict("Richly valued")).toBe("rich");
    expect(bucketValuationVerdict("Cannot assess")).toBeNull();
    expect(bucketValuationVerdict(null)).toBeNull();
  });
});

describe("sortMutualFunds — 7 keys, nulls last in BOTH directions", () => {
  const funds: FundLite[] = [
    fund({ schemeName: "Alpha Fund", fundScore: 80, return3yCagrPct: 15, return5yCagrPct: 12, aumCr: 5_000, expenseRatioPct: 0.9, return1yPct: 10 }),
    fund({ schemeName: "Null Fund", fundScore: null, return3yCagrPct: null, return5yCagrPct: null, aumCr: null, expenseRatioPct: null, return1yPct: null }),
    fund({ schemeName: "Charly Fund", fundScore: 60, return3yCagrPct: 20, return5yCagrPct: 18, aumCr: 20_000, expenseRatioPct: 0.4, return1yPct: 25 }),
  ];
  const names = (list: FundLite[]) => list.map((f) => f.schemeName);

  test("score desc → nulls last", () => {
    expect(names(sortMutualFunds(funds, "score", "desc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("score asc → nulls STILL last", () => {
    expect(names(sortMutualFunds(funds, "score", "asc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
  });
  test("return3y both directions → nulls last", () => {
    expect(names(sortMutualFunds(funds, "return3y", "desc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "return3y", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("return5y both directions → nulls last", () => {
    expect(names(sortMutualFunds(funds, "return5y", "desc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "return5y", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("return1y both directions → nulls last", () => {
    expect(names(sortMutualFunds(funds, "return1y", "desc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "return1y", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("aum both directions → nulls last", () => {
    expect(names(sortMutualFunds(funds, "aum", "desc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "aum", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("expense both directions → nulls last (asc = cheapest first)", () => {
    expect(names(sortMutualFunds(funds, "expense", "asc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "expense", "desc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });
  test("name asc/desc (no nulls possible)", () => {
    expect(names(sortMutualFunds(funds, "name", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "name", "desc"))).toEqual(["Null Fund", "Charly Fund", "Alpha Fund"]);
  });
  test("sorting never mutates the input", () => {
    const before = names(funds);
    sortMutualFunds(funds, "score", "desc");
    expect(names(funds)).toEqual(before);
  });
});

describe("sortMutualFunds — v1.7.10 keys (nav · risk · house · inception), nulls last in BOTH directions", () => {
  const funds: FundLite[] = [
    fund({ schemeName: "Alpha Fund", nav: 120, riskLevel: "High", fundHouse: "Zeta AMC", inceptionDateKey: "2015-06-01" }),
    fund({ schemeName: "Null Fund", nav: null, riskLevel: null, fundHouse: null, inceptionDateKey: null }),
    fund({ schemeName: "Charly Fund", nav: 80, riskLevel: "Low", fundHouse: "Alpha AMC", inceptionDateKey: "2020-03-31" }),
  ];
  const names = (list: FundLite[]) => list.map((f) => f.schemeName);

  test("nav both directions → nulls last", () => {
    expect(names(sortMutualFunds(funds, "nav", "desc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "nav", "asc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
  });

  test("risk rank (Low→…→Very High), nulls/unknown last in both directions", () => {
    const graded: FundLite[] = [
      fund({ schemeName: "Very High Fund", riskLevel: "Very High" }),
      fund({ schemeName: "Low Fund", riskLevel: "Low" }),
      fund({ schemeName: "Moderate Fund", riskLevel: "Moderate" }),
      fund({ schemeName: "Weird Grade Fund", riskLevel: "Some exotic grade" }),
    ];
    expect(names(sortMutualFunds(graded, "risk", "asc"))).toEqual(["Low Fund", "Moderate Fund", "Very High Fund", "Weird Grade Fund"]);
    expect(names(sortMutualFunds(graded, "risk", "desc"))).toEqual(["Very High Fund", "Moderate Fund", "Low Fund", "Weird Grade Fund"]);
    expect(names(sortMutualFunds(funds, "risk", "asc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
  });

  test("house A→Z both directions, empty house last", () => {
    expect(names(sortMutualFunds(funds, "house", "asc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "house", "desc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
  });

  test("inception both directions → nulls last (asc = oldest first) — REAL production ISO dateKeys", () => {

    expect(names(sortMutualFunds(funds, "inception", "asc"))).toEqual(["Alpha Fund", "Charly Fund", "Null Fund"]);
    expect(names(sortMutualFunds(funds, "inception", "desc"))).toEqual(["Charly Fund", "Alpha Fund", "Null Fund"]);

    expect(names(sortMutualFunds(funds, "inception", "asc"))).not.toEqual(names(sortMutualFunds(funds, "inception", "desc")));
  });

  test("inception orders by the FULL ISO dateKey — same-year launches order by month/day, never by name", () => {
    const sameYear: FundLite[] = [
      fund({ schemeName: "A Late Launch", inceptionDateKey: "2010-12-15" }),
      fund({ schemeName: "B Early Launch", inceptionDateKey: "2010-01-05" }),
      fund({ schemeName: "C Mid Launch", inceptionDateKey: "2010-07-01" }),
    ];
    expect(names(sortMutualFunds(sameYear, "inception", "asc"))).toEqual(["B Early Launch", "C Mid Launch", "A Late Launch"]);
    expect(names(sortMutualFunds(sameYear, "inception", "desc"))).toEqual(["A Late Launch", "C Mid Launch", "B Early Launch"]);
  });
});

describe("fundRankList — rank 1-based, score desc, nulls last", () => {
  const funds: FundLite[] = [
    fund({ schemeName: "A Fund", return3yCagrPct: 15, return5yCagrPct: 12 }),
    fund({ schemeName: "B Fund", aumCr: null, expenseRatioPct: null }),
    fund({ schemeName: "C Fund", return3yCagrPct: 10, return5yCagrPct: 8 }),
  ];
  const holdingsByFund = new Map<string, HoldingLite[]>([
    ["A Fund", [{ stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 10 }, { stockName: "Reliance", ticker: "RELIANCE", weightPct: 5 }]],
    ["C Fund", [{ stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 8 }]],
  ]);
  const stockMap = mapOf(stock("HDFCBANK", { compounderScore: 80 }), stock("RELIANCE", { compounderScore: 60 }));
  const medians = new Map<string, CategoryMedians>([["Large Cap", { return3y: 12, return5y: 10 }]]);

  test("rank is 1-based, ordered by fresh engine score with nulls last", () => {
    const ranked = fundRankList(funds, holdingsByFund, stockMap, medians);
    expect(ranked.map((f) => f.rank)).toEqual([1, 2, 3]);

    expect(ranked[0].score).toBe(73.3);
    expect(ranked[0].schemeName).toBe("A Fund");

    expect(ranked[2].schemeName).toBe("B Fund");
    expect(ranked[2].score).toBeNull();
  });

  test("category medians looked up per fund category, missing → nulls", () => {
    const ranked = fundRankList(
      [fund({ schemeName: "X", category: "Small Cap", return3yCagrPct: 9 })],
      new Map(),
      mapOf(),
      medians,
    );

    expect(ranked[0].score).toBe(65.3);
  });
});

describe("computeFundStats — medians and null-honesty", () => {
  const funds: FundLite[] = [
    fund({ schemeName: "A", category: "Large Cap", tier: "deep", return3yCagrPct: 15, expenseRatioPct: 0.6, fundScore: 70 }),
    fund({ schemeName: "B", category: "Large Cap", tier: "listed", return3yCagrPct: 20, expenseRatioPct: 0.8 }),
    fund({ schemeName: "C", category: "Large Cap", tier: "listed", return3yCagrPct: 10, expenseRatioPct: null, fundScore: 55 }),
    fund({ schemeName: "D", category: "Mid Cap", tier: "deep", return3yCagrPct: null, expenseRatioPct: 1.0, fundScore: null }),
  ];

  test("total, deepCount, per-category counts and median 3y, expense median, top fund", () => {
    const s = computeFundStats(funds);
    expect(s.total).toBe(4);
    expect(s.deepCount).toBe(2);
    const large = s.byCategory.find((c) => c.category === "Large Cap")!;
    expect(large.count).toBe(3);
    expect(large.median3y).toBe(15);
    const mid = s.byCategory.find((c) => c.category === "Mid Cap")!;
    expect(mid.count).toBe(1);
    expect(mid.median3y).toBeNull();
    expect(s.medianExpenseRatio).toBe(0.8);
    expect(s.topFund?.schemeName).toBe("A");
  });

  test("empty input → honest zeros, no fake top fund", () => {
    const s = computeFundStats([]);
    expect(s.total).toBe(0);
    expect(s.deepCount).toBe(0);
    expect(s.medianExpenseRatio).toBeNull();
    expect(s.topFund).toBeNull();
  });
});

describe("rankMutualFund — MIN_SCORE_COVERAGE (the math-honesty rule)", () => {
  const holdings: HoldingLite[] = [
    { stockName: "HDFC Bank", ticker: "HDFCBANK", weightPct: 10 },
    { stockName: "Reliance", ticker: "RELIANCE", weightPct: 5 },
  ];
  const sm = mapOf(
    stock("HDFCBANK", { compounderScore: 80, iiScore: null }),
    stock("RELIANCE", { compounderScore: 60, iiScore: null }),
  );

  test("one 25/25 pillar alone → score NULL even though the rescale would be 100", () => {

    const r = rankMutualFund(fund({ aumCr: 600, expenseRatioPct: null, return3yCagrPct: null }), [], mapOf(), NO_MED);
    expect(r.pillars.find((p) => p.label === "COSTS & SCALE")?.score).toBe(25);
    expect(r.score).toBeNull();
    expect(r.scoreCoverage).toBe(25);
  });

  test("exactly the threshold (2 pillars, 50/100) → score publishes", () => {

    const r = rankMutualFund(
      fund({ aumCr: 600, expenseRatioPct: null, riskLevel: "Low" }),
      [],
      mapOf(),
      NO_MED,
    );
    const scored = r.pillars.filter((p) => p.score != null);
    expect(scored.length).toBe(2);
    expect(r.scoreCoverage).toBe(50);
    expect(r.score).toBe(94);
  });

  test("two pillars but only 25+0? — a null pillar never counts twice", () => {

    const r = rankMutualFund(fund({ aumCr: null, expenseRatioPct: null, riskLevel: null }), holdings, sm, NO_MED);
    expect(r.scoreCoverage).toBe(25);
    expect(r.score).toBeNull();
  });

  test("all four pillars scored → coverage 100, plain rescale", () => {
    const r = rankMutualFund(
      fund({ aumCr: 10_000, expenseRatioPct: 0.6, return3yCagrPct: 15, riskLevel: "Low" }),
      holdings,
      sm,
      { return3y: 10, return5y: null },
    );
    expect(r.scoreCoverage).toBe(100);
    expect(r.score).not.toBeNull();
  });

  test("every pillar null → coverage 0, score null", () => {
    const r = rankMutualFund(fund({ aumCr: null, expenseRatioPct: null }), [], mapOf(), NO_MED);
    expect(r.scoreCoverage).toBe(0);
    expect(r.score).toBeNull();
  });
});

describe("navHistoryStats — tracked-NAV math (pure, null-honest)", () => {
  test("empty and single-point series stay null-honest", () => {
    expect(navHistoryStats([]).points).toBe(0);
    expect(navHistoryStats([]).absReturnPct).toBeNull();
    const one = navHistoryStats([{ dateKey: "2026-09-04", nav: 14.5464 }]);
    expect(one.points).toBe(1);
    expect(one.firstDateKey).toBe("2026-09-04");
    expect(one.days).toBeNull();
    expect(one.absReturnPct).toBeNull();
    expect(one.cagrPct).toBeNull();
    expect(one.minNav).toBe(14.5464);
  });

  test("two points 10 days apart → absolute return yes, annualised NO (<30d)", () => {
    const s = navHistoryStats([
      { dateKey: "2026-09-01", nav: 100 },
      { dateKey: "2026-09-11", nav: 101 },
    ]);
    expect(s.points).toBe(2);
    expect(s.days).toBe(10);
    expect(s.absReturnPct).toBeCloseTo(1, 6);
    expect(s.cagrPct).toBeNull();
  });

  test("a full year +10% → absReturn 10 and cagr ~10.0 (365.25/365 day-count)", () => {
    const s = navHistoryStats([
      { dateKey: "2025-09-01", nav: 100 },
      { dateKey: "2026-09-01", nav: 110 },
    ]);
    expect(s.days).toBe(365);
    expect(s.absReturnPct).toBeCloseTo(10, 6);
    expect(s.cagrPct).toBeCloseTo(10.007181, 4);
  });

  test("garbage points are filtered, ordering preserved, min/max honest", () => {
    const s = navHistoryStats([
      { dateKey: "not-a-date", nav: 500 },
      { dateKey: "2026-09-01", nav: 100 },
      { dateKey: "2026-09-21", nav: 90 },
    ]);
    expect(s.points).toBe(2);
    expect(s.minNav).toBe(90);
    expect(s.maxNav).toBe(100);
    expect(s.absReturnPct).toBeCloseTo(-10, 6);
  });
});
