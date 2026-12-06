import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { GrowwSchemeHit } from "../../src/lib/market-data/groww-funds";

const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const GROWW_PATH = require.resolve("../../src/lib/market-data/groww-funds");
for (const p of [CACHE_PATH, GROWW_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const { cacheClear } = await import("../../src/lib/market-data/cache");
const {
  getGrowwFundHoldings,
  growwStockTicker,
  parseGrowwMfPage,
  parseGrowwRiskLabel,
  pickHoldingsSource,
} = await import("../../src/lib/market-data/groww-funds");

const { parseFundLaunchDate, fundTitleOverlap, pickSchemeHit } = await import(
  "../../src/lib/market-data/mf-sources"
);

const PPFCF_HOLDINGS = [
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "HDFC Bank Ltd", nature_name: "EQUITY", sector_name: "Financial", instrument_name: "Equity", rating: null, market_value: 11201.8423, corpus_per: 7.54693626, market_cap: null, rating_market_cap: null, stock_search_id: "hdfc-bank-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Power Grid Corporation of India Ltd", nature_name: "EQUITY", sector_name: "Energy & Utilities", instrument_name: "Equity", rating: null, market_value: 8869.2476, corpus_per: 5.97541409, market_cap: null, rating_market_cap: null, stock_search_id: "power-grid-corporation-of-india-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "ITC Ltd", nature_name: "EQUITY", sector_name: "Consumer Staples", instrument_name: "Equity", rating: null, market_value: 8523.8711, corpus_per: 5.74272608, market_cap: null, rating_market_cap: null, stock_search_id: "itc-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "ICICI Bank Ltd", nature_name: "EQUITY", sector_name: "Financial", instrument_name: "Equity", rating: null, market_value: 8256.0304, corpus_per: 5.5622757, market_cap: null, rating_market_cap: null, stock_search_id: "icici-bank-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Coal India Ltd", nature_name: "EQUITY", sector_name: "Materials", instrument_name: "Equity", rating: null, market_value: 7282.5858, corpus_per: 4.9064439, market_cap: null, rating_market_cap: null, stock_search_id: "coal-india-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Bajaj Holdings & Investment Ltd", nature_name: "EQUITY", sector_name: "Financial", instrument_name: "Equity", rating: null, market_value: 7205.8404, corpus_per: 4.85473878, market_cap: null, rating_market_cap: null, stock_search_id: "bajaj-holdings-investment-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Net Receivables", nature_name: "CASH", sector_name: "Unspecified", instrument_name: "Net Receivables", rating: null, market_value: 6824.2951, corpus_per: 4.59768298, market_cap: null, rating_market_cap: null, stock_search_id: null },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Alphabet Inc Forgn. Eq (GOOGL)", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Foreign - Equity", rating: null, market_value: 6422.2829, corpus_per: 4.32683825, market_cap: null, rating_market_cap: null, stock_search_id: null },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "HCL Technologies Ltd", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Equity", rating: null, market_value: 6285.1344, corpus_per: 4.23443818, market_cap: null, rating_market_cap: null, stock_search_id: "hcl-technologies-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Kotak Mahindra Bank Ltd", nature_name: "EQUITY", sector_name: "Financial", instrument_name: "Equity", rating: null, market_value: 6034.6047, corpus_per: 4.06565061, market_cap: null, rating_market_cap: null, stock_search_id: "kotak-mahindra-bank-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Mahindra & Mahindra Ltd", nature_name: "EQUITY", sector_name: "Consumer Discretionary", instrument_name: "Equity", rating: null, market_value: 5646.4038, corpus_per: 3.80411083, market_cap: null, rating_market_cap: null, stock_search_id: "mahindra-mahindra-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Infosys Ltd", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Equity", rating: null, market_value: 4829.9991, corpus_per: 3.25408039, market_cap: null, rating_market_cap: null, stock_search_id: "infosys-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Bharti Airtel Ltd", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Equity", rating: null, market_value: 4490.6498, corpus_per: 3.02545304, market_cap: null, rating_market_cap: null, stock_search_id: "bharti-airtel-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Tata Consultancy Services Ltd", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Equity", rating: null, market_value: 4187.3029, corpus_per: 2.82108132, market_cap: null, rating_market_cap: null, stock_search_id: "tata-consultancy-services-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Maruti Suzuki India Ltd", nature_name: "EQUITY", sector_name: "Consumer Discretionary", instrument_name: "Equity", rating: null, market_value: 4147.0688, corpus_per: 2.79397469, market_cap: null, rating_market_cap: null, stock_search_id: "maruti-suzuki-india-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Axis Bank Ltd", nature_name: "EQUITY", sector_name: "Financial", instrument_name: "Equity", rating: null, market_value: 4139.9746, corpus_per: 2.78919517, market_cap: null, rating_market_cap: null, stock_search_id: "axis-bank-ltd" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Embassy Office Parks REIT", nature_name: "REALEST", sector_name: "Real Estate", instrument_name: "Real Estate Investment Trusts", rating: null, market_value: 3648.9931, corpus_per: 2.45840975, market_cap: null, rating_market_cap: null, stock_search_id: "embassy-office-parks-reit" },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Amazon. com Inc. (USA) Forgn. Eq (AMZN)", nature_name: "EQUITY", sector_name: "Consumer Discretionary", instrument_name: "Foreign - Equity", rating: null, market_value: 3604.0426, corpus_per: 2.42812557, market_cap: null, rating_market_cap: null, stock_search_id: null },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Microsoft Corportion (US) Forgn. Eq (MSFT)", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Foreign - Equity", rating: null, market_value: 3250.7345, corpus_per: 2.19009386, market_cap: null, rating_market_cap: null, stock_search_id: null },
  { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Facebook Co Forgn. Eq (FB)", nature_name: "EQUITY", sector_name: "Technology", instrument_name: "Foreign - Equity", rating: null, market_value: 3140.0211, corpus_per: 2.11550372, market_cap: null, rating_market_cap: null, stock_search_id: null },
];

