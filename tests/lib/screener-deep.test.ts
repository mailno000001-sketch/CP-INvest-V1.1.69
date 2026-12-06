import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TableData } from "../../src/lib/market-data/screener";

const screener = (await import(
  require.resolve("../../src/lib/market-data/screener") + "?screener-deep-test"
)) as typeof import("../../src/lib/market-data/screener");
const { getScreenerData, ScreenerRateLimitedError, ScreenerNetworkError } = screener;

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push({ url: u, init });
    if (fetchImpl) return fetchImpl(u, init);
    return new Response("<html></html>", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const HOME = "https://screener.in/";
const consolidatedUrl = (t: string) => `${HOME}company/${t}/consolidated/`;
const standaloneUrl = (t: string) => `${HOME}company/${t}/`;

const okHtml = (body: string) => new Response(body, { status: 200, headers: { "Content-Type": "text/html" } });
const notFound = () => new Response("404 page not found", { status: 404 });

function serveRoutes(companyPages: Record<string, string>, homepage?: Response) {
  fetchImpl = async (url) => {
    if (url === HOME) return homepage ?? okHtml("<!DOCTYPE html><html><body><h1>Screener home</h1></body></html>");
    const page = companyPages[url];
    if (typeof page === "string") return okHtml(page);
    return notFound();
  };
}

const companyFetchUrls = () => fetchCalls.filter((c) => c.url.includes("/company/")).map((c) => c.url);

const rowByLabel = (t: TableData, label: string) => {
  const r = t.rows.find((x) => x.label === label);
  expect(r, `row "${label}" must exist in [${t.rows.map((x) => x.label).join(", ")}]`).toBeDefined();
  return r!;
};

type Row = [label: string, ...cells: string[]];
interface YearCol {
  key: string;
  label: string;
}

interface PageOpts {
  name: string;
  about?: string;

  aboutShape?: "sibling-sub" | "nested-sub";
  website?: string | null;
  codes?: "html" | "json" | "none";
  nse?: string;
  bse?: string;
  years?: YearCol[];
  plRows?: Row[];
  quarterlyRows?: Row[];
  bsRows?: Row[];
  cfRows?: Row[];

  cfSecondHeaderRow?: string[];
  ratioRows?: Row[];
  shpQuarterly?: { headers: string[]; rows: Row[] };
  shpYearly?: { headers: string[]; rows: Row[] };
  documents?: { title: string; url: string }[];
}

const DEFAULT_YEARS: YearCol[] = [
  { key: "2024-03-31", label: "Mar 2024" },
  { key: "2023-03-31", label: "Mar 2023" },
  { key: "2022-03-31", label: "Mar 2022" },
];

const DEFAULT_PL_ROWS: Row[] = [
  ["Sales", "2,30,654", "1,95,774", "1,67,311"],
  ["Expenses +", "1,73,987", "1,46,214", "1,24,063"],
  ["Operating Profit", "56,667", "49,560", "43,248"],
  ["OPM %", "24.6%", "25.3%", "25.9%"],
  ["Other Income", "6,116", "4,705", "—"],
  ["Interest", "953", "890", "821"],
  ["Depreciation", "4,738", "4,151", "3,738"],
  ["Profit before tax", "57,092", "49,224", "42,344"],
  ["Tax %", "25.2%", "25.7%", "25.9%"],
  ["Net profit", "46,099", "38,322", "(123)"],
  ["EPS in Rs", "126.5", "104.4", "(0.34)"],
  ["Dividend Payout %", "37.5%", "48.4%", "70.9%"],
];

const QUARTERLY_HEADERS = ["Sep 2024", "Jun 2024", "Mar 2024", "Dec 2023"];

const DEFAULT_QUARTERLY_ROWS: Row[] = [
  ["Sales", "64,259", "62,328", "58,700", "57,185"],
  ["Expenses", "48,872", "47,105", "44,285", "43,046"],
  ["OPM %", "25.0%", "24.6%", "24.2%", "23.9%"],
  ["Net profit", "12,211", "11,792", "11,332", "10,906"],
];

const DEFAULT_BS_ROWS: Row[] = [
  ["Equity Capital", "364", "364", "364"],
  ["Reserves", "2,93,930", "2,44,476", "2,03,658"],
  ["Book Value (₹)", "₹ 810", "₹ 675", "₹ 560"],
  ["Borrowings", "9,357", "4,682", "3,801"],
  ["Total Liabilities", "3,03,651", "2,49,522", "2,07,823"],
];

const DEFAULT_CF_ROWS: Row[] = [
  ["Cash from Operating Activity +", "53,923", "44,761", "39,864"],
  ["Cash from Investing Activity +", "(13,296)", "(16,166)", "(12,777)"],
  ["Cash from Financing Activity +", "(31,141)", "(20,922)", "(17,564)"],
  ["Net Cash Flow", "9,486", "7,673", "9,523"],
];

const DEFAULT_RATIO_ROWS: Row[] = [
  ["Debtor Days", "76", "72", "70"],
  ["Inventory Days", "6", "6", "5"],
  ["Days Payable", "34", "33", "32"],
  ["Cash Conversion Cycle", "48", "45", "43"],
  ["Working Capital Days", "42", "39", "37"],
  ["ROCE %", "66.9%", "64.6%", "61.0%"],
];

const DEFAULT_SHP_QUARTERLY: { headers: string[]; rows: Row[] } = {
  headers: ["Sep 2023", "Jun 2023", "Mar 2023", "Dec 2022"],
  rows: [
    ["Promoters", "—", "71.72%", "71.80%", "71.80%"],
    ["Foreign Institutions", "12.14%", "12.05%", "11.90%", "11.75%"],
    ["Domestic Institutions", "11.00%", "10.50%", "10.20%", "—"],
    ["Central Government", "0.01%", "0.01%"],
    ["State Government", "0.02%", "0.02%", "0.02%", "0.02%"],
    ["Public", "4.83%", "5.72%", "6.07%", "5.43%"],
  ],
};

const DEFAULT_SHP_YEARLY: { headers: string[]; rows: Row[] } = {
  headers: ["Mar 2023", "Mar 2022", "Mar 2021"],
  rows: [
    ["Promoters", "71.80%", "72.04%", "72.51%"],
    ["Foreign Institutions", "11.90%", "12.14%", "12.60%"],
    ["Domestic Institutions", "10.20%", "10.21%", "10.85%"],
    ["Public", "6.07%", "5.61%", "6.04%"],
  ],
};

const DEFAULT_DOCUMENTS: { title: string; url: string }[] = [
  { title: "Annual Report 2023-24", url: "https://www.tcs.com/content/dam/tcs/investor-relations/annual-report-2023-24.pdf" },
  { title: "Full statements", url: "/company/TCS/consolidated/" },
  { title: "Screener page", url: "https://www.screener.in/company/TCS/" },
];

const DEFAULT_ABOUT =
  "Tata Consultancy Services Limited (TCS) is an Indian multinational information technology services and " +
  "consulting company headquartered in Mumbai, with operations in 150 locations across 46 countries. A part " +
  "of the Tata Group, TCS is among the largest IT services brands in the world.";

const dataRow = ([label, ...cells]: Row) =>
  `<tr><td class="text">${label}</td>${cells.map((c) => `<td class="number">${c}</td>`).join("")}</tr>`;

const annualHeaderRow = (years: YearCol[]) =>
  `<tr><th></th>${years.map((y) => `<th data-date-key="${y.key}">${y.label}</th>`).join("")}</tr>`;

const plainHeaderRow = (headers: string[]) => `<tr><th></th>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>`;

const dataTable = (headerRow: string, rows: Row[], secondHeaderRow?: string[]) =>
  `<table class="data-table">${headerRow}${
    secondHeaderRow ? `<tr>${secondHeaderRow.map((c) => `<th>${c}</th>`).join("")}</tr>` : ""
  }${rows.map(dataRow).join("")}</table>`;

const section = (id: string, title: string, inner: string) => `<section id="${id}">\n<h2>${title}</h2>\n${inner}\n</section>`;

const TOP_RATIOS_UL = `
<ul id="top-ratios">
  <li><span class="name">Market Cap </span><span class="nowrap value">₹ <span class="number">7,96,269</span> <small>Cr</small></span></li>
  <li><span class="name">Current Price </span><span class="nowrap value">₹ <span class="number">2,201</span></span></li>
  <li><span class="name">High / Low </span><span class="nowrap value">₹ <span class="number">3,350</span> / <span class="number">1,976</span></span></li>
  <li><span class="name">Stock P/E </span><span class="nowrap value">14.8</span></li>
  <li><span class="name">Book Value </span><span class="nowrap value">₹ <span class="number">331</span></span></li>
  <li><span class="name">Dividend Yield </span><span class="nowrap value">0.55 %</span></li>
  <li><span class="name">ROCE </span><span class="nowrap value">66.9 %</span></li>
  <li><span class="name">ROE </span><span class="nowrap value">51.9 %</span></li>
  <li><span class="name">Face Value </span><span class="nowrap value">₹ <span class="number">1.00</span></span></li>
</ul>`;

function buildScreenerPage(opts: PageOpts): string {
  const name = opts.name;
  const about = opts.about ?? DEFAULT_ABOUT;
  const website = opts.website ?? "https://www.tcs.com";
  const codes = opts.codes ?? "html";
  const nse = opts.nse ?? "TCS";
  const bse = opts.bse ?? "532540";
  const years = opts.years ?? DEFAULT_YEARS;
  const plRows = opts.plRows ?? DEFAULT_PL_ROWS;
  const quarterlyRows = opts.quarterlyRows ?? DEFAULT_QUARTERLY_ROWS;
  const bsRows = opts.bsRows ?? DEFAULT_BS_ROWS;
  const cfRows = opts.cfRows ?? DEFAULT_CF_ROWS;
  const ratioRows = opts.ratioRows ?? DEFAULT_RATIO_ROWS;
  const shpQuarterly = opts.shpQuarterly ?? DEFAULT_SHP_QUARTERLY;
  const shpYearly = opts.shpYearly ?? DEFAULT_SHP_YEARLY;
  const documents = opts.documents ?? DEFAULT_DOCUMENTS;

  const codesBlock =
    codes === "html"
      ? `<b>NSE: </b>${nse} &nbsp;|&nbsp;<b>BSE: </b>${bse}`
      : codes === "json"
        ? `<script id="company-data" type="application/json">{"nse":"${nse}","bse":"${bse}"}</script>`
        : "";
  const websiteHost = website ? website.replace(/^https?:\/\//, "") : "";
  const linksBlock = `${codesBlock}${
    website ? ` <a rel="nofollow" href="${website}">${websiteHost}</a> &nbsp;·&nbsp;` : ""
  }<a rel="nofollow" href="https://www.screener.in/directory/Top-1000-companies/">Explore peers</a>`;

  const aboutArea =
    opts.aboutShape === "nested-sub"
      ? `<div class="company-information">
  <div class="company-links">${linksBlock}</div>
  <div class="company-about">
    <div class="sub"><p>${about}</p></div>
  </div>
</div>`
      : `<div class="company-information">
  <div class="company-about">
    <div class="company-links">${linksBlock}</div>
  </div>
  <div class="sub"><p>${about}</p></div>
</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"/><title>${name} - Stock Screener</title></head>
<body>
<div class="container">
<h1>${name}</h1>
${aboutArea}
${TOP_RATIOS_UL}
${section("quarters", "Quarterly Results", dataTable(plainHeaderRow(QUARTERLY_HEADERS), quarterlyRows))}
${section("profit-loss", "Profit &amp; Loss", dataTable(annualHeaderRow(years), plRows))}
${section("balance-sheet", "Balance Sheet", dataTable(annualHeaderRow(years), bsRows))}
${section("cash-flow", "Cash Flow", dataTable(annualHeaderRow(years), cfRows, opts.cfSecondHeaderRow))}
${section("ratios", "Ratios", dataTable(annualHeaderRow(years), ratioRows))}
<section id="shareholding">
<h2>Shareholding Pattern</h2>
<div id="quarterly-shp">${dataTable(plainHeaderRow(shpQuarterly.headers), shpQuarterly.rows)}</div>
<div id="yearly-shp">${dataTable(plainHeaderRow(shpYearly.headers), shpYearly.rows)}</div>
</section>
${section("documents", "Documents", `<ul>${documents
    .map((doc) => `<li><a href="${doc.url}" rel="nofollow" target="_blank">${doc.title}&nbsp;<span class="fas fa-external-link-alt"></span></a></li>`)
    .join("")}</ul>`)}
</div>
</body>
</html>`;
}

const TCS_NAME = "Tata Consultancy Services Ltd";
const tcsPage = buildScreenerPage({ name: TCS_NAME });

const bdlShellPage = buildScreenerPage({

  name: "Bharat Dynamics Ltd",
  about: "Bharat Dynamics Limited is an Indian state-owned manufacturer of ammunitions and missile systems.",
  website: "https://bdl-india.in",
  codes: "html",
  nse: "BDL",
  bse: "541961",
  years: [],
  plRows: [["Sales"], ["Expenses"], ["Operating Profit"]],
});

const bdlStandalonePage = buildScreenerPage({
  name: "Bharat Dynamics Ltd",
  about: "Bharat Dynamics Limited is an Indian state-owned manufacturer of ammunitions and missile systems.",
  website: "https://bdl-india.in",
  codes: "html",
  nse: "BDL",
  bse: "541961",
  years: [
    { key: "2024-03-31", label: "Mar 2024" },
    { key: "2023-03-31", label: "Mar 2023" },
    { key: "2022-03-31", label: "Mar 2022" },
    { key: "2021-03-31", label: "Mar 2021" },
  ],
  plRows: [
    ["Sales", "3,588", "2,867", "2,415", "1,878"],
    ["Expenses", "2,865", "2,338", "2,014", "1,603"],
    ["Operating Profit", "723", "529", "401", "275"],
    ["Net profit", "482", "322", "265", "212"],
  ],
});

const dwarkeshShellPage = buildScreenerPage({

  name: "Dwarkesh Industries Ltd",
  website: "https://www.dwarkesh.co.in",
  codes: "none",
  years: [
    { key: "TTM", label: "TTM" },
    { key: "2024-03-31", label: "Mar 2024" },
  ],
  plRows: [
    ["Sales", "879", "776"],
    ["Expenses", "701", "623"],
  ],
});

const dwarkeshStandalonePage = buildScreenerPage({
  name: "Dwarkesh Industries Ltd",
  website: "https://www.dwarkesh.co.in",
  codes: "none",
  years: DEFAULT_YEARS,
  plRows: [
    ["Sales", "2,447", "1,733", "988"],
    ["Expenses", "1,905", "1,402", "841"],
    ["Net profit", "312", "199", "87"],
  ],
});

describe("parseTable — headers and value forms (via getScreenerData)", () => {
  test("profit-loss headers = the <th> year labels in order; the header row is never a data row", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.profitLoss.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);

    expect(d.profitLoss.rows.some((r) => r.label.startsWith("Mar 20"))).toBe(false);
    expect(d.profitLoss.rows[0]!.label).toBe("Sales");
  });

  test("value forms: comma grouping stripped, '—' → null, '(123)' → -123, '%' stripped, '₹' stripped", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(rowByLabel(d.profitLoss, "Sales")!.values).toEqual([230654, 195774, 167311]);
    expect(rowByLabel(d.profitLoss, "Other Income")!.values).toEqual([6116, 4705, null]);
    expect(rowByLabel(d.profitLoss, "Net profit")!.values).toEqual([46099, 38322, -123]);
    expect(rowByLabel(d.profitLoss, "EPS in Rs")!.values).toEqual([126.5, 104.4, -0.34]);
    expect(rowByLabel(d.profitLoss, "OPM %")!.values).toEqual([24.6, 25.3, 25.9]);
    expect(rowByLabel(d.balanceSheet, "Book Value (₹)")!.values).toEqual([810, 675, 560]);
  });

  test("label trailing ' +' stripped: 'Sales +' → 'Sales', 'Expenses +' → 'Expenses'", async () => {
    const page = buildScreenerPage({ name: TCS_NAME, quarterlyRows: [["Sales +", "64,259", "62,328", "58,700", "57,185"]] });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.quarterly.rows.map((r) => r.label)).toEqual(["Sales"]);
    expect(d.quarterly.rows[0]!.values).toEqual([64259, 62328, 58700, 57185]);

    expect(rowByLabel(d.profitLoss, "Expenses")!.values).toEqual([173987, 146214, 124063]);
    expect(rowByLabel(d.cashFlow, "Cash from Operating Activity")!.values).toEqual([53923, 44761, 39864]);
  });

  test("a SECOND all-<th> row is skipped entirely: headers stay from the FIRST th row", async () => {
    const page = buildScreenerPage({ name: TCS_NAME, cfSecondHeaderRow: ["Units", "₹ Crore", "₹ Crore", "₹ Crore"] });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.cashFlow.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);
    expect(d.cashFlow.rows.map((r) => r.label)).not.toContain("Units");
    expect(d.cashFlow.rows).toHaveLength(4);
  });
});

