import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SchemeHit, SourcedFundFacts } from "../../src/lib/market-data/mf-sources";

const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const MF_PATH = require.resolve("../../src/lib/market-data/mf-sources");
for (const p of [CACHE_PATH, MF_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const { cacheClear } = await import("../../src/lib/market-data/cache");
const {
  MF_STRUCTURED_ADAPTERS,
  buildHoldings,
  fundTitleOverlap,
  getAdvisorkhojFundFacts,
  getEtMoneyFundFacts,
  getPaisabazaarFundFacts,
  getTickertapeMfFacts,
  paisabazaarOverlap,
  parseAdvisorkhojFundPage,
  parseAdvisorkhojPortfolioJson,
  parseEtAmcDirectory,
  parseEtAmcFundList,
  parseEtFundManagerWidget,
  parseEtMoneyFactsheet,
  parseEtTrailingReturnsWidget,
  parseFundLaunchDate,
  parsePaisabazaarFundPage,
  parseRiskLevelLabel,
  parseTickertapeMfPage,
  pickAdvisorkhojScheme,
  pickEtSchemeHit,
  pickPaisabazaarSitemapHit,
  pickSchemeHit,
  pickTickertapeSitemapHit,
  servedFieldsOf,
  slugToFundTitle,
  toSitemapCandidates,
} = await import("../../src/lib/market-data/mf-sources");

const FUND = "Testhouse Flexi Cap Fund";
const AMFI = "122639";

const TT_PPROPS = {
  securitySummary: {
    meta: {
      name: "Testhouse Flexi Cap Fund",
      isin: "INF879O01027",
      amc: "PPFAS Asset Management Pvt. Ltd.",
      plan: "Direct",
      benchmarkIndex: "NIFTY 500 - TRI",
      subsector: "Flexi Cap Fund",
      riskClassification: "Very High",
      option: "Growth",
      fullName: "Testhouse Flexi Cap Fund - Growth - Direct Plan",
      inceptionDate: "1369353600",
      camsCode: "PP001ZG",
    },
  },
  mfPageFaq: {
    ratios: { expRatio: 0.69, aum: 148429.0035, ret1y: -2.112717175518047, sharpe: -0.7016532476943295 },
    returns: [
      { duration: "1y", title: "1 Year Returns", value: -2.112717175518047 },
      { duration: "3y", title: "3 Year Returns", value: 13.343903882163822 },
      { duration: "5y", title: "5 Year Returns", value: 12.216548222457146 },
    ],
    launchDate: "2013-05-24T00:00:00.000Z",
  },
  fundManagers: [
    { fmCode: 474, name: "Aarav Testkar" },
    { fmCode: 698, name: "Bhavan Testachandani" },
    { fmCode: 563, name: "Chirag Testhta" },
    { fmCode: 988, name: "Devika Testiya" },
  ],
  holdingsGraph: {
    currentAllocation: [
      { type: "Equity", title: "HDFC Bank Limited", rating: "Equity", sid: "HDBK", ticker: "HDFCBANK", slug: "/stocks/hdfc-bank-HDBK", latest: 7.54693626977021, change3m: -0.39219687152311966 },
      { type: "Equity", title: "Power Grid Corporation of India Limited", rating: "Equity", sid: "PGRD", ticker: "POWERGRID", slug: "/stocks/power-grid-corporation-of-india-PGRD", latest: 5.9754140975554, change3m: -1.0134768500900898 },
      { type: "Equity", title: "ITC Ltd", rating: "Equity", sid: "ITC", ticker: "ITC", slug: "/stocks/itc-ITC", latest: 5.74272608385463, change3m: 0.3093117181057199 },
      { type: "Equity", title: "ICICI Bank Limited", rating: "Equity", sid: "ICBK", ticker: "ICICIBANK", slug: "/stocks/icici-bank-ICBK", latest: 5.56227570442457, change3m: 0.6461577894947297 },
      { type: "Equity", title: "Coal India Limited", rating: "Equity", sid: "COAL", ticker: "COALINDIA", slug: "/stocks/coal-india-COAL", latest: 4.90644390804658, change3m: -1.04182739046872 },
      { type: "Equity", title: "Bajaj Holdings and Investment Ltd", rating: "Equity", sid: "BJAT", ticker: "BAJAJHLDNG", slug: "/stocks/bajaj-holdings-and-investment-BJAT", latest: 4.85473878425654, change3m: 0.44437414647439955 },

      { type: "Others", title: "TRP_030826", rating: "Cash", sid: null, ticker: null, slug: null, latest: 4.39325027200631, change3m: 4.39325027200631 },
      { type: "Others", title: "Embassy Office Parks REIT", rating: "REITs & InvITs", sid: null, ticker: null, slug: null, latest: 2.45840975412868, change3m: -0.052247724081590174 },
      { type: "Others", title: "Testhouse Liquid Fund- Direct Plan- Growth", rating: "MFU", sid: null, ticker: null, slug: null, latest: 0.887801486856981, change3m: 0.423913276705764 },
      { type: "Debt", title: "Axis Bank Limited (11/08/2026)", rating: "CRISIL A1+", sid: null, ticker: null, slug: null, latest: 0.420347428930896, change3m: -0.03224684491753799 },

      { type: "Equity", title: "SYNTHETIC Negative Weight Ltd", rating: "Equity", sid: null, ticker: null, slug: null, latest: -0.5, change3m: null },
      { type: "Equity", title: "SYNTHETIC Junk Weight Ltd", rating: "Equity", sid: null, ticker: "JUNK", slug: null, latest: "n/a", change3m: null },
    ],
    assetAllocationHistory: [
      { date: 1782777600000, holdings: [{ assetClass: "Treasury Bills", value: 0.45566297368050923 }] },
      { date: 1785456000000, holdings: [{ assetClass: "Treasury Bills", value: 0.45566297368050923 }] },
    ],
  },
};

function ttPageHtml(props: Record<string, unknown>): string {
  return (
    '<!DOCTYPE html><html lang="en-US"><head><meta charSet="utf-8"/>' +
    '<title>Testhouse Flexi Cap Fund: NAV, Performance, Returns</title>' +
    `<script id="__NEXT_DATA__" type="application/json" nonce="aGVsbG8=" crossorigin="">${JSON.stringify({
      props: { pageProps: props },
    })}</script>` +
    "</head><body><div id=\"__next\"></div></body></html>"
  );
}

const TT_PAGE_URL = "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fund-M_PARO";

function ttSitemapXml(): string {
  const real = [
    "https://www.tickertape.in/mutualfunds/testhouse-elss-tax-saver-fund-M_TSHA",
    "https://www.tickertape.in/mutualfunds/testhouse-liquid-fundm-idcw-payout-M_TSHG",
    "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fund-M_PARO",
    "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fundidcw-payout-M_PAAH",
    "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fundidcw-M_PAAK",
    "https://www.tickertape.in/mutualfunds/aditya-birla-sl-special-opp-fundidcw-reinv-M_ADIY",
  ];
  const pad = Array.from({ length: 100 }, (_, i) => `https://www.tickertape.in/mutualfunds/synthetic-scheme-${i}-M_SYN${i}`);
  return (
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [...real, ...pad].map((u) => `<url><loc>${u}</loc><lastmod>2026-09-05</lastmod></url>`).join("") +
    "</urlset>"
  );
}

const ET_AMC_DIR_HTML =
  '<!DOCTYPE html><html><body><div class="eachAMCDataBox">' +
  '<a href="https://economictimes.indiatimes.com/ppfas-mutual-fund/mutual_funds_search/amcid-287.cms" data-ga="click"><h3>PPFAS Mutual Fund</h3></a>' +
  "</div></body></html>";

function etAmcFundListHtml(): string {
  const real = [
    { name: "Testhouse Flexi Cap Fund Direct-Growth", url: "/mf/testhouse-flexi-cap-fund-direct-growth/mffactsheet/schemeid-19701.cms" },
    { name: "Testhouse Flexi Cap Fund Regular-Growth", url: "/mf/testhouse-flexi-cap-fund-regular-growth/mffactsheet/schemeid-19699.cms" },
  ];
  const pad = Array.from({ length: 100 }, (_, i) => ({
    name: `Synthetic Scheme ${i} Direct-Growth`,
    url: `/mf/synthetic-scheme-${i}-direct-growth/mffactsheet/schemeid-${10000 + i}.cms`,
  }));
  return (
    "<html><body><table>" +
    [...real, ...pad].map((s) => `<a href="${s.url}">${s.name}</a>`).join("") +
    "</table></body></html>"
  );
}

const ET_FACTSHEET_HTML =
  "<!DOCTYPE html><html><head>" +
  "<title>Testhouse Flexi Cap Fund Direct-Growth (₹ 90.53) - NAV, Reviews &amp; Asset Allocation - The Economic Times</title>" +
  "</head><body>" +
  "<div>Assets under Management worth of Rs 148429.0 crore as on Jul 31, 2026. The expense ratio of the fund is 0.69% for Direct plan.</div>" +
  "<div>Launch Date: May 24, 2013</div>" +
  "<div>Riskometer Very High Type Open</div>" +
  "<ul><li><h3>Top Stock Holdings</h3></li><li data-url=\"/mf_top_sector_holdings.cms?schemeid=19701\"><h3>Sector Holdings in MF</h3></li></ul>" +
  '<div class="table_view"><table class="table"><tr><th>Company</th><th>Sector</th><th>Asset (%)</th><th>3Y</th><th>5Y</th><th>Change</th></tr>' +
  "<tr><td><a href='#'>HDFC Bank</a></td><td>Financial</td><td>7.55</td><td>-</td><td>-</td><td>-0.78</td></tr>" +
  "<tr><td><a href='#'>Power Grid Corporation Of India</a></td><td>Energy</td><td>5.98</td><td>-</td><td>-</td><td>-0.25</td></tr>" +
  "<tr><td><a href='#'>ITC</a></td><td>Consumer Staples</td><td>5.74</td><td>-</td><td>-</td><td>-0.33</td></tr>" +
  "<tr><td><a href='#'>ICICI Bank</a></td><td>Financial</td><td>5.56</td><td>-</td><td>-</td><td>0.04</td></tr>" +
  "<tr><td><a href='#'>Coal India</a></td><td>Materials</td><td>4.91</td><td>-</td><td>-</td><td>-0.11</td></tr>" +
  "<tr><td><a href='#'>Bajaj Holdings and Investment Ltd</a></td><td>Financial</td><td>4.85</td><td>-</td><td>-</td><td>0.02</td></tr>" +
  "</table></div></body></html>";

const ET_FACTSHEET_URL = "https://economictimes.indiatimes.com/mf/testhouse-flexi-cap-fund-direct-growth/mffactsheet/schemeid-19701.cms";

const ET_TRAILING_RETURNS_HTML =
  "<div>1M 3M 6M 1Y 3Y 5Y Annualized Returns -3.03 0.97 -0.56 -2.11 13.33 12.20 Category Avg -0.82 5.34 7.21 4.55 11.52 10.27 Rank within Category 77 76 76 64 22 15 No. of funds within Category 80 80 79 72 55 41</div>";
const ET_FUND_MANAGER_HTML =
  "<div>Fund Manager R.T. Aarav Testkar Since May 2013 5 schemes R.M. Chirag Testhta Since Jan 2016 5 schemes R.T. Bhavan Testachandani Since May 2022 5 schemes M.K. Devika Testiya Since Dec 2023 3 schemes Mr.Testkar is a Chartered Accountant, Cost Accountant, CFA, and CFP. He has been associated with PPFAS AMC since 2013.</div>";

const PB_SITEMAP_URL = "https://www.paisabazaar.com/wp-sitemap-posts-mf_fund_page-1.xml";
const PB_FLEXI_URL = "https://www.paisabazaar.com/mutual-funds/testhouse-flexi-cap-regular-growth-mfd/";
const PB_LARGE_URL = "https://www.paisabazaar.com/mutual-funds/testhouse-large-cap-fund-regular-growth-mfd/";

function pbSitemapXml(): string {
  const slugs = [
    "testhouse-flexi-cap-regular-growth-mfd",
    "testhouse-large-cap-fund-regular-growth-mfd",
    "testhouse-elss-tax-saver-fund-regular-growth-mfd",
  ];
  const pad = Array.from({ length: 250 }, (_, i) => `synthetic-scheme-${i}-regular-growth-mfd`);
  return (
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [...slugs, ...pad].map((s) => `<url><loc>https://www.paisabazaar.com/?mf_fund_page=${s}</loc></url>`).join("") +
    "</urlset>"
  );
}

const PB_PAGE_URL = PB_FLEXI_URL;

const PB_FUND_OBJ = {
  fund: {
    fundId: "50363326-b7e6-4421-b9b9-72a587c56057",
    fundName: "Testhouse Flexi Cap Regular Growth",
    riskLevel: "Very High Risk",
    inceptionDate: "2013-05-24",
    category: "Equity",
    subCategory: "Flexi Cap",
    amc: { amcName: "PPFAS Asset Management Pvt Ltd" },
  },
};
const PB_MANAGERS_OBJ = {
  fundManagers: [
    { partnerManagerId: "161805", managerName: "Eshaan Testkar", role: "Manager" },
    { partnerManagerId: "161806", managerName: "Devika Testiya", role: "Manager" },
  ],
};
const PB_HOLDINGS_OBJ = {
  children: [
    { id: "HDFC Bank Ltd-0", name: "HDFC Bank Ltd", sector: "Financial Services", value: "₹550.94 Cr", weighting: "7.49%" },
    { id: "Power Grid Corp Of India Ltd-1", name: "Power Grid Corp Of India Ltd", sector: "Financial Services", value: "₹414.30 Cr", weighting: "5.63%" },
    { id: "ITC Ltd-2", name: "ITC Ltd", sector: "Consumer Staples", value: "₹403.11 Cr", weighting: "5.49%" },
    { id: "Larsen & Toubro Ltd-3", name: "Larsen & Toubro Ltd", sector: "Industrials", value: "₹254.02 Cr", weighting: "3.45%" },
  ],
};

function pbScript(payload: unknown): string {
  const inner = JSON.stringify(payload)
    .slice(1, -1)
    .replace(/"/g, '\\"')
    .replace(/&/g, "\\u0026");
  return `<script>self.__next_f.push([1,"${inner}"])</script>`;
}

const PB_PAGE_ESCAPED =
  "<!DOCTYPE html><html><head>" +
  '<meta name="description" content="Testhouse Flexi Cap Fund Direct Plan has an AUM of ₹1,46,784 Cr, expense ratio 1.3% and peer ranks.">' +
  "</head><body>" +
  pbScript(PB_FUND_OBJ) +
  pbScript(PB_MANAGERS_OBJ) +
  pbScript(PB_HOLDINGS_OBJ) +
  '<script>var fundState = {"aum":"1467845325000.00000","aumDate":"2026-10-31","navChange":"-0.1292","navDate":"2026-11-20"};</script>' +
  "</body></html>";

const AK_SUGGEST = [
  "Testhouse Flexi Cap Fund - Direct Plan - Growth",
  "Testhouse Flexi Cap Fund - Regular Plan - Growth",
];

const AK_PAGE_HTML =
  "<!DOCTYPE html><html lang=\"en-us\" id=\"extr-page\"><head>" +
  "<title>Testhouse Flexi Cap Fund - Direct Plan - Growth</title>" +
  "</head><body>" +
  "<h1>Testhouse Flexi Cap Fund - Direct Plan - Growth</h1>" +
  "<div>Launch Date: 24-05-2013</div>" +
  "<div>TER: 0.69% As on (31-07-2026)</div>" +
  "<div>Total Assets: 148,429 Cr As on 31-07-2026(Source:AMFI) Turn over: 46.</div>" +
  '<img src="/Content/images/Riskometer-Very-High.png" alt="riskometer"/>' +
  "<script>var scheme_1yr_returns = '-2.11'; var scheme_3yr_returns = '13.33'; var scheme_5yr_returns = '12.2';</script>" +
  "</body></html>";

const AK_PAGE_URL = "https://www.advisorkhoj.com/mutual-funds-research/Testhouse-Flexi-Cap-Fund-Direct-Plan-Growth";

const AK_PORTFOLIO = {
  schemePortfolioAnalysisResponse: {
    schemePortfolioList: [
      { id: 36629495, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", scheme_amfi_common: "Testhouse Flexi Cap Fund", portfolio_date: "30-06-2026", instrument: "HDFC BANK LIMITED EQ NEW FV RE. 1/-", asset_class: "Equity", asset_subclass: "Equity", asset_type: "Equity", isin: "INE040A01034", industry: "Banks", quantity: 149727224, value: 1194748.38, holdings: 8.33, stocks: "Large Cap", issuer_name: "HDFC BANK LIMITED" },
      { id: 36629496, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", scheme_amfi_common: "Testhouse Flexi Cap Fund", portfolio_date: "30-06-2026", instrument: "POWER GRID CORPORATION OF INDIA LIMITED EQ", asset_class: "Equity", asset_subclass: "Equity", asset_type: "Equity", isin: "INE752E01010", industry: "Power", quantity: 312022782, value: 893321.22, holdings: 6.23, stocks: "Large Cap", issuer_name: "POWER GRID CORPORATION OF INDIA LIMITED" },
      { id: 36629497, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", scheme_amfi_common: "Testhouse Flexi Cap Fund", portfolio_date: "30-06-2026", instrument: "ITC LIMITED EQ NEW FV RE.1/-", asset_class: "Equity", asset_subclass: "Equity", asset_type: "Equity", isin: "INE154A01025", industry: "Diversified FMCG", quantity: 303340607, value: 870435.87, holdings: 6.07, stocks: "Large Cap", issuer_name: "ITC LIMITED" },
      { id: 36629498, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", scheme_amfi_common: "Testhouse Flexi Cap Fund", portfolio_date: "30-06-2026", instrument: "ICICI BANK LIMITED EQ NEW FV RS. 2/-", asset_class: "Equity", asset_subclass: "Equity", asset_type: "Equity", isin: "INE090A01021", industry: "Banks", quantity: 57517280, value: 790977.63, holdings: 5.52, stocks: "Large Cap", issuer_name: "ICICI BANK LIMITED" },
      { id: 36629556, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "Alphabet Inc.", asset_class: "International", asset_subclass: "International", asset_type: "International", isin: "US02079K3059", quantity: 1889757, value: 639266.34, holdings: 4.46, issuer_name: "" },
      { id: 36629606, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "TRP_010726", asset_class: "Cash & Cash Equivalents", asset_subclass: "Cash & Cash Equivalents", quantity: 0, value: 544505, holdings: 3.8, issuer_name: "" },
      { id: 36629553, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "Embassy Office Parks Reit", asset_class: "Others", asset_subclass: "Others", isin: "INE041025011", quantity: 83312247, value: 364940.97, holdings: 2.55, issuer_name: "EMBASSY OFFICE PARKS REIT" },
      { id: 1, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "SYNTHETIC Hdfc Bank Limited AUGUST 2026 FUT", asset_class: "Equity", asset_subclass: "Equity", holdings: 0.5, issuer_name: "SYNTHETIC HDFC FUT" },
      { id: 2, scheme_code: "122639", scheme_name: "Testhouse Flexi Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "SYNTHETIC ZERO WEIGHT EQ", asset_class: "Equity", asset_subclass: "Equity", holdings: 0, issuer_name: "SYNTHETIC ZERO LTD" },
    ],
  },
};

describe("parseRiskLevelLabel — every site's risk vocabulary → SEBI", () => {
  test("Groww/ET suffixes stripped", () => {
    expect(parseRiskLevelLabel("Very High Riskometer")).toBe("Very High");
    expect(parseRiskLevelLabel("Moderately High Riskometer")).toBe("Moderately High");
    expect(parseRiskLevelLabel("Very High Risk")).toBe("Very High");
    expect(parseRiskLevelLabel("Low")).toBe("Low");
  });
  test("advisorkhoj's hyphenated image-label capture + underscore variants", () => {
    expect(parseRiskLevelLabel("Very-High")).toBe("Very High");
    expect(parseRiskLevelLabel("Moderately_High_Risk")).toBe("Moderately High");
  });
  test("unknown labels → null (never coerced)", () => {
    expect(parseRiskLevelLabel("Super Duper Risk")).toBeNull();
    expect(parseRiskLevelLabel(42)).toBeNull();
    expect(parseRiskLevelLabel("Riskometer-Very-High.png")).toBeNull();
    expect(parseRiskLevelLabel("")).toBeNull();
  });
});

describe("parseFundLaunchDate — the sites' date formats", () => {
  test("ISO / 24-May-2013 / May 24, 2013 / dd-mm-yyyy / year-only", () => {
    expect(parseFundLaunchDate("2013-05-24T00:00:00.000Z")).toBe("2013-05-24");
    expect(parseFundLaunchDate("24-May-2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("May 24, 2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("24-05-2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("Launched in 2013")).toBe("2013-01-01");
  });
  test("junk → null", () => {
    expect(parseFundLaunchDate(null)).toBeNull();
    expect(parseFundLaunchDate("not a date")).toBeNull();
    expect(parseFundLaunchDate("1369353600")).toBeNull();
  });

  test("'05-24-2013' (US mm-dd slip) → the honest year-only fallback, never '2013-24-05'", () => {
    expect(parseFundLaunchDate("05-24-2013")).toBe("2013-01-01");
  });
  test("invalid day in dd-mm shape falls back too", () => {
    expect(parseFundLaunchDate("32-13-2013")).toBe("2013-01-01");
  });
  test("valid dd-mm-yyyy still parses after the validation guard", () => {
    expect(parseFundLaunchDate("24-05-2013")).toBe("2013-05-24");
    expect(parseFundLaunchDate("31-12-2020")).toBe("2020-12-31");
  });
});

describe("fundTitleOverlap — the ONE misattribution bar (≥ 0.55)", () => {
  test("identical titles score 1, disjoint score 0", () => {
    expect(fundTitleOverlap(FUND, FUND)).toBe(1);
    expect(fundTitleOverlap("Quant Small Cap Fund", "Aditya Birla Sun Life ELSS")).toBe(0);
  });
  test("the live near-miss cases score BELOW the bar", () => {
    expect(fundTitleOverlap("HDFC Top 100 Fund", "HDFC Nifty Top 20 Equal Weight Index Fund")).toBeLessThan(0.55);
    expect(fundTitleOverlap(FUND, "Testhouse ELSS Tax Saver Fund")).toBeLessThan(0.55);
    expect(fundTitleOverlap(FUND, "Testhouse Liquid Fund")).toBeLessThan(0.55);
  });
});

describe("buildHoldings — validation, ordering, all-kept (owner rule)", () => {
  test("weight desc + EVERY holding kept (never top-N)", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ stockName: `Stock ${i}`, weightPct: 0.1 + i * 0.05 }));
    const out = buildHoldings(rows);

    expect(out).toHaveLength(20);
    const w = out.map((h) => h.weightPct);
    expect([...w].sort((a, b) => b - a)).toEqual(w);
    expect(out[0].weightPct).toBeCloseTo(1.05, 10);
  });
  test("v4.16.6 NO CAP: 1,050 disclosed rows → ALL 1,050 kept (the old 1,000-row cap is deleted)", () => {

    const rows = Array.from({ length: 1050 }, (_, i) => ({ stockName: `Holding ${i}`, weightPct: 0.09 }));
    const out = buildHoldings(rows);
    expect(out).toHaveLength(1050);
  });

  test("non-positive / junk weights and too-short names dropped; ticker uppercased", () => {
    const out = buildHoldings([
      { stockName: "HDFC Bank Ltd", weightPct: 7.55, tickerHint: "hdfcbank" },
      { stockName: "Negative", weightPct: -0.5 },
      { stockName: "Zero", weightPct: 0 },
      { stockName: "Junk", weightPct: "n/a" },
      { stockName: "A", weightPct: 5 },
      { stockName: "String Weight", weightPct: "5.5" },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ stockName: "HDFC Bank Ltd", weightPct: 7.55, tickerHint: "HDFCBANK" });
    expect(out[1]).toEqual({ stockName: "String Weight", weightPct: 5.5, tickerHint: null });
  });
});

describe("servedFieldsOf — the registry's field vocabulary", () => {
  test("all-null facts → no fields; holdings only when ≥1 row", () => {
    const empty: SourcedFundFacts = {
      sourceId: "x", schemeName: "Only a name", aumCr: null, expenseRatioPct: null, portfolioTurnoverPct: null,
      return1yPct: null, return3yCagrPct: null, return5yCagrPct: null, returnSiP5yXirrPct: null,
      riskLevel: null, fundManager: null, inceptionDateKey: null, holdings: [], portfolioDateKey: null, sourceUrl: "u",
    };
    expect(servedFieldsOf(empty)).toEqual([]);
    expect(servedFieldsOf({ ...empty, holdings: [{ stockName: "A", weightPct: 1, tickerHint: null }] })).toEqual(["holdings"]);
  });
  test("partial facts → exactly the served field ids (registry order)", () => {
    const partial: SourcedFundFacts = {
      sourceId: "x", schemeName: null, aumCr: 1000, expenseRatioPct: null, portfolioTurnoverPct: null, return1yPct: 5,
      return3yCagrPct: null, return5yCagrPct: null, returnSiP5yXirrPct: null, riskLevel: "High",
      fundManager: null, inceptionDateKey: "2013-05-24", holdings: [], portfolioDateKey: null, sourceUrl: "u",
    };
    expect(servedFieldsOf(partial)).toEqual(["aumCr", "return1yPct", "riskLevel", "inceptionDateKey"]);
  });
});

describe("pickSchemeHit — the generic misattribution guard", () => {
  const hits: SchemeHit[] = [
    { title: "Testhouse Flexi Cap Fund", url: "https://x/wrong", code: "999999" },
    { title: "Something Unrelated", url: "https://x/right", code: AMFI },
  ];
  test("exact scheme-code identity beats the better title", () => {
    expect(pickSchemeHit(hits, AMFI, FUND)?.url).toBe("https://x/right");
  });
  test("no code supplied (or no code hit) → best title ≥ 0.55 wins", () => {
    expect(pickSchemeHit(hits, null, FUND)?.url).toBe("https://x/wrong");
    expect(pickSchemeHit(hits, "000000", FUND)?.url).toBe("https://x/wrong");
  });
  test("no code match + only weak titles → null (never a blind top hit); empty → null", () => {
    const weak: SchemeHit[] = [{ title: "HDFC Nifty Top 20 Equal Weight Index Fund", url: "https://x/w", code: "153405" }];
    expect(pickSchemeHit(weak, "118919", "HDFC Top 100 Fund")).toBeNull();
    expect(pickSchemeHit([], AMFI, FUND)).toBeNull();
  });
});

describe("slugToFundTitle / toSitemapCandidates — the sitemap slug normalizer", () => {
  test("real live slugs normalize to comparable titles", () => {
    expect(slugToFundTitle("testhouse-flexi-cap-fund-M_PARO")).toBe("testhouse flexi cap fund");
    expect(slugToFundTitle("testhouse-flexi-cap-fundidcw-payout")).toBe("testhouse flexi cap fund");
    expect(slugToFundTitle("testhouse-liquid-fundm-idcw-payout")).toBe("testhouse liquid fund");
  });
  test("toSitemapCandidates flags idcw URLs", () => {
    const cands = toSitemapCandidates([PB_FLEXI_URL, PB_LARGE_URL]);
    expect(cands).toHaveLength(2);
    expect(cands.map((c) => c.isIdcw)).toEqual([false, false]);
  });
  test("paisabazaar slugs normalize through the same normalizer (mfd suffix stripped)", () => {
    expect(slugToFundTitle("testhouse-flexi-cap-regular-growth-mfd")).toBe("testhouse flexi cap");
    expect(slugToFundTitle("testhouse-large-cap-fund-regular-growth-mfd")).toBe("testhouse large cap fund");
  });
});

describe("pickTickertapeSitemapHit — sitemap resolution (never a blind top URL)", () => {
  test("real PPFCF URLs: the clean Growth slug beats the idcw variants", () => {
    const urls = [
      "https://www.tickertape.in/mutualfunds/testhouse-elss-tax-saver-fund-M_TSHA",
      "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fund-M_PARO",
      "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fundidcw-payout-M_PAAH",
      "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fundidcw-M_PAAK",
    ];
    expect(pickTickertapeSitemapHit(urls, FUND)?.url).toBe("https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fund-M_PARO");
  });
  test("ELSS / Liquid siblings of the SAME AMC score below the bar → null", () => {
    const urls = [
      "https://www.tickertape.in/mutualfunds/testhouse-elss-tax-saver-fund-M_TSHA",
      "https://www.tickertape.in/mutualfunds/testhouse-liquid-fund-M_TSHK",
    ];
    expect(pickTickertapeSitemapHit(urls, FUND)).toBeNull();
  });
});

describe("parseTickertapeMfPage — the REAL PPFCF page", () => {
  test("facts mapping — every scalar honestly extracted, nothing invented", () => {
    const facts = parseTickertapeMfPage(ttPageHtml(TT_PPROPS), TT_PAGE_URL)!;
    expect(facts).not.toBeNull();
    expect(facts.sourceId).toBe("tickertape-mf");
    expect(facts.schemeName).toBe("Testhouse Flexi Cap Fund");
    expect(facts.aumCr).toBe(148429.0035);
    expect(facts.expenseRatioPct).toBe(0.69);
    expect(facts.return1yPct).toBe(-2.112717175518047);
    expect(facts.return3yCagrPct).toBe(13.343903882163822);
    expect(facts.return5yCagrPct).toBe(12.216548222457146);
    expect(facts.returnSiP5yXirrPct).toBeNull();
    expect(facts.riskLevel).toBe("Very High");
    expect(facts.fundManager).toBe("Aarav Testkar, Bhavan Testachandani, Chirag Testhta, Devika Testiya");
    expect(facts.inceptionDateKey).toBe("2013-05-24");
    expect(facts.portfolioDateKey).toBe("2026-07-31");
    expect(facts.sourceUrl).toBe(TT_PAGE_URL);
  });
  test("equity-only holdings + ticker passthrough + weight guards", () => {
    const facts = parseTickertapeMfPage(ttPageHtml(TT_PPROPS), TT_PAGE_URL)!;

    expect(facts.holdings).toHaveLength(6);
    expect(facts.holdings[0]).toEqual({
      stockName: "HDFC Bank Limited",
      weightPct: 7.54693626977021,
      tickerHint: "HDFCBANK",
    });
    const w = facts.holdings.map((h) => h.weightPct);
    expect([...w].sort((a, b) => b - a)).toEqual(w);
    expect(facts.holdings.some((h) => /TRP_|REIT|Liquid Fund|Axis Bank \(|SYNTHETIC/i.test(h.stockName))).toBe(false);
    expect(facts.holdings.every((h) => h.weightPct > 0)).toBe(true);
  });
  test("servedFieldsOf integration — 9 of the 10 MF_DEEP_FIELDS", () => {
    const facts = parseTickertapeMfPage(ttPageHtml(TT_PPROPS), TT_PAGE_URL)!;
    expect(servedFieldsOf(facts)).toEqual([
      "aumCr", "expenseRatioPct", "return1yPct", "return3yCagrPct", "return5yCagrPct",
      "riskLevel", "fundManager", "inceptionDateKey", "holdings",
    ]);
  });
  test("failure → null: no __NEXT_DATA__ / broken JSON / no pageProps", () => {
    expect(parseTickertapeMfPage("<!DOCTYPE html><html><body>Access denied</body></html>", TT_PAGE_URL)).toBeNull();
    const broken = `<html><body>${"x".repeat(600)}<script id="__NEXT_DATA__" type="application/json">{not json</script></body></html>`;
    expect(parseTickertapeMfPage(broken, TT_PAGE_URL)).toBeNull();
    const noProps = `<html><body>${"x".repeat(600)}<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: {} })}</script></body></html>`;
    expect(parseTickertapeMfPage(noProps, TT_PAGE_URL)).toBeNull();
  });
});

describe("parseEtAmcDirectory / parseEtAmcFundList — the AMC index", () => {
  test("amcid anchors → AMC entries", () => {
    const amcs = parseEtAmcDirectory(ET_AMC_DIR_HTML);
    expect(amcs).toEqual([
      { name: "PPFAS Mutual Fund", url: "https://economictimes.indiatimes.com/ppfas-mutual-fund/mutual_funds_search/amcid-287.cms" },
    ]);
  });
  test("mffactsheet anchors → scheme entries", () => {
    const schemes = parseEtAmcFundList(etAmcFundListHtml());
    expect(schemes.length).toBeGreaterThanOrEqual(102);
    expect(schemes[0]).toEqual({
      name: "Testhouse Flexi Cap Fund Direct-Growth",
      url: ET_FACTSHEET_URL,
    });
  });
});

describe("pickEtSchemeHit — Direct-Growth preference", () => {
  test("equal scores: Direct-Growth beats Regular-Growth", () => {
    const schemes = [
      { name: "Testhouse Flexi Cap Fund Regular-Growth", url: "https://economictimes.indiatimes.com/mf/testhouse-flexi-cap-fund-regular-growth/mffactsheet/schemeid-19699.cms" },
      { name: "Testhouse Flexi Cap Fund Direct-Growth", url: ET_FACTSHEET_URL },
    ];
    expect(pickEtSchemeHit(schemes, FUND)?.url).toBe(ET_FACTSHEET_URL);
  });
  test("weak titles → null", () => {
    expect(pickEtSchemeHit([{ name: "HDFC Nifty Top 20 Equal Weight Index Fund", url: "https://x/1" }], "HDFC Top 100 Fund")).toBeNull();
  });
});

describe("parseEtMoneyFactsheet — the REAL mffactsheet fragments", () => {
  test("title / AUM+as-on / expense / launch / risk / holdings table", () => {
    const facts = parseEtMoneyFactsheet(ET_FACTSHEET_HTML, ET_FACTSHEET_URL)!;
    expect(facts).not.toBeNull();
    expect(facts.sourceId).toBe("et-money");
    expect(facts.schemeName).toBe("Testhouse Flexi Cap Fund Direct-Growth");
    expect(facts.aumCr).toBe(148429.0);
    expect(facts.expenseRatioPct).toBe(0.69);
    expect(facts.inceptionDateKey).toBe("2013-05-24");
    expect(facts.riskLevel).toBe("Very High");
    expect(facts.portfolioDateKey).toBe("2026-07-31");
    expect(facts.holdings).toHaveLength(6);
    expect(facts.holdings[0]).toEqual({ stockName: "HDFC Bank", weightPct: 7.55, tickerHint: null });
    expect(facts.holdings[1]).toEqual({ stockName: "Power Grid Corporation Of India", weightPct: 5.98, tickerHint: null });
    expect(facts.return1yPct).toBeNull();
    expect(facts.fundManager).toBeNull();
  });
  test("bot-walled page → null", () => {
    expect(parseEtMoneyFactsheet("<html><body>denied</body></html>", ET_FACTSHEET_URL)).toBeNull();
  });
});

describe("parseEtTrailingReturnsWidget / parseEtFundManagerWidget — REAL widget texts", () => {
  test("Annualized Returns row → 1y/3y/5y", () => {
    const tr = parseEtTrailingReturnsWidget(ET_TRAILING_RETURNS_HTML)!;
    expect(tr).toEqual({ return1yPct: -2.11, return3yCagrPct: 13.33, return5yCagrPct: 12.2 });
  });
  test("widget without the returns row → null", () => {
    expect(parseEtTrailingReturnsWidget("<div>Nothing here</div>")).toBeNull();
  });
  test("fund-manager rows → initials + name + Since", () => {
    expect(parseEtFundManagerWidget(ET_FUND_MANAGER_HTML)).toBe(
      "Aarav Testkar, Chirag Testhta, Bhavan Testachandani, Devika Testiya",
    );
  });
});

describe("pickAdvisorkhojScheme — autosuggest resolution", () => {
  test("Direct-Plan-Growth preferred at equal score (REAL names)", () => {
    expect(pickAdvisorkhojScheme(AK_SUGGEST, FUND)).toBe("Testhouse Flexi Cap Fund - Direct Plan - Growth");
  });
  test("weak names → null (never a blind pick)", () => {
    expect(pickAdvisorkhojScheme(["Axis Small Cap Fund - Direct Plan - Growth"], FUND)).toBeNull();
  });
});

describe("parseAdvisorkhojFundPage — the REAL scheme-page fragments", () => {
  test("h1 / dd-mm-yyyy launch / TER / Total Assets / risk png / JS returns", () => {
    const facts = parseAdvisorkhojFundPage(AK_PAGE_HTML, AK_PAGE_URL)!;
    expect(facts).not.toBeNull();
    expect(facts.sourceId).toBe("advisorkhoj");
    expect(facts.schemeName).toBe("Testhouse Flexi Cap Fund - Direct Plan - Growth");
    expect(facts.aumCr).toBe(148429);
    expect(facts.expenseRatioPct).toBe(0.69);
    expect(facts.return1yPct).toBe(-2.11);
    expect(facts.return3yCagrPct).toBe(13.33);
    expect(facts.return5yCagrPct).toBe(12.2);
    expect(facts.riskLevel).toBe("Very High");
    expect(facts.inceptionDateKey).toBe("2013-05-24");
    expect(facts.fundManager).toBeNull();
    expect(facts.holdings).toEqual([]);
  });
  test("bot-walled page → null", () => {
    expect(parseAdvisorkhojFundPage("<html><body>denied</body></html>", AK_PAGE_URL)).toBeNull();
  });
});

describe("parseAdvisorkhojPortfolioJson — the REAL getPortfolioAnalysis rows", () => {
  test("equity-only, futures + zero-weight + non-equity classes dropped, AMFI code exposed", () => {
    const facts = parseAdvisorkhojPortfolioJson(AK_PORTFOLIO, AK_PAGE_URL)!;
    expect(facts).not.toBeNull();
    expect(facts.holdings).toHaveLength(4);
    expect(facts.holdings[0]).toEqual({ stockName: "HDFC BANK LIMITED", weightPct: 8.33, tickerHint: null });
    const w = facts.holdings.map((h) => h.weightPct);
    expect([...w].sort((a, b) => b - a)).toEqual(w);

    expect(facts.holdings.some((h) => /Alphabet|TRP|Embassy|SYNTHETIC/i.test(h.stockName))).toBe(false);
    expect(facts.portfolioDateKey).toBe("2026-06-30");
    expect(facts.schemeName).toBe("Testhouse Flexi Cap Fund - Direct Plan - Growth");

    expect((facts as SourcedFundFacts & { __schemeCode?: string | null }).__schemeCode).toBe(AMFI);
  });
  test("empty list / junk → null", () => {
    expect(parseAdvisorkhojPortfolioJson({}, AK_PAGE_URL)).toBeNull();
    expect(parseAdvisorkhojPortfolioJson({ schemePortfolioAnalysisResponse: { schemePortfolioList: [] } }, AK_PAGE_URL)).toBeNull();
  });
});

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

const CACHE_PREFIXES = ["tt-mf:", "et-mf:", "ak-mf:", "pb-mf:", "pb-mf:sitemap"];

beforeEach(() => {
  fetchCalls.length = 0;
  for (const p of CACHE_PREFIXES) cacheClear(p);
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

const expectBrowserUaOnEveryCall = () => {
  for (const c of fetchCalls) {
    const headers = new Headers(c.init?.headers);
    expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    expect(headers.get("Accept")).toBeTruthy();
  }
};

describe("getTickertapeMfFacts — sitemap → page (LIVE-verified flow)", () => {
  test("happy path: sitemap resolves the clean slug → page parses", async () => {
    fetchImpl = async (url) => {
      if (url === "https://www.tickertape.in/sitemaps/mutualfunds/sitemap.xml") return htmlRes(ttSitemapXml());
      if (url === TT_PAGE_URL) return htmlRes(ttPageHtml(TT_PPROPS));
      return new Response("404 page not found", { status: 404 });
    };
    const facts = await getTickertapeMfFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(facts!.sourceId).toBe("tickertape-mf");
    expect(facts!.aumCr).toBe(148429.0035);
    expect(facts!.holdings).toHaveLength(6);
    expect(facts!.holdings[0].tickerHint).toBe("HDFCBANK");
    expect(fetchCalls.map((c) => c.url)).toEqual([
      "https://www.tickertape.in/sitemaps/mutualfunds/sitemap.xml",
      TT_PAGE_URL,
    ]);
    expectBrowserUaOnEveryCall();

    const callsAfterFirst = fetchCalls.length;
    expect(await getTickertapeMfFacts(AMFI, FUND)).not.toBeNull();
    expect(fetchCalls.length).toBe(callsAfterFirst);
  });
  test("sitemap unreachable → null AND failure not cached (retried next call)", async () => {
    fetchImpl = async () => new Response("error code: 502", { status: 502 });
    expect(await getTickertapeMfFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBe(2);
    expect(await getTickertapeMfFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBe(4);
  });
  test("page 5xx → one retry, then success", async () => {
    let pageCalls = 0;
    fetchImpl = async (url) => {
      if (url.includes("/sitemaps/")) return htmlRes(ttSitemapXml());
      pageCalls++;
      if (pageCalls === 1) return new Response("bad gateway", { status: 502 });
      return htmlRes(ttPageHtml(TT_PPROPS));
    };
    const facts = await getTickertapeMfFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(pageCalls).toBe(2);
  });
  test("Regular-plan page first → bounded retry on the sibling slug, honest fallback", async () => {

    const regularProps = { ...TT_PPROPS, securitySummary: { meta: { ...TT_PPROPS.securitySummary.meta, name: "Testhouse Flexi Cap Fund - Growth - Regular Plan" } } };
    fetchImpl = async (url) => {
      if (url.includes("/sitemaps/")) return htmlRes(ttSitemapXml());
      if (url === TT_PAGE_URL) return htmlRes(ttPageHtml(regularProps));
      if (url === "https://www.tickertape.in/mutualfunds/testhouse-flexi-cap-fundidcw-payout-M_PAAH") {
        return htmlRes(ttPageHtml(regularProps));
      }
      return new Response("404", { status: 404 });
    };
    const facts = await getTickertapeMfFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(facts!.schemeName).toContain("Regular");

    expect(fetchCalls.filter((c) => c.url.includes("/mutualfunds/") && !c.url.includes("/sitemaps/"))).toHaveLength(2);
  });
  test("no trusted URL (weak overlap) → null, page never fetched", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/sitemaps/")) return htmlRes(ttSitemapXml());
      return new Response("404", { status: 404 });
    };
    expect(await getTickertapeMfFacts(AMFI, "Quant Mid Cap Fund")).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });
});

describe("getEtMoneyFundFacts — AMC index → factsheet → widgets (LIVE-verified flow)", () => {
  test("happy path: directory → scheme list → factsheet + 2 widgets", async () => {
    fetchImpl = async (url) => {
      if (url === "https://economictimes.indiatimes.com/amc/mutual_funds_search") return htmlRes(ET_AMC_DIR_HTML);
      if (url.includes("amcid-287.cms")) return htmlRes(etAmcFundListHtml());
      if (url === ET_FACTSHEET_URL) return htmlRes(ET_FACTSHEET_HTML);
      if (url.includes("mf_trailing_returns.cms")) {
        expect(url).toContain("schemeid=19701");
        return htmlRes(ET_TRAILING_RETURNS_HTML);
      }
      if (url.includes("mf_fund_manager.cms")) {
        expect(url).toContain("schemeid=19701");
        return htmlRes(ET_FUND_MANAGER_HTML);
      }
      return new Response("404 page not found", { status: 404 });
    };
    const facts = await getEtMoneyFundFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(facts!.sourceId).toBe("et-money");

    expect(facts!.aumCr).toBe(148429.0);
    expect(facts!.expenseRatioPct).toBe(0.69);
    expect(facts!.riskLevel).toBe("Very High");
    expect(facts!.inceptionDateKey).toBe("2013-05-24");
    expect(facts!.holdings).toHaveLength(6);

    expect(facts!.return1yPct).toBe(-2.11);
    expect(facts!.return3yCagrPct).toBe(13.33);
    expect(facts!.return5yCagrPct).toBe(12.2);
    expect(facts!.fundManager).toBe("Aarav Testkar, Chirag Testhta, Bhavan Testachandani, Devika Testiya");
    expect(facts!.sourceUrl).toBe(ET_FACTSHEET_URL);
    expect(fetchCalls.map((c) => c.url)).toEqual([
      "https://economictimes.indiatimes.com/amc/mutual_funds_search",
      "https://economictimes.indiatimes.com/ppfas-mutual-fund/mutual_funds_search/amcid-287.cms",
      ET_FACTSHEET_URL,
      "https://economictimes.indiatimes.com/mf_trailing_returns.cms?schemeid=19701&seoname=plan",
      "https://economictimes.indiatimes.com/mf_fund_manager.cms?schemeid=19701",
    ]);
    expectBrowserUaOnEveryCall();

    const callsAfterFirst = fetchCalls.length;
    expect(await getEtMoneyFundFacts(AMFI, FUND)).not.toBeNull();
    expect(fetchCalls.length).toBe(callsAfterFirst);
  });
  test("AMC directory unreachable → null AND failure not cached", async () => {
    fetchImpl = async () => new Response("error code: 502", { status: 502 });
    expect(await getEtMoneyFundFacts(AMFI, FUND)).toBeNull();
    const callsAfterFirst = fetchCalls.length;
    expect(await getEtMoneyFundFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBeGreaterThan(callsAfterFirst);
  });
});

describe("getAdvisorkhojFundFacts — autosuggest → page + portfolio POST (LIVE-verified flow)", () => {
  test("happy path: POST autosuggest → GET scheme page → POST portfolio, honest merge", async () => {
    fetchImpl = async (url, init) => {
      const method = init?.method ?? "GET";
      if (url.includes("autoSuggestAllMfSchemesInSchemeDetailsPage")) {
        expect(method).toBe("POST");
        expect(String(init?.body)).toContain("query=Testhouse");
        return jsonRes(AK_SUGGEST);
      }
      if (url.includes("getPortfolioAnalysis")) {
        expect(method).toBe("POST");
        expect(String(init?.body)).toBe("scheme_amfi=Testhouse-Flexi-Cap-Fund-Direct-Plan-Growth");
        return jsonRes(AK_PORTFOLIO);
      }
      if (url === AK_PAGE_URL) {
        expect(method).toBe("GET");
        return htmlRes(AK_PAGE_HTML);
      }
      return new Response("404 page not found", { status: 404 });
    };
    const facts = await getAdvisorkhojFundFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(facts!.sourceId).toBe("advisorkhoj");

    expect(facts!.aumCr).toBe(148429);
    expect(facts!.expenseRatioPct).toBe(0.69);
    expect(facts!.riskLevel).toBe("Very High");
    expect(facts!.inceptionDateKey).toBe("2013-05-24");
    expect(facts!.return1yPct).toBe(-2.11);

    expect(facts!.holdings).toHaveLength(4);
    expect(facts!.holdings[0]).toEqual({ stockName: "HDFC BANK LIMITED", weightPct: 8.33, tickerHint: null });
    expect(facts!.portfolioDateKey).toBe("2026-06-30");
    expect(facts!.fundManager).toBeNull();
    expect(facts!.sourceUrl).toBe(AK_PAGE_URL);
    expect(fetchCalls.map((c) => c.url)).toEqual([
      "https://www.advisorkhoj.com/mutual-funds-research/autoSuggestAllMfSchemesInSchemeDetailsPage",
      AK_PAGE_URL,
      "https://www.advisorkhoj.com/mutual-funds-research/getPortfolioAnalysis",
    ]);
    expectBrowserUaOnEveryCall();

    const callsAfterFirst = fetchCalls.length;
    expect(await getAdvisorkhojFundFacts(AMFI, FUND)).not.toBeNull();
    expect(fetchCalls.length).toBe(callsAfterFirst);
  });
  test("AMFI-code mismatch on a NON-matching scheme name → null (misattribution refused)", async () => {
    fetchImpl = async (url, _init) => {
      if (url.includes("autoSuggestAllMfSchemesInSchemeDetailsPage")) return jsonRes(AK_SUGGEST);
      if (url.includes("getPortfolioAnalysis")) {

        return jsonRes({
          schemePortfolioAnalysisResponse: {
            schemePortfolioList: [
              { scheme_code: "999999", scheme_name: "Axis Small Cap Fund - Direct Plan - Growth", portfolio_date: "30-06-2026", instrument: "Axis Bank EQ", asset_class: "Equity", asset_subclass: "Equity", holdings: 9.1, issuer_name: "AXIS BANK LIMITED" },
            ],
          },
        });
      }
      if (url === AK_PAGE_URL) return htmlRes(AK_PAGE_HTML);
      return new Response("404", { status: 404 });
    };
    expect(await getAdvisorkhojFundFacts(AMFI, FUND)).toBeNull();
  });
  test("autosuggest unreachable → null AND failure not cached", async () => {
    fetchImpl = async () => new Response("error", { status: 503 });
    expect(await getAdvisorkhojFundFacts(AMFI, FUND)).toBeNull();
    const callsAfterFirst = fetchCalls.length;
    expect(await getAdvisorkhojFundFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBeGreaterThan(callsAfterFirst);
  });
});

describe("parsePaisabazaarFundPage — the REAL server-rendered RSC payload", () => {
  test("fund JSON + managers + holdings + meta expense-ratio decode (incl. \\u0026 and \\\" unescaping)", () => {
    const facts = parsePaisabazaarFundPage(PB_PAGE_ESCAPED, PB_PAGE_URL)!;
    expect(facts).not.toBeNull();
    expect(facts.sourceId).toBe("paisabazaar-mf");
    expect(facts.schemeName).toBe("Testhouse Flexi Cap Regular Growth");
    expect(facts.aumCr).toBe(146784.5325);
    expect(facts.expenseRatioPct).toBe(1.3);
    expect(facts.riskLevel).toBe("Very High");
    expect(facts.inceptionDateKey).toBe("2013-05-24");
    expect(facts.fundManager).toBe("Eshaan Testkar, Devika Testiya");
    expect(facts.holdings).toHaveLength(4);
    expect(facts.holdings[0]).toEqual({ stockName: "HDFC Bank Ltd", weightPct: 7.49, tickerHint: null });
    expect(facts.holdings[3].stockName).toBe("Larsen & Toubro Ltd");
    expect(facts.sourceUrl).toBe(PB_PAGE_URL);
  });
  test("bot-walled / tiny page → null", () => {
    expect(parsePaisabazaarFundPage("<html><body>denied</body></html>", PB_PAGE_URL)).toBeNull();
    expect(parsePaisabazaarFundPage("", PB_PAGE_URL)).toBeNull();
  });
  test("serves nothing recognizable → null (servesAnything guard)", () => {
    expect(parsePaisabazaarFundPage("<html><body>nothing here at all but a long body</body></html>", PB_PAGE_URL)).toBeNull();
  });
});

describe("paisabazaarOverlap / pickPaisabazaarSitemapHit — the sibling-fund disambiguation (LIVE-caught)", () => {
  test("flexi-cap beats large-cap: generic tokens (fund/plan/growth/regular) cannot decide", () => {
    const urls = [PB_FLEXI_URL, PB_LARGE_URL];
    const hit = pickPaisabazaarSitemapHit(urls, "Testhouse Flexi Cap Fund");
    expect(hit?.url).toBe(PB_FLEXI_URL);
  });
  test("noise-token stripped overlap: identical distinctive tokens = 1.0, sibling below the bar", () => {
    expect(paisabazaarOverlap("Testhouse Flexi Cap Fund", "testhouse flexi cap")).toBe(1);
    expect(paisabazaarOverlap("Testhouse Flexi Cap Fund", "testhouse large cap fund")).toBeCloseTo(0.6666666667, 6);
  });
  test("weak overlap (< 0.85) → null, never a blind sibling match", () => {
    expect(pickPaisabazaarSitemapHit([PB_LARGE_URL], "Testhouse Flexi Cap Fund")).toBeNull();
  });
  test("direct-plan slug preferred at equal score", () => {
    const direct = "https://www.paisabazaar.com/mutual-funds/testhouse-flexi-cap-direct-growth-mfd/";
    const hit = pickPaisabazaarSitemapHit([PB_FLEXI_URL, direct], "Testhouse Flexi Cap Fund");
    expect(hit?.url).toBe(direct);
  });
});

describe("getPaisabazaarFundFacts — sitemap (404-with-content quirk) → page (LIVE-verified flow)", () => {
  test("happy path: sitemap answered 404 but carries the slugs → correct fund page parsed", async () => {
    fetchImpl = async (url) => {
      if (url === PB_SITEMAP_URL) return htmlRes(pbSitemapXml(), 404);
      if (url === PB_PAGE_URL) return htmlRes(PB_PAGE_ESCAPED);
      return new Response("404 page not found", { status: 404 });
    };
    const facts = await getPaisabazaarFundFacts(AMFI, FUND);
    expect(facts).not.toBeNull();
    expect(facts!.sourceId).toBe("paisabazaar-mf");
    expect(facts!.schemeName).toBe("Testhouse Flexi Cap Regular Growth");
    expect(facts!.aumCr).toBe(146784.5325);
    expect(facts!.holdings).toHaveLength(4);
    expect(fetchCalls.map((c) => c.url)).toEqual([PB_SITEMAP_URL, PB_PAGE_URL]);
    expectBrowserUaOnEveryCall();
    const callsAfterFirst = fetchCalls.length;
    expect(await getPaisabazaarFundFacts(AMFI, FUND)).not.toBeNull();
    expect(fetchCalls.length).toBe(callsAfterFirst);
  });
  test("no trustworthy sitemap hit → null, page never fetched", async () => {
    fetchImpl = async () => htmlRes(pbSitemapXml());
    expect(await getPaisabazaarFundFacts(AMFI, "Axis Long Term Equity Fund")).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });
  test("sitemap too small → null AND failure not cached", async () => {
    fetchImpl = async () => htmlRes("<urlset></urlset>", 404);
    expect(await getPaisabazaarFundFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBe(1);
    expect(await getPaisabazaarFundFacts(AMFI, FUND)).toBeNull();
    expect(fetchCalls.length).toBe(2);
  });
  test("network error everywhere → null, never a throw", async () => {
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    expect(await getPaisabazaarFundFacts(AMFI, FUND)).toBeNull();
  });
  test("guard clause: too-short fund name → null without fetching", async () => {
    expect(await getPaisabazaarFundFacts(AMFI, "Ab")).toBeNull();
    expect(fetchCalls).toHaveLength(0);
  });
});

describe("MF_STRUCTURED_ADAPTERS — the registry contract for task 11-c", () => {
  test("all four adapters in the registry's priority order (V1.1.27: blocked trio removed, paisabazaar added)", () => {
    expect(MF_STRUCTURED_ADAPTERS.map((a) => a.sourceId)).toEqual([
      "tickertape-mf",
      "et-money",
      "advisorkhoj",
      "paisabazaar-mf",
    ]);
    for (const a of MF_STRUCTURED_ADAPTERS) {
      expect(typeof a.fetch).toBe("function");
    }
  });
  test("every adapter is honest-null on a dead network (never a throw)", async () => {
    fetchImpl = async () => {
      throw new Error("network down");
    };
    for (const a of MF_STRUCTURED_ADAPTERS) {
      await expect(a.fetch(AMFI, FUND)).resolves.toBeNull();
    }
  });
});