const PPFCF_MF_DATA = {
  scheme_name: "Testhouse Flexi Cap Fund Direct Growth",
  scheme_code: "122639",
  fund_name: "Testhouse Flexi Cap Fund",
  fund_house: "PPFAS Mutual Fund",
  fund_manager: "Eshaan Testkar, Aarav Testkar, Chirag Testhta",
  launch_date: "24-May-2013",
  expense_ratio: "0.69",
  aum: 148429.00447496,
  portfolio_turnover: 30,
  category: "Equity",
  sub_category: "Flexi Cap",
  benchmark_name: "NIFTY 500 Total Return Index",
  nfo_risk: "Moderately High Riskometer",
  search_id: "testhouse-long-term-value-fund-direct-growth",
  plan_type: "Direct",
  scheme_type: "Growth",
  return_stats: [{ scheme_code: "122639", return1y: -2.11, return3y: 13.33, return5y: 12.2, risk: "Very High" }],
  sip_return: { return5y: 12.12166994650353 },
  holdings: PPFCF_HOLDINGS,
};

const PPFCF_SEARCH = {
  content: [
    { id: "testhouse-long-term-value-fund-direct-growth", scheme_code: "122639", title: "Testhouse Flexi Cap Fund", entity_type: "Scheme" },
  ],
};

function fundPageHtml(mf: Record<string, unknown>): string {
  return (
    "<!DOCTYPE html><html><head>" +
    `<script id="__NEXT_DATA__" type="application/json" nonce="yGc72WtfjZluHrzqSK5LRuUxurmD/vd7I9ej86ZY998=" crossorigin="">${JSON.stringify({
      props: { pageProps: { mfServerSideData: mf } },
    })}</script>` +
    '</head><body><div id="__next"></div></body></html>'
  );
}

const PPFCF_PAGE_URL = "https://groww.in/mutual-funds/testhouse-long-term-value-fund-direct-growth";