describe("getScreenerData — every statement section parses", () => {
  test("quarterly results: quarter headers + rows", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.quarterly.headers).toEqual(["Sep 2024", "Jun 2024", "Mar 2024", "Dec 2023"]);
    expect(rowByLabel(d.quarterly, "Sales")!.values).toEqual([64259, 62328, 58700, 57185]);
    expect(rowByLabel(d.quarterly, "Net profit")!.values).toEqual([12211, 11792, 11332, 10906]);
  });

  test("balance sheet: year headers + rows", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.balanceSheet.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);
    expect(rowByLabel(d.balanceSheet, "Reserves")!.values).toEqual([293930, 244476, 203658]);
    expect(rowByLabel(d.balanceSheet, "Total Liabilities")!.values).toEqual([303651, 249522, 207823]);
  });

  test("cash flow: year headers, parenthesised outflows negative", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.cashFlow.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);
    expect(rowByLabel(d.cashFlow, "Cash from Investing Activity")!.values).toEqual([-13296, -16166, -12777]);
    expect(rowByLabel(d.cashFlow, "Net Cash Flow")!.values).toEqual([9486, 7673, 9523]);
  });

  test("ratios table: year headers + ratio rows", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.ratiosTable.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);
    expect(rowByLabel(d.ratiosTable, "ROCE %")!.values).toEqual([66.9, 64.6, 61]);
    expect(rowByLabel(d.ratiosTable, "Debtor Days")!.values).toEqual([76, 72, 70]);
  });
});

describe("parseShareholding — series routing and the quarterly-first rule", () => {
  test("periods come from the QUARTERLY table; the yearly table is ignored (break after first)", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.shareholding).not.toBeNull();
    expect(d.shareholding!.periods).toEqual(["Sep 2023", "Jun 2023", "Mar 2023", "Dec 2022"]);
    expect(d.shareholding!.periods).not.toContain("Mar 2021");
  });

  test("series routing: Promoters / Foreign Institutions / Domestic Institutions / Public land in their OWN arrays", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    const sh = d.shareholding!;
    expect(sh.promoter).toEqual([null, 71.72, 71.8, 71.8]);
    expect(sh.fii).toEqual([12.14, 12.05, 11.9, 11.75]);
    expect(sh.dii).toEqual([11, 10.5, 10.2, null]);
    expect(sh.publicPct).toEqual([4.83, 5.72, 6.07, 5.43]);
  });

  test("CRITICAL leak guard: 'Foreign Institutions' populates fii[], never promoter[] — a null promoter slot stays null", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    const sh = d.shareholding!;

    expect(sh.promoter[0]).toBeNull();
    expect(sh.fii[0]).toBe(12.14);
  });

  test("government series: 'Central Government' routes to government[] (not dii[]); the short row backfills and 'State Government' merges into the null slots", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    const sh = d.shareholding!;

    expect(sh.government).toEqual([0.01, 0.01, 0.02, 0.02]);
    expect(sh.dii).not.toContain(0.01);
  });

  test("'State Government' rows land in government[] (2026-09-19 parser fix — they used to be silently dropped)", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    const sh = d.shareholding!;

    expect(sh.government).toEqual([0.01, 0.01, 0.02, 0.02]);
    expect(sh.government).toContain(0.02);
    for (const series of [sh.promoter, sh.fii, sh.dii, sh.publicPct]) {
      expect(series).not.toContain(0.02);
    }
  });
});