describe("parseGrowwMfPage — the REAL PPFCF page", () => {
  test("equity filter + weight mapping + ALL holdings kept + sector passthrough", () => {
    const data = parseGrowwMfPage(fundPageHtml(PPFCF_MF_DATA), PPFCF_PAGE_URL);
    expect(data).not.toBeNull();

    expect(data!.holdings).toHaveLength(18);
    expect(data!.holdings[0]).toEqual({
      stockName: "HDFC Bank Ltd",
      weightPct: 7.54693626,
      marketValueCr: 11201.8423,
      sector: "Financial",
      nature: "EQUITY",
      instrument: "Equity",
      stockSearchId: "hdfc-bank-ltd",
    });

    const w = data!.holdings.map((h) => h.weightPct);
    expect([...w].sort((a, b) => b - a)).toEqual(w);

    expect(data!.holdings.some((h) => h.stockName.includes("Net Receivables"))).toBe(false);
    expect(data!.holdings.some((h) => h.stockName.includes("REIT"))).toBe(false);

    expect(data!.holdings.some((h) => h.stockName.startsWith("Alphabet"))).toBe(true);
  });

  test("facts mapping — every scalar honestly extracted, nothing invented", () => {
    const data = parseGrowwMfPage(fundPageHtml(PPFCF_MF_DATA), PPFCF_PAGE_URL)!;
    expect(data.schemeName).toBe("Testhouse Flexi Cap Fund Direct Growth");
    expect(data.amfiCode).toBe("122639");
    expect(data.fundHouse).toBe("PPFAS Mutual Fund");
    expect(data.aumCr).toBe(148429.00447496);
    expect(data.expenseRatioPct).toBe(0.69);
    expect(data.return1yPct).toBe(-2.11);
    expect(data.return3yCagrPct).toBe(13.33);
    expect(data.return5yCagrPct).toBe(12.2);
    expect(data.returnSiP5yXirrPct).toBe(12.12166994650353);
    expect(data.riskLevel).toBe("Moderately High");
    expect(data.fundManager).toBe("Eshaan Testkar, Aarav Testkar, Chirag Testhta");
    expect(data.inceptionDateKey).toBe("2013-05-24");
    expect(data.portfolioTurnoverPct).toBe(30);
    expect(data.benchmarkName).toBe("NIFTY 500 Total Return Index");
    expect(data.portfolioDateKey).toBe("2026-07-30");
    expect(data.sourceUrl).toBe(PPFCF_PAGE_URL);
  });

  test("synthetic guards (row SHAPES verified live): futures + non-positive weights dropped", () => {

    const rows = [
      ...PPFCF_HOLDINGS,
      { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "JSW Energy Limited August 2026 Future", nature_name: "EQUITY", sector_name: "Energy & Utilities", instrument_name: "Futures", rating: null, market_value: -0.36, corpus_per: -0.00024227, market_cap: null, rating_market_cap: null, stock_search_id: null },
      { scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "Lupin Limited August 2026 Future", nature_name: "EQUITY", sector_name: "Healthcare", instrument_name: "Futures", rating: null, market_value: 0.5, corpus_per: 0.0009, market_cap: null, rating_market_cap: null, stock_search_id: null },
    ];
    const data = parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, holdings: rows }), PPFCF_PAGE_URL)!;
    expect(data.holdings).toHaveLength(18);
    expect(data.holdings.some((h) => h.stockName.includes("Future"))).toBe(false);
    expect(data.holdings.some((h) => h.weightPct <= 0)).toBe(false);
  });

  test("v4.16.6 NO CAP: 450 disclosed equity rows → ALL 450 kept (the old 400 junk-guard is deleted)", () => {

    const many = Array.from({ length: 432 }, (_, i) => ({
      scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z",
      company_name: `Index Constituent ${i} Ltd`, nature_name: "EQUITY", sector_name: "Financial",
      instrument_name: "Equity", rating: null, market_value: 10, corpus_per: 0.01,
      market_cap: null, rating_market_cap: null, stock_search_id: null,
    }));
    const data = parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, holdings: [...PPFCF_HOLDINGS, ...many] }), PPFCF_PAGE_URL)!;
    expect(data.holdings).toHaveLength(450);
  });

  test("ALL holdings kept with more than 15 equity rows (owner rule — never top-N)", () => {

    const extra = Array.from({ length: 5 }, (_, i) => ({
      scheme_code: "122639", portfolio_date: "2026-07-30T18:30:00.000Z",
      company_name: `Synthetic Small Cap ${i} Ltd`, nature_name: "EQUITY", sector_name: "Financial",
      instrument_name: "Equity", rating: null, market_value: 10, corpus_per: 0.05 + i * 0.01,
      market_cap: null, rating_market_cap: null, stock_search_id: null,
    }));
    const data = parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, holdings: [...PPFCF_HOLDINGS, ...extra] }), PPFCF_PAGE_URL)!;
    expect(data.holdings).toHaveLength(23);

    expect(data.holdings.filter((h) => h.stockName.startsWith("Synthetic")).length).toBe(5);
  });

  test("missing fact fields stay NULL — never zeros, never guessed", () => {
    const sparse = {
      holdings: PPFCF_HOLDINGS.slice(0, 3),

    };
    const data = parseGrowwMfPage(fundPageHtml(sparse), PPFCF_PAGE_URL)!;
    expect(data.holdings).toHaveLength(3);
    expect(data.aumCr).toBeNull();
    expect(data.expenseRatioPct).toBeNull();
    expect(data.return1yPct).toBeNull();
    expect(data.return3yCagrPct).toBeNull();
    expect(data.return5yCagrPct).toBeNull();
    expect(data.returnSiP5yXirrPct).toBeNull();
    expect(data.riskLevel).toBeNull();
    expect(data.fundManager).toBeNull();
    expect(data.inceptionDateKey).toBeNull();
    expect(data.portfolioTurnoverPct).toBeNull();
    expect(data.benchmarkName).toBeNull();
  });

  test("nfo_risk missing → the return_stats risk label is the honest fallback", () => {
    const data = parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, nfo_risk: null }), PPFCF_PAGE_URL)!;
    expect(data.riskLevel).toBe("Very High");
  });

  test("junk risk labels are rejected, not coerced", () => {
    expect(parseGrowwRiskLabel("Super Duper Risk")).toBeNull();
    expect(parseGrowwRiskLabel(42)).toBeNull();
    expect(parseGrowwRiskLabel("Very High Riskometer")).toBe("Very High");
    expect(parseGrowwRiskLabel("Low")).toBe("Low");
  });
});