describe("parseDocuments", () => {
  test("only absolute http(s) anchors kept (relative ignored); screener.in links ARE kept; titles cleaned", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.documents).toEqual([
      { title: "Annual Report 2023-24", url: "https://www.tcs.com/content/dam/tcs/investor-relations/annual-report-2023-24.pdf" },
      { title: "Screener page", url: "https://www.screener.in/company/TCS/" },
    ]);

  });

  test("capped at 20 links even when the page serves more", async () => {
    const docs = Array.from({ length: 25 }, (_, i) => ({ title: `Annual Report ${2000 + i}`, url: `https://www.tcs.com/reports/report-${i}.pdf` }));
    const page = buildScreenerPage({ name: TCS_NAME, documents: docs });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.documents).toHaveLength(20);
    expect(d.documents[0]).toEqual({ title: "Annual Report 2000", url: "https://www.tcs.com/reports/report-0.pdf" });
    expect(d.documents[19]).toEqual({ title: "Annual Report 2019", url: "https://www.tcs.com/reports/report-19.pdf" });
  });
});

describe("parseCompanyInfo — about / website / exchange codes", () => {
  test("about from the sub div, website = the nofollow non-screener.in anchor, NSE/BSE via the HTML form", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(d.about).toBe(DEFAULT_ABOUT);
    expect(d.website).toBe("https://www.tcs.com");
    expect(d.nseCode).toBe("TCS");
    expect(d.bseCode).toBe("532540");
  });

  test("&nbsp;-adjacent NSE/BSE codes: the capture artifact is stripped and entity/tag mixes still parse (2026-09-19 fix)", async () => {

    const p1 = tcsPage.replace("<b>NSE: </b>TCS &nbsp;", "<b>NSE: </b>TCS&nbsp;");
    serveRoutes({ [consolidatedUrl("TCS")]: p1 });
    expect((await getScreenerData("TCS")).nseCode).toBe("TCS");

    const p2 = buildScreenerPage({ name: TCS_NAME, nse: "INFY" }).replace("<b>NSE: </b>INFY", "<b>NSE: &nbsp;</b>INFY");
    serveRoutes({ [consolidatedUrl("TCS")]: p2 });
    expect((await getScreenerData("TCS")).nseCode).toBe("INFY");

    const p3 = tcsPage.replace("<b>BSE: </b>532540", "<b>BSE: &nbsp;</b>532540");
    serveRoutes({ [consolidatedUrl("TCS")]: p3 });
    expect((await getScreenerData("TCS")).bseCode).toBe("532540");
  });

  test("nested company-about > sub shape → the fallback regex still extracts the about", async () => {
    const page = buildScreenerPage({ name: TCS_NAME, aboutShape: "nested-sub" });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.about).toBe(DEFAULT_ABOUT);
    expect(d.website).toBe("https://www.tcs.com");
  });

  test("a very long about is sliced to 1500 chars", async () => {
    const longAbout = "This is a deliberately long company description used to pin the about cap. ".repeat(80);
    const page = buildScreenerPage({ name: TCS_NAME, about: longAbout });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.about!.length).toBe(1500);
    expect(d.about!.startsWith("This is a deliberately long")).toBe(true);
  });

  test("NSE/BSE via the embedded JSON form (\"nse\":\"...\" / \"bse\":\"...\")", async () => {
    const page = buildScreenerPage({ name: TCS_NAME, codes: "json" });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.nseCode).toBe("TCS");
    expect(d.bseCode).toBe("532540");
  });

  test("no codes on the page → honest fallback: nseCode = ticker, bseCode = null", async () => {
    const page = buildScreenerPage({ name: TCS_NAME, codes: "none" });
    serveRoutes({ [consolidatedUrl("TCS")]: page });
    const d = await getScreenerData("TCS");
    expect(d.nseCode).toBe("TCS");
    expect(d.bseCode).toBeNull();
  });
});

describe("getScreenerData — fetch flow, consolidated→standalone fallback, errors, cookies", () => {
  test("consolidated happy path: EXACTLY 2 fetches (homepage warmup + consolidated, no standalone), full dossier", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("TCS");
    expect(fetchCalls.map((c) => c.url)).toEqual([HOME, consolidatedUrl("TCS")]);
    expect(d.variant).toBe("consolidated");
    expect(d.ticker).toBe("TCS");
    expect(d.name).toBe(TCS_NAME);
    expect(d.url).toBe("https://screener.in/company/TCS/");
    expect(d.fetchedAt).toBeTruthy();

    expect(d.ratios.marketCapCr).toBe(796269);
    expect(d.ratios.currentPrice).toBe(2201);
    expect(d.ratios.high52).toBe(3350);
    expect(d.ratios.low52).toBe(1976);
    expect(d.ratios.stockPE).toBe(14.8);
    expect(d.ratios.rocePct).toBe(66.9);
    expect(d.peers).toEqual([]);
  });

  test("empty consolidated shell (BDL: row labels, no year columns) → falls back to the standalone page", async () => {
    serveRoutes({ [consolidatedUrl("BDL")]: bdlShellPage, [standaloneUrl("BDL")]: bdlStandalonePage });
    const d = await getScreenerData("BDL");

    expect(fetchCalls.map((c) => c.url)).toEqual([HOME, consolidatedUrl("BDL"), HOME, standaloneUrl("BDL")]);
    expect(d.variant).toBe("standalone");

    expect(d.profitLoss.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022", "Mar 2021"]);
    expect(rowByLabel(d.profitLoss, "Sales")!.values).toEqual([3588, 2867, 2415, 1878]);
    expect(d.name).toBe("Bharat Dynamics Ltd");
  });

  test("TTM-only + single ISO year column still counts as a shell → falls back to standalone (the >=2 rule)", async () => {
    serveRoutes({ [consolidatedUrl("DWARKESH")]: dwarkeshShellPage, [standaloneUrl("DWARKESH")]: dwarkeshStandalonePage });
    const d = await getScreenerData("DWARKESH");

    expect(fetchCalls.map((c) => c.url)).toEqual([HOME, consolidatedUrl("DWARKESH"), HOME, standaloneUrl("DWARKESH")]);
    expect(d.variant).toBe("standalone");
    expect(d.profitLoss.headers).toEqual(["Mar 2024", "Mar 2023", "Mar 2022"]);
    expect(rowByLabel(d.profitLoss, "Sales")!.values).toEqual([2447, 1733, 988]);
  });

  test("404 on both company URLs → rejects with 'page unavailable' (NOT the retryable rate-limit error)", async () => {
    serveRoutes({});
    let err: unknown;
    try {
      await getScreenerData("NOPE");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("screener.in page unavailable for NOPE");
    expect(err).not.toBeInstanceOf(ScreenerRateLimitedError);

    expect(companyFetchUrls()).toEqual([consolidatedUrl("NOPE"), standaloneUrl("NOPE")]);
  });

  test("HTTP 403 → rejects with ScreenerRateLimitedError (retryable), no standalone attempt", async () => {
    fetchImpl = async (url) => {
      if (url === HOME) return okHtml("<html></html>");
      if (url === consolidatedUrl("RLTD")) return new Response("Forbidden", { status: 403 });
      return notFound();
    };
    let err: unknown;
    try {
      await getScreenerData("RLTD");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ScreenerRateLimitedError);
    expect((err as Error).message).toContain("HTTP 403");
    expect(fetchCalls.map((c) => c.url)).toEqual([HOME, consolidatedUrl("RLTD")]);
  });

  test("HTTP 429 → rejects with ScreenerRateLimitedError", async () => {
    fetchImpl = async (url) => {
      if (url === HOME) return okHtml("<html></html>");
      if (url === consolidatedUrl("TOOBUSY")) return new Response("Too Many Requests", { status: 429 });
      return notFound();
    };
    let err: unknown;
    try {
      await getScreenerData("TOOBUSY");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ScreenerRateLimitedError);
    expect((err as Error).message).toContain("HTTP 429");
  });

  test("HTTP 500 → rejects with ScreenerRateLimitedError (a transient server error is NOT page-missing — 2026-11-15 fetch-run fix)", async () => {

    fetchImpl = async (url) => {
      if (url === HOME) return okHtml("<html></html>");
      if (url === consolidatedUrl("BLIP")) return new Response("Internal Server Error", { status: 500 });
      return notFound();
    };
    let err: unknown;
    try {
      await getScreenerData("BLIP");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ScreenerRateLimitedError);
    expect((err as Error).message).toContain("HTTP 500");
    expect((err as Error).message).toContain("transient");
  });

  test("searchScreener HTTP 429 → THROWS the retryable error (the old silent [] masqueraded as no-hits and parked companies — 2026-11-15 fetch-run fix)", async () => {
    fetchImpl = async (url) => {
      if (url.startsWith(`${HOME}api/company/search/`)) return new Response("Too Many Requests", { status: 429 });
      return notFound();
    };
    let err: unknown;
    try {
      await screener.searchScreener("TCS", 3);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ScreenerRateLimitedError);
    expect((err as Error).message).toContain("HTTP 429");
  });

  test("searchScreener HTTP 200 with zero hits → honest [] (never an error)", async () => {
    fetchImpl = async (url) => {
      if (url.startsWith(`${HOME}api/company/search/`)) {
        return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return notFound();
    };
    expect(await screener.searchScreener("NOHITS", 3)).toEqual([]);
  });

  test("ticker normalization: 'tcs.NS' fetches /company/TCS/ paths and reports the bare ticker", async () => {
    serveRoutes({ [consolidatedUrl("TCS")]: tcsPage });
    const d = await getScreenerData("tcs.NS");
    expect(companyFetchUrls()).toEqual([consolidatedUrl("TCS")]);
    expect(d.ticker).toBe("TCS");
    expect(d.url).toBe("https://screener.in/company/TCS/");
    expect(d.name).toBe(TCS_NAME);
  });

  test("cookie warmup: a homepage set-cookie rides along on the company-page request", async () => {
    fetchImpl = async (url) => {
      if (url === HOME) {
        return new Response("<!DOCTYPE html><html><body><h1>Screener home</h1></body></html>", {
          status: 200,
          headers: { "Set-Cookie": "csrftoken=abc123; Path=/; Secure" },
        });
      }
      if (url === consolidatedUrl("TCS")) return okHtml(tcsPage);
      return notFound();
    };
    const d = await getScreenerData("TCS");
    expect(d.variant).toBe("consolidated");

    expect(fetchCalls[0]!.url).toBe(HOME);
    const companyCall = fetchCalls.find((c) => c.url.includes("/company/"))!;
    expect(companyCall).toBeDefined();

    const headers = new Headers(companyCall.init?.headers);
    expect(headers.get("Cookie")).toContain("csrftoken=abc123");

    fetchCalls.length = 0;
    await getScreenerData("TCS");
    expect(companyFetchUrls()).toEqual([consolidatedUrl("TCS")]);
    const headers2 = new Headers(fetchCalls[0]!.init?.headers);
    expect(headers2.get("Cookie")).toContain("csrftoken=abc123");
  });

  test("a DNS/network failure rejects with ScreenerNetworkError — NEVER the rate-limit class (the import ladder must not sleep 5h on a blip)", async () => {
    fetchImpl = async () => {
      const e = new TypeError("fetch failed: getaddrinfo ENOTFOUND screener.in");
      throw e;
    };
    let err: unknown;
    try {
      await getScreenerData("NETDOWN");
    } catch (e2) {
      err = e2;
    }
    expect(err).toBeInstanceOf(ScreenerNetworkError);
    expect(err).not.toBeInstanceOf(ScreenerRateLimitedError);
    expect((err as Error).message).toContain("ENOTFOUND");
  });

  test("a stalled body (timeout abort) rejects with ScreenerNetworkError, never rate-limit", async () => {
    fetchImpl = async () => {
      const e = new Error("The operation was aborted");
      e.name = "AbortError";
      throw e;
    };
    let err: unknown;
    try {
      await getScreenerData("STALL");
    } catch (e2) {
      err = e2;
    }
    expect(err).toBeInstanceOf(ScreenerNetworkError);
    expect(err).not.toBeInstanceOf(ScreenerRateLimitedError);
  });
});

describe("screener.in (S) standalone-marked consolidated pages (2026-11-24 parser fix)", () => {
  const markedYears: YearCol[] = [
    { key: "2025-03-31", label: "Mar 2025 (S)" },
    { key: "2024-03-31", label: "Mar 2024 (S)" },
    { key: "2023-03-31", label: "Mar 2023 (S)" },
  ];
  const markedConsolidatedPage = buildScreenerPage({
    name: "Pyramid Technoplast Ltd",
    website: "https://pyramid.example",
    nse: "PYRAMID",
    bse: "543995",
    years: markedYears,
    plRows: [
      ["Sales", "591", "532", "480"],
      ["Expenses", "548", "488", "430"],
      ["Operating Profit", "43", "44", "50"],
      ["Net Profit", "27", "29", "32"],
    ],
  });
  const plainStandalonePage = buildScreenerPage({
    name: "Pyramid Technoplast Ltd",
    website: "https://pyramid.example",
    nse: "PYRAMID",
    bse: "543995",
    years: [
      { key: "2025-03-31", label: "Mar 2025" },
      { key: "2024-03-31", label: "Mar 2024" },
      { key: "2023-03-31", label: "Mar 2023" },
    ],
    plRows: [
      ["Sales", "591", "532", "480"],
      ["Expenses", "548", "488", "430"],
      ["Operating Profit", "43", "44", "50"],
      ["Net Profit", "27", "29", "32"],
    ],
  });

  test("a consolidated page whose every year column carries (S) falls back to the plain standalone page", async () => {
    serveRoutes({
      [consolidatedUrl("PYRAMID")]: markedConsolidatedPage,
      [standaloneUrl("PYRAMID")]: plainStandalonePage,
    });
    const d = await getScreenerData("PYRAMID");
    expect(d.variant).toBe("standalone");
    expect(d.profitLoss.headers).toEqual(["Mar 2025", "Mar 2024", "Mar 2023"]);
    const sales = rowByLabel(d.profitLoss, "Sales");
    expect(sales.values).toEqual([591, 532, 480]);
  });

  test("if the standalone fetch 404s, the (S)-marked consolidated page still parses (suffix tolerated)", async () => {
    serveRoutes({ [consolidatedUrl("PYRAMID")]: markedConsolidatedPage });
    const d = await getScreenerData("PYRAMID");
    expect(d.variant).toBe("consolidated");
    expect(d.profitLoss.headers).toEqual(["Mar 2025 (S)", "Mar 2024 (S)", "Mar 2023 (S)"]);
    const np = rowByLabel(d.profitLoss, "Net Profit");
    expect(np.values).toEqual([27, 29, 32]);
  });

  test("a true consolidated page (plain headers) is never treated as standalone-marked", async () => {
    serveRoutes({
      [consolidatedUrl("TCS")]: tcsPage,
      [standaloneUrl("TCS")]: plainStandalonePage,
    });
    const d = await getScreenerData("TCS");
    expect(d.variant).toBe("consolidated");
    expect(d.profitLoss.headers).toEqual(DEFAULT_YEARS.map((y) => y.label));
  });
});