describe("parseGrowwMfPage — failure → null (LLM path stays the fallback)", () => {
  test("no __NEXT_DATA__ script (bot-walled page) → null", () => {
    expect(parseGrowwMfPage("<!DOCTYPE html><html><body>Access denied</body></html>", PPFCF_PAGE_URL)).toBeNull();
  });
  test("broken JSON inside __NEXT_DATA__ → null", () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{not json</script>';
    expect(parseGrowwMfPage(html, PPFCF_PAGE_URL)).toBeNull();
  });
  test("no mfServerSideData → null", () => {
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: {} } })}</script>`;
    expect(parseGrowwMfPage(html, PPFCF_PAGE_URL)).toBeNull();
  });
  test("empty holdings array → null (nothing disclosed)", () => {
    expect(parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, holdings: [] }), PPFCF_PAGE_URL)).toBeNull();
  });
  test("all-debt portfolio → null (no equity rows to analyse)", () => {
    const debtOnly = [
      { scheme_code: "1", portfolio_date: "2026-07-30T18:30:00.000Z", company_name: "HDFC Bank Ltd", nature_name: "DEBT", sector_name: "Financial", instrument_name: "Commercial Paper", rating: "A1+", market_value: 100, corpus_per: 9.9, market_cap: null, rating_market_cap: null, stock_search_id: null },
    ];
    expect(parseGrowwMfPage(fundPageHtml({ ...PPFCF_MF_DATA, holdings: debtOnly }), PPFCF_PAGE_URL)).toBeNull();
  });
});

describe("parseFundLaunchDate (shared) — launch_date formats Groww serves", () => {
  test("verified formats", () => {
    expect(parseFundLaunchDate("24-May-2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("2013-05-24")).toBe("2013-05-24");
    expect(parseFundLaunchDate("24/05/2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("May 2013")).toBe("2013-01-01");
    expect(parseFundLaunchDate(null)).toBeNull();
    expect(parseFundLaunchDate("not a date")).toBeNull();
  });
});

describe("fundTitleOverlap (shared) — the misattribution guard", () => {
  test("identical titles score 1, disjoint score 0", () => {
    expect(fundTitleOverlap("Testhouse Flexi Cap Fund", "Testhouse Flexi Cap Fund")).toBe(1);
    expect(fundTitleOverlap("Quant Small Cap Fund", "Aditya Birla Sun Life ELSS")).toBe(0);

    expect(fundTitleOverlap("Quant Small Cap Fund", "HDFC Defence Fund")).toBeLessThan(0.55);
  });
  test("the live misfire case: 'HDFC Top 100 Fund' vs Groww's top hit scores BELOW the bar", () => {

    expect(fundTitleOverlap("HDFC Top 100 Fund", "HDFC Nifty Top 20 Equal Weight Index Fund")).toBeLessThan(0.55);
    expect(fundTitleOverlap("HDFC Top 100 Fund", "HDFC Large Cap Fund")).toBeLessThan(0.55);
  });
});

describe("pickSchemeHit (shared, schemeCode accessor) — AMFI code exact match beats title match", () => {
  const hits: GrowwSchemeHit[] = [
    { id: "wrong-fund-direct-growth", schemeCode: "999999", title: "Testhouse Flexi Cap Fund" },
    { id: "right-fund-direct-growth", schemeCode: "122639", title: "Something Unrelated" },
  ];
  test("exact AMFI code wins over the better title", () => {
    expect(pickSchemeHit(hits, "122639", "Testhouse Flexi Cap Fund", (h) => h.schemeCode)?.id).toBe("right-fund-direct-growth");
  });
  test("no code supplied (or no code hit) → best title ≥ 0.55 wins", () => {
    expect(pickSchemeHit(hits, null, "Testhouse Flexi Cap Fund", (h) => h.schemeCode)?.id).toBe("wrong-fund-direct-growth");
    expect(pickSchemeHit(hits, "000000", "Testhouse Flexi Cap Fund", (h) => h.schemeCode)?.id).toBe("wrong-fund-direct-growth");
  });
  test("no code match + only weak titles → null (never a blind top hit)", () => {
    const weak: GrowwSchemeHit[] = [
      { id: "hdfc-nifty-top-20-equal-weight-index-fund-direct-growth", schemeCode: "153405", title: "HDFC Nifty Top 20 Equal Weight Index Fund" },
    ];
    expect(pickSchemeHit(weak, "118919", "HDFC Top 100 Fund", (h) => h.schemeCode)).toBeNull();
  });
  test("empty hit list → null", () => {
    expect(pickSchemeHit([] as GrowwSchemeHit[], "122639", "Testhouse Flexi Cap Fund", (h) => h.schemeCode)).toBeNull();
  });
});

describe("pickHoldingsSource — Groww-first decision (task 10-b)", () => {
  const fullFacts = {
    aumCr: 148429, expenseRatioPct: 0.69, return1yPct: -2.11, return3yCagrPct: 13.33,
    return5yCagrPct: 12.2, returnSiP5yXirrPct: 12.12, riskLevel: "Moderately High",
    fundManager: "Eshaan Testkar", inceptionDateKey: "2013-05-24",
    holdings: PPFCF_HOLDINGS,
  };

  test("Groww null → LLM path, LLM required", () => {
    const d = pickHoldingsSource(null);
    expect(d).toEqual({ holdingsSource: "llm", llmNeeded: true, missingFactFields: 9 });
  });
  test("Groww thin (<3 holdings) → LLM path", () => {
    const d = pickHoldingsSource({ ...fullFacts, holdings: PPFCF_HOLDINGS.slice(0, 2) });
    expect(d.holdingsSource).toBe("llm");
    expect(d.llmNeeded).toBe(true);
  });
  test("Groww full (≥3 holdings, all facts) → groww source, NO LLM call", () => {
    const d = pickHoldingsSource(fullFacts);
    expect(d.holdingsSource).toBe("groww");
    expect(d.llmNeeded).toBe(false);
    expect(d.missingFactFields).toBe(0);
  });
  test("Groww missed 2 fact fields → ONE LLM backfill call", () => {
    const d = pickHoldingsSource({ ...fullFacts, return1yPct: null, riskLevel: null });
    expect(d.holdingsSource).toBe("groww");
    expect(d.llmNeeded).toBe(true);
    expect(d.missingFactFields).toBe(2);
  });
  test("Groww missed exactly 1 fact field → LLM skipped (not worth a call)", () => {
    const d = pickHoldingsSource({ ...fullFacts, riskLevel: null });
    expect(d.llmNeeded).toBe(false);
    expect(d.missingFactFields).toBe(1);
  });
  test("llmFacts already covering the missing fields → no call needed", () => {
    const d = pickHoldingsSource({ ...fullFacts, return1yPct: null, riskLevel: null }, { return1yPct: 3.2, riskLevel: "High" });
    expect(d.holdingsSource).toBe("groww");
    expect(d.llmNeeded).toBe(false);
    expect(d.missingFactFields).toBe(2);
  });
  test("llmFacts covering only one of two gaps → one gap left is below the ≥2 bar", () => {
    const d = pickHoldingsSource({ ...fullFacts, return1yPct: null, riskLevel: null }, { riskLevel: "High" });
    expect(d.llmNeeded).toBe(false);
    expect(d.missingFactFields).toBe(2);
  });
});

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchCalls.length = 0;
  cacheClear("groww:");
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push({ url: u, init });
    if (fetchImpl) return fetchImpl(u, init);
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const htmlRes = (html: string, status = 200) =>
  new Response(html, { status, headers: { "Content-Type": "text/html" } });

describe("getGrowwFundHoldings — the search → page flow", () => {
  test("happy path: exact AMFI code hit → fund page → structured holdings", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/search/v1/entity")) {
        expect(url).toContain("q=Testhouse%20Flexi%20Cap%20Fund");
        expect(url).toContain("type=scheme");
        return jsonRes(PPFCF_SEARCH);
      }
      if (url.endsWith("/mutual-funds/testhouse-long-term-value-fund-direct-growth")) {
        return htmlRes(fundPageHtml(PPFCF_MF_DATA));
      }
      return new Response("404 page not found", { status: 404 });
    };
    const data = await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund");
    expect(data).not.toBeNull();
    expect(data!.holdings).toHaveLength(18);
    expect(data!.holdings[0].stockName).toBe("HDFC Bank Ltd");
    expect(data!.amfiCode).toBe("122639");
    expect(fetchCalls.map((c) => c.url)).toEqual([
      "https://groww.in/v1/api/search/v1/entity?q=Testhouse%20Flexi%20Cap%20Fund&page=0&size=10&type=scheme",
      "https://groww.in/mutual-funds/testhouse-long-term-value-fund-direct-growth",
    ]);

    for (const c of fetchCalls) {
      const headers = new Headers(c.init?.headers);
      expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
      expect(headers.get("Accept")).toBeTruthy();
    }
  });

  test("success is cached 12h — a second call does not refetch", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/search/v1/entity")) return jsonRes(PPFCF_SEARCH);
      if (url.includes("/mutual-funds/")) return htmlRes(fundPageHtml(PPFCF_MF_DATA));
      return new Response("404 page not found", { status: 404 });
    };
    await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund");
    const callsAfterFirst = fetchCalls.length;
    const again = await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund");
    expect(fetchCalls.length).toBe(callsAfterFirst);
    expect(again!.holdings).toHaveLength(18);
  });

  test("search returns nothing → null, page never fetched", async () => {
    fetchImpl = async () => jsonRes({ content: [] });
    const data = await getGrowwFundHoldings("122639", "Obscure Fund");
    expect(data).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });

  test("no trustworthy hit (weak titles, no code match) → null, page never fetched", async () => {
    fetchImpl = async () =>
      jsonRes({ content: [{ id: "hdfc-nifty-top-20-equal-weight-index-fund-direct-growth", scheme_code: "153405", title: "HDFC Nifty Top 20 Equal Weight Index Fund", entity_type: "Scheme" }] });
    const data = await getGrowwFundHoldings("118919", "HDFC Top 100 Fund");
    expect(data).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });

  test("page 404 → null AND the failure is not cached (next call retries)", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/search/v1/entity")) return jsonRes(PPFCF_SEARCH);
      return new Response("404 page not found", { status: 404 });
    };
    expect(await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund")).toBeNull();
    const callsAfterFirst = fetchCalls.length;
    expect(await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund")).toBeNull();
    expect(fetchCalls.length).toBeGreaterThan(callsAfterFirst);
  });

  test("5xx on the page → one retry, then success", async () => {
    let pageCalls = 0;
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/search/v1/entity")) return jsonRes(PPFCF_SEARCH);
      pageCalls++;
      if (pageCalls === 1) return new Response("bad gateway", { status: 502 });
      return htmlRes(fundPageHtml(PPFCF_MF_DATA));
    };
    const data = await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund");
    expect(data).not.toBeNull();
    expect(pageCalls).toBe(2);
  });

  test("nfo- hits are filtered (NFO pages carry no portfolio)", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/search/v1/entity")) {
        return jsonRes({
          content: [
            { id: "nfo-testhouse-long-term-value-fund-direct-growth", scheme_code: "122639", title: "Testhouse Flexi Cap Fund", entity_type: "Scheme" },
            { id: "testhouse-long-term-value-fund-direct-growth", scheme_code: "122639", title: "Testhouse Flexi Cap Fund", entity_type: "Scheme" },
          ],
        });
      }
      return htmlRes(fundPageHtml(PPFCF_MF_DATA));
    };
    const data = await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund");
    expect(data).not.toBeNull();
    expect(fetchCalls[1].url).not.toContain("nfo-");
  });

  test("network error everywhere → null, never a throw", async () => {
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    expect(await getGrowwFundHoldings("122639", "Testhouse Flexi Cap Fund")).toBeNull();
  });
});

describe("growwStockTicker — the bounded ticker fallback", () => {
  test("exact Groww-id match → NSE scrip code (uppercase)", async () => {
    fetchImpl = async (url) => {
      expect(url).toContain("type=stock");
      expect(url).toContain("q=Zydus%20Lifesciences%20Ltd");

      return jsonRes({
        content: [
          { entity_type: "Stocks", id: "cadila-healthcare-ltd", nse_scrip_code: "ZYDUSLIFE", title: "Zydus Lifesciences Ltd." },
          { entity_type: "ETF", id: "cadila-healthcare-ltd", nse_scrip_code: "WRONG" },
        ],
      });
    };
    expect(await growwStockTicker("Zydus Lifesciences Ltd", "cadila-healthcare-ltd")).toBe("ZYDUSLIFE");
  });

  test("id mismatch → null (never a fuzzy guess)", async () => {
    fetchImpl = async () =>
      jsonRes({ content: [{ entity_type: "Stocks", id: "some-other-company-ltd", nse_scrip_code: "OTHER" }] });
    expect(await growwStockTicker("Zydus Lifesciences Ltd", "cadila-healthcare-ltd")).toBeNull();
  });

  test("unreachable → null, not cached (retried next call)", async () => {
    fetchImpl = async () => new Response("error code: 502", { status: 502 });
    expect(await growwStockTicker("Zydus Lifesciences Ltd", "cadila-healthcare-ltd")).toBeNull();
    expect(await growwStockTicker("Zydus Lifesciences Ltd", "cadila-healthcare-ltd")).toBeNull();
    expect(fetchCalls.length).toBe(4);
  });

  test("guard clauses: too-short inputs → null without fetching", async () => {
    expect(await growwStockTicker("Ab", "ab")).toBeNull();
    expect(fetchCalls).toHaveLength(0);
  });
});
