import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface SebiRow {
  id: string;
  ticker: string;
  orderNo: string | null;
  dateKey: string;
  category: string;
  summary: string;
  summaryKey: string;
  partyName: string;
  orderUrl: string | null;
  sourceName: string;
  note: string | null;
}

let sebiRows: SebiRow[] = [];
let companyRows: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];

const fakeDb = {
  sebiOrderRow: {

    findMany: async (args: { where: { dateKey: { in: string[] } }; select: Record<string, boolean> }) =>
      sebiRows
        .filter((r) => args.where.dateKey.in.includes(r.dateKey))
        .map((r) => ({ ticker: r.ticker, dateKey: r.dateKey, summaryKey: r.summaryKey })),
    createMany: async ({ data }: { data: Array<Omit<SebiRow, "id">> }) => {
      for (const d of data) sebiRows.push({ id: `so${sebiRows.length}`, ...d });
      return { count: data.length };
    },
  },
  company: {
    findMany: async (_args: { select: Record<string, boolean> }) =>
      companyRows.map((r) => ({ ticker: r.ticker, name: r.name, sector: r.sector, marketCapCr: r.marketCapCr })),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

type StubMode = { kind: "reject" } | { kind: "serve"; routes: Array<{ match: string; body: string; status?: number }> };
let stubMode: StubMode = { kind: "reject" };
let fetchCalls: string[] = [];

const realSebiFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetchCalls.push(`${init?.method ?? "GET"} ${url}`);
    if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
    for (const r of stubMode.routes) {
      if (url.includes(r.match)) return new Response(r.body, { status: r.status ?? 200 });
    }
    return new Response("refused", { status: 403 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realSebiFetch;
});

const SUT_PATH = require.resolve("../../src/lib/market-data/sebi-orders");
const SUT_FRESH = SUT_PATH + "?iso=sebi-orders-test";
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
for (const p of [SUT_PATH, RESOLVER_PATH, CACHE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const FRESH_RESOLVER = await import(RESOLVER_PATH + "?iso=sebi-orders-resolver-bind");
FRESH_RESOLVER.resetResolverCacheForTests();
const resolverMaskFactory = () => ({ ...FRESH_RESOLVER });
mock.module(RESOLVER_PATH, resolverMaskFactory);
mock.module("@/lib/market-data/company-resolver", resolverMaskFactory);
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/sebi-orders");

beforeEach(() => {
  sebiRows = [];
  stubMode = { kind: "reject" };
  fetchCalls = [];

  liveCompanyFixtures();

  const g = globalThis as typeof globalThis & { __sebiOrdersFetchState?: { inflight: Promise<unknown> | null } };
  g.__sebiOrdersFetchState = { inflight: null };
});

function liveCompanyFixtures(): void {
  companyRows = [
    { ticker: "SUZLON", name: "Suzlon Energy Ltd", sector: "Power", marketCapCr: 40000 },
    { ticker: "IOC", name: "Indian Oil Corporation Limited", sector: "Oil & Gas", marketCapCr: 180000 },
    { ticker: "MFSL", name: "Max Financial Services Limited", sector: "Financial Services", marketCapCr: 25000 },
    { ticker: "RELIGARE", name: "Religare Enterprises Ltd", sector: "Financial Services", marketCapCr: 9000 },
    { ticker: "XYZSTEEL", name: "XYZ Steel Ltd", sector: "Metals", marketCapCr: 5000 },
  ];
}

const SEBI_LISTING_PAGE = `<html><body>
<form name="homeForm" method="post" action="/sebiweb/home/HomeAction.do;jsessionid=7A675B64C6B9E5EB356BDCA2A3C531A9">
<input type="hidden" name="sid" value="2">
<input type="hidden" name="ssidhidden" value="9" />
<input type="hidden" name="smidhidden" value="2" />
<input type="hidden" name="sectName" value="Enforcement">
<input type="hidden" name="nextValue" value="1">
<div class="pay_now alert-success">For Online Payment of Penalties under sec 11B(2) of SEBI Act, 1992 w.r.t orders passed from September 01, 2020, Click on <a href="https://siportal.sebi.gov.in/intermediary/AOPaymentGateway.html" target="_blank">PAY NOW</a></div>
<div class="pagination"><div class="pagination_inner"><p>1 to 25 of 6433 records</p></div></div>
<div class='main_full top_space'>
<div class='table-scrollable'>
<table class='table table-striped table-bordered table-hover bordered fix_table dataTable no-footer' id='sample_1' role='grid' aria-describedby='sample_1_info'>
<thead>
<tr role='row'>
<th style='width:18%'>Date</th>
<th>Title</th>
</tr>
</thead>
<tbody>
<tr role='row' class='odd'>
<td>Nov 03, 2026</td>
<td><a href="https://www.sebi.gov.in/sebi_data/attachdocs/nov-2026/exemption_order_embil.pdf"  target="_blank" title="Exemption Order in the matter of Emmbi Industries Limited" class="points"> Exemption Order in the matter of Emmbi Industries Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Sep 29, 2026</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/sep-2026/corrigendum-to-the-final-order-in-the-matter-of-adani-group-companies-for-alleged-mps-violation_104795.html"  target="_blank" title="Corrigendum to the final order in the matter of Adani Group Companies for alleged MPS violation" class="points"> Corrigendum to the final order in the matter of Adani Group Companies for alleged MPS violation</a>
</tr>
<tr role='row' class='odd'>
<td>Aug 24, 2026</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/aug-2026/order-in-the-matter-of-max-financial-services-limited_103935.html"  target="_blank" title="Order in the matter of Max Financial Services Limited" class="points"> Order in the matter of Max Financial Services Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Aug 13, 2026</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/aug-2026/order-under-section-15-i-3-of-the-sebi-act-1992-in-the-matter-of-suspected-insider-trading-activity-of-certain-entities-in-the-scrip-of-indian-oil-corporation-ltd-_103590.html"  target="_blank" title="Order under section 15 I-3 of the SEBI Act, 1992 in the matter of suspected insider trading activity of certain entities in the scrip of Indian Oil Corporation Ltd." class="points"> Order under section 15 I-3 of the SEBI Act, 1992 in the matter of suspected insider trading activity of certain entities in the scrip of Indian Oil Corporation Ltd.</a>
</tr>
<tr role='row' class='odd'>
<td>May 29, 2026</td>
<td><a href="https://www.sebi.gov.in/sebi_data/attachdocs/may-2026/ORDER_1780045331.pdf"  target="_blank" title="Order under Section 15I-3 of the SEBI Act and Section 23I-3 of the SCRA in the matter of Suzlon Energy Limited" class="points"> Order under Section 15I-3 of the SEBI Act and Section 23I-3 of the SCRA in the matter of Suzlon Energy Limited</a>
</tr>
</tbody>
</table>
</div>
</div>
<div class="pagination"><div class="pagination_inner"><p>1 to 25 of 6433 records</p></div></div>
<div class="main_full" style="margin-bottom:10px;">
<div class="alert-success"><strong>11 B Order Summary</strong> <a href="javascript:void(0)">Click here</a></div>
<div class="table-scrollable table-scrollable-borderless">
<table class="table table-striped table-hover ordersum">
<thead><tr><th>Year</th><th>Download File</th></tr></thead>
<tbody>
<tr><td>2022 </td><td class="dwnld-icon"><a href="https://www.sebi.gov.in/enforcement/orders/Order-11B-2022.xlsx" title="Download"><i class="fa fa-download" aria-hidden="true"></i></a></td></tr>
<tr><td>2021 </td><td class="dwnld-icon"><a href="https://www.sebi.gov.in/enforcement/orders/Order-11B-2021.xlsx" title="Download"><i class="fa fa-download" aria-hidden="true"></i></a></td></tr>
</tbody>
</table>
</div>
<div style="margin-top: 10px;"><b>Disclaimer:</b> Data is provided for convenience. In case of any discrepancy, kindly refer to the original order on website.<br/>"Some of the orders may have been appealed in SAT/SC and directions may have been stayed or set aside. Information regarding filing of appeal / status of appeal is not incorporated in the data."</div>
</div>
</form>
</body></html>`;

const SEBI_SAT_PAGE = `<html><body>
<nav class="cfc-main-header"><ol class="cfc-breadcrumb"><li><a href="https://www.sebi.gov.in/index.html">Home</a> </li><li>&raquo;</li><li><a href="https://www.sebi.gov.in/enforcement.html">Enforcement</a></li><li>&raquo;</li><li><a href="https://www.sebi.gov.in/enforcement/orders.html">Orders</a></li><li>&raquo;</li><li class="active_page">Orders of SAT</li></ol></nav>
<div class='main_full top_space'>
<div class='table-scrollable'>
<table class='table table-striped table-bordered table-hover bordered fix_table dataTable no-footer' id='sample_1' role='grid' aria-describedby='sample_1_info'>
<thead>
<tr role='row'>
<th style='width:18%'>Date</th>
<th>Title</th>
</tr>
</thead>
<tbody>
<tr role='row' class='odd'>
<td>Jul 06, 2015</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/jul-2015/prime-broking-company-india-limited_30222.html"  target="_blank" title="Prime Broking Company (India) Limited" class="points"> Prime Broking Company (India) Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Jul 06, 2015</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/jul-2015/prime-broking-company-india-limited_30223.html"  target="_blank" title="Prime Broking Company (India) Limited" class="points"> Prime Broking Company (India) Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Jul 06, 2015</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/jul-2015/order-in-the-matter-of-xyz-steel-limited_900001.html"  target="_blank" title="Order in the matter of XYZ Steel Limited" class="points"> Order in the matter of XYZ Steel Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Jul 06, 2015</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/jul-2015/order-in-the-matter-of-xyz-steel-limited_900002.html"  target="_blank" title="Order in the matter of XYZ Steel Limited" class="points"> Order in the matter of XYZ Steel Limited</a>
</tr>
<tr role='row' class='odd'>
<td>Jul 02, 2015</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/jul-2015/in-the-matter-of-amresh-a-mody-and-hasumati-a-mody_30206.html"  target="_blank" title="In the matter of Amresh A. Mody and Hasumati A. Mody" class="points"> In the matter of Amresh A. Mody and Hasumati A. Mody</a>
</tr>
</tbody>
</table>
</div>
</div>
<div class="pagination"><div class="pagination_inner"><p>1 to 25 of 2447 records</p></div></div>
<div style="margin-top: 10px;"><b>Disclaimer:</b> Data is provided for convenience. In case of any discrepancy, kindly refer to the original order on website.<br/>"Some of the orders may have been appealed in SAT/SC and directions may have been stayed or set aside. Information regarding filing of appeal / status of appeal is not incorporated in the data."</div>
</body></html>`;

const SEBI_SETTLE_PAGE = `<html><body>
<nav class="cfc-main-header"><ol class="cfc-breadcrumb"><li><a href="https://www.sebi.gov.in/index.html">Home</a> </li><li>&raquo;</li><li><a href="https://www.sebi.gov.in/enforcement.html">Enforcement</a></li><li>&raquo;</li><li class="active_page">Settlement Orders passed by the Board</li></ol></nav>
<div class='main_full top_space'>
<div class='table-scrollable'>
<table class='table table-striped table-bordered table-hover bordered fix_table dataTable no-footer' id='sample_1' role='grid' aria-describedby='sample_1_info'>
<thead>
<tr role='row'>
<th style='width:18%'>Date</th>
<th>Title</th>
</tr>
</thead>
<tbody>
<tr role='row' class='odd'>
<td>Oct 12, 2026</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/oct-2026/corrigendum-to-the-settlement-order-in-the-matter-of-3one4-capital-continuum-ie_105232.html"  target="_blank" title="Corrigendum to the settlement order in the matter of 3One4 Capital Continuum IE" class="points"> Corrigendum to the settlement order in the matter of 3One4 Capital Continuum IE</a>
</tr>
<tr role='row' class='odd'>
<td>Oct 12, 2026</td>
<td><a href="https://www.sebi.gov.in/enforcement/orders/oct-2026/settlement-order-in-the-matter-of-singularity-equity-fund_105156.html"  target="_blank" title="Settlement Order in the matter of Singularity Equity Fund" class="points"> Settlement Order in the matter of Singularity Equity Fund</a>
</tr>
</tbody>
</table>
</div>
</div>
<div class="pagination"><div class="pagination_inner"><p>1 to 25 of 1981 records</p></div></div>
<div style="margin-top: 10px;"><b>Disclaimer:</b> Data is provided for convenience. In case of any discrepancy, kindly refer to the original order on website.<br/>"Some of the orders may have been appealed in SAT/SC and directions may have been stayed or set aside. Information regarding filing of appeal / status of appeal is not incorporated in the data."</div>
</body></html>`;

const SEBI_AJAX_FRAGMENT = `<input type='hidden' name='totalpage' value=258 /><input type='hidden' name='nextDel' value='25'/><input type='hidden' name='nextValue' value='2'/><div class='pagination'><div class='pagination_inner'><p>&nbsp;26 to 50 of 6433 records</p></div></div><div class='main_full top_space'><div class='table-scrollable'><table class='table table-striped table-bordered table-hover bordered fix_table dataTable no-footer' id='sample_1' role='grid' aria-describedby='sample_1_info'><thead><tr role='row'><th style='width:18%'>Date</th><th>Title</th></tr></thead><tr role='row' class='odd'><td>Jul 30, 2026</td><td><a href='https://www.sebi.gov.in/enforcement/orders/jul-2026/final-order-in-the-matter-of-kalahridhaan-trendz-ltd-_103251.html'  target="_blank" title="Final Order in the matter of Kalahridhaan Trendz Ltd." class='points'>Final Order in the matter of Kalahridhaan Trendz Ltd.</a></td></tr><tr role='row' class='odd'><td>May 13, 2026</td><td><a href='https://www.sebi.gov.in/enforcement/orders/may-2026/final-order-in-the-matter-of-suspected-insider-trading-by-certain-entities-in-the-scrip-of-religare-enterprises-ltd-_101405.html'  target="_blank" title="Final order in the matter of suspected insider trading by certain entities in the scrip of Religare Enterprises
Ltd." class='points'>Final order in the matter of suspected insider trading by certain entities in the scrip of Religare Enterprises
Ltd.</a></td></tr></table></div></div><div class='pagination'><div class='pagination_inner'><p>&nbsp;26 to 50 of 6433 records</p></div></div><div class='main_full' style='margin-bottom:10px;'><div class='alert-success'><strong>11 B Order Summary</strong> <a href="javascript:void(0)">Click here</a></div><div style="margin-top: 10px;"><b>Disclaimer:</b> Data is provided for convenience. In case of any discrepancy, kindly refer to the original order on website.<br/>"Some of the orders may have been appealed in SAT/SC and directions may have been stayed or set aside. Information regarding filing of appeal / status of appeal is not incorporated in the data."</div></div>#@#<li><a href='https://www.sebi.gov.in/index.html'>Home</a> </li><li>&raquo;</li><li class='active_page'>Orders of Chairperson/Members</li>`;

describe("parseSebiDateCell — the listing's own date forms", () => {
  test("month-first \"Nov 03, 2026\" (the live cell) · day-first \"03 Nov, 2026\" · numeric DD-MM-YYYY · ISO — anything else null (never a guess)", () => {
    expect(SUT.parseSebiDateCell("Nov 03, 2026")).toBe("2026-11-03");
    expect(SUT.parseSebiDateCell("Jul 06, 2015")).toBe("2015-07-06");
    expect(SUT.parseSebiDateCell("3 Nov 2026")).toBe("2026-11-03");
    expect(SUT.parseSebiDateCell("03 Nov, 2026")).toBe("2026-11-03");
    expect(SUT.parseSebiDateCell("02-11-2026")).toBe("2026-11-02");
    expect(SUT.parseSebiDateCell("2026-10-30")).toBe("2026-10-30");
    expect(SUT.parseSebiDateCell("junk")).toBeNull();
    expect(SUT.parseSebiDateCell("")).toBeNull();
    expect(SUT.parseSebiDateCell("2022")).toBeNull();
    expect(SUT.parseSebiDateCell("Nov 2026")).toBeNull();
    expect(SUT.parseSebiDateCell("32 Nov 2026")).toBeNull();
  });
});

describe("parseSebiOrderListing — the LIVE-PINNED listing table", () => {
  test("the live capture parses: verbatim dates, titles, categories, absolutised document URLs; the 11B downloads table never becomes rows", () => {
    const rows = SUT.parseSebiOrderListing(SEBI_LISTING_PAGE);
    expect(rows).toHaveLength(5);
    const [emmbi, adani, maxfin, ioc, suzlon] = rows;
    expect(emmbi!.dateText).toBe("Nov 03, 2026");
    expect(emmbi!.dateKey).toBe("2026-11-03");
    expect(emmbi!.summary).toBe("Exemption Order in the matter of Emmbi Industries Limited");
    expect(emmbi!.category).toBe("EXEMPTION ORDER");
    expect(emmbi!.orderUrl).toBe("https://www.sebi.gov.in/sebi_data/attachdocs/nov-2026/exemption_order_embil.pdf");
    expect(emmbi!.orderNo).toBeNull();
    expect(adani!.category).toBe("CORRIGENDUM TO THE FINAL ORDER; MPS VIOLATION");
    expect(adani!.dateKey).toBe("2026-09-29");
    expect(maxfin!.category).toBe("ORDER");
    expect(maxfin!.dateKey).toBe("2026-08-24");
    expect(ioc!.category).toBe("ORDER; INSIDER TRADING");
    expect(ioc!.dateKey).toBe("2026-08-13");
    expect(ioc!.orderUrl).toContain("order-under-section-15-i-3");
    expect(suzlon!.category).toBe("ORDER");
    expect(suzlon!.dateKey).toBe("2026-05-29");

    expect(rows.every((r) => !/\.xlsx/.test(r.orderUrl ?? ""))).toBe(true);
  });

  test("the AJAX pagination FRAGMENT parses: single-quoted hrefs, no tbody, the embedded newline inside a title collapsed", () => {
    const rows = SUT.parseSebiOrderListing(SEBI_AJAX_FRAGMENT);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.summary).toBe("Final Order in the matter of Kalahridhaan Trendz Ltd.");
    expect(rows[0]!.dateKey).toBe("2026-07-30");
    expect(rows[0]!.orderUrl).toBe(
      "https://www.sebi.gov.in/enforcement/orders/jul-2026/final-order-in-the-matter-of-kalahridhaan-trendz-ltd-_103251.html",
    );
    expect(rows[1]!.summary).toBe(
      "Final order in the matter of suspected insider trading by certain entities in the scrip of Religare Enterprises Ltd.",
    );
    expect(rows[1]!.dateKey).toBe("2026-05-13");
    expect(rows[1]!.category).toBe("FINAL ORDER; INSIDER TRADING");
  });

  test("a bare-name SAT row carries the LISTING's own label as its category (the site's classification, verbatim)", () => {
    const rows = SUT.parseSebiOrderListing(SEBI_SAT_PAGE, "Orders of SAT");
    expect(rows).toHaveLength(5);
    expect(rows[0]!.summary).toBe("Prime Broking Company (India) Limited");
    expect(rows[0]!.category).toBe("ORDERS OF SAT");
    expect(rows[4]!.summary).toBe("In the matter of Amresh A. Mody and Hasumati A. Mody");
    expect(rows[4]!.category).toBe("ORDERS OF SAT");
    expect(rows[2]!.category).toBe("ORDER");
  });

  test("malformed / empty / shape-drifted HTML → the honest empty array, never a throw", () => {
    expect(SUT.parseSebiOrderListing("")).toEqual([]);
    expect(SUT.parseSebiOrderListing("<html><body><p>Nothing here</p></body></html>")).toEqual([]);
    expect(SUT.parseSebiOrderListing("<html><body>&lt;table&gt;&lt;tr&gt;garbage&lt;/tr&gt;&lt;/table&gt;</body></html>")).toEqual([]);

    expect(
      SUT.parseSebiOrderListing(
        `<table><thead><tr><th>Year</th><th>Download File</th></tr></thead><tbody><tr><td>2022</td><td><a href='https://www.sebi.gov.in/enforcement/orders/Order-11B-2022.xlsx'>the 2022 summary workbook</a></td></tr></tbody></table>`,
      ),
    ).toEqual([]);

    expect(
      SUT.parseSebiOrderListing(
        `<table><thead><tr><th>Date</th><th>Title</th></tr></thead><tr><td>not-a-date</td><td><a href='https://www.sebi.gov.in/o.pdf'>Order in the matter of Some Company Limited</a></td></tr></table>`,
      ),
    ).toEqual([]);
  });

  test("an icon-only anchor falls back to the anchor's own title attribute", () => {
    const html = `<table><thead><tr><th>Date</th><th>Title</th></tr></thead><tr><td>Nov 03, 2026</td><td><a href='https://www.sebi.gov.in/sebi_data/attachdocs/nov-2026/x.pdf' title='Exemption Order in the matter of Emmbi Industries Limited'><i class='fa fa-download'></i></a></td></tr></table>`;
    const rows = SUT.parseSebiOrderListing(html);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.summary).toBe("Exemption Order in the matter of Emmbi Industries Limited");
    expect(rows[0]!.orderUrl).toBe("https://www.sebi.gov.in/sebi_data/attachdocs/nov-2026/x.pdf");
  });
});

describe("buildSummaryKey — the dedupe key known-answer", () => {
  test("case folding + whitespace collapse + the 120-char cut, deterministic", () => {
    expect(SUT.buildSummaryKey("  In the matter of   X  ")).toBe("IN THE MATTER OF X");
    expect(SUT.buildSummaryKey("Final order\nin the matter of X")).toBe("FINAL ORDER IN THE MATTER OF X");
    expect(SUT.buildSummaryKey("AbC")).toBe("ABC");
    expect(SUT.buildSummaryKey("x".repeat(200))).toHaveLength(120);
    expect(SUT.buildSummaryKey("x".repeat(200))).toBe("X".repeat(120));

    expect(SUT.buildSummaryKey("Order in the matter of XYZ Steel Limited ")).toBe(
      SUT.buildSummaryKey("order   IN THE MATTER OF xyz steel limited"),
    );
  });
});

describe("deriveCategoryLabel — the site's own labels, verbatim uppercased", () => {
  test("the order-type phrases the titles print, plus the site's own topical tags", () => {
    expect(SUT.deriveCategoryLabel("Interim Order in the matter of Kore Digital Limited")).toBe("INTERIM ORDER");
    expect(SUT.deriveCategoryLabel("Ex-Parte Interim Order in the matter of cross segment price manipulation by X and Y")).toBe(
      "EX-PARTE INTERIM ORDER; PRICE MANIPULATION",
    );
    expect(SUT.deriveCategoryLabel("CONFIRMATORY ORDER IN THE MATTER OF PAR DRUGS AND CHEMICALS LIMITED")).toBe(
      "CONFIRMATORY ORDER",
    );
    expect(SUT.deriveCategoryLabel("Final Order in the matter of front running by Madhav Stock Vision Pvt. Ltd. and Others")).toBe(
      "FINAL ORDER; FRONT RUNNING",
    );

    expect(SUT.deriveCategoryLabel("In the matter of Amresh A. Mody")).toBe("ORDER");
    expect(SUT.deriveCategoryLabel("Prime Broking Company (India) Limited", "Orders of SAT")).toBe("ORDERS OF SAT");
  });
});

describe("extractOrderNo — only references the title itself prints", () => {
  test("the dotted \"No.\" form and the slash form; the listing's bare titles print neither → null", () => {
    expect(SUT.extractOrderNo("Order in Appeal No. 456 of 2026 in the matter of X")).toBe("456 of 2026");
    expect(SUT.extractOrderNo("Interim Order WTM/AB/EFD-1/12345/2026 in the matter of X")).toBe("WTM/AB/EFD-1/12345/2026");
    expect(SUT.extractOrderNo("Exemption Order in the matter of Emmbi Industries Limited")).toBeNull();
    expect(SUT.extractOrderNo("Ex-Parte Interim Order in the matter of trading during CAS on SENSEX expiry at BSE- August 13, 2026")).toBeNull();
    expect(SUT.extractOrderNo("trading on BSE/NSE in the matter of X")).toBeNull();
    expect(SUT.extractOrderNo("")).toBeNull();
  });
});

describe("extractRespondents — the live-observed title forms", () => {
  test("\"in the matter of X\" — the plain form", () => {
    expect(SUT.extractRespondents("Exemption Order in the matter of Emmbi Industries Limited")).toContain(
      "Emmbi Industries Limited",
    );
  });

  test("\"…by X and Y\" — both actors extracted (the \" by \" rule + the multi-party split)", () => {
    const parties = SUT.extractRespondents(
      "Ex-Parte Interim Order in the matter of cross segment price manipulation by Prrsaar Sampada Private Limited and Chaubara Eats Private Limited",
    );
    expect(parties).toContain("Prrsaar Sampada Private Limited");
    expect(parties).toContain("Chaubara Eats Private Limited");
  });

  test("\"…in the scrip of X\" — the listed-company carrier of the insider-trading titles", () => {
    const parties = SUT.extractRespondents(
      "Order under section 15 I-3 of the SEBI Act, 1992 in the matter of suspected insider trading activity of certain entities in the scrip of Indian Oil Corporation Ltd.",
    );
    expect(parties).toContain("Indian Oil Corporation Ltd.");
  });

  test("trailing qualifiers stripped: \"and Others\" · \"and 4 other scrips\" · \"for alleged …\"", () => {
    expect(
      SUT.extractRespondents("Final Order in the matter of front running by Madhav Stock Vision Pvt. Ltd. and Others"),
    ).toContain("Madhav Stock Vision Pvt. Ltd.");
    expect(SUT.extractRespondents("Final order in the matter of Mauria Udyog Ltd. and 4 other scrips")).toContain(
      "Mauria Udyog Ltd.",
    );
    expect(
      SUT.extractRespondents(
        "Corrigendum to the final order in the matter of Adani Group Companies for alleged MPS violation",
      ),
    ).toContain("Adani Group Companies");
  });

  test("the leading topic qualifier stripped (\"IPO of X\") and \"respect of\" pinned", () => {
    expect(SUT.extractRespondents("Final Order in the matter of IPO of Trafiksol ITS Technologies Limited")).toContain(
      "Trafiksol ITS Technologies Limited",
    );
    expect(
      SUT.extractRespondents("Order in Enquiry Proceedings respect of Corporate Capital Ventures Private Limited"),
    ).toContain("Corporate Capital Ventures Private Limited");
  });

  test("the SAT bare-name row (no marker) — the whole title is the party", () => {
    expect(SUT.extractRespondents("Prime Broking Company (India) Limited")).toContain(
      "Prime Broking Company (India) Limited",
    );
    expect(SUT.extractRespondents("In the matter of Amresh A. Mody and Hasumati A. Mody")).toContain(
      "Amresh A. Mody",
    );
    expect(SUT.extractRespondents("In the matter of Amresh A. Mody and Hasumati A. Mody")).toContain(
      "Hasumati A. Mody",
    );
  });
});

describe("matchRespondentToCompany — exact/legal-suffix ONLY, never a fuzzy guess", () => {
  const COS: ReadonlyArray<{ ticker: string; name: string }> = [
    { ticker: "XYZSTEEL", name: "XYZ Steel Ltd" },
    { ticker: "SUZLON", name: "Suzlon Energy Ltd" },
    { ticker: "IOC", name: "Indian Oil Corporation Limited" },
  ];

  test("\"XYZ Steel Limited\" matches company \"XYZ Steel Ltd\" via the legal-suffix normalizer", () => {
    expect(SUT.matchRespondentToCompany("XYZ Steel Limited", COS)?.ticker).toBe("XYZSTEEL");
    expect(SUT.matchRespondentToCompany("Suzlon Energy Limited", COS)?.ticker).toBe("SUZLON");
    expect(SUT.matchRespondentToCompany("Indian Oil Corporation Ltd.", COS)?.ticker).toBe("IOC");
  });

  test("a fuzzy near-miss must NOT match (no prefix containment, no token overlap, ever)", () => {
    expect(SUT.matchRespondentToCompany("XYZ Steel Alloys Limited", COS)).toBeNull();
    expect(SUT.matchRespondentToCompany("XYZ Iron & Steel Company", COS)).toBeNull();
    expect(SUT.matchRespondentToCompany("Suzlon Green Energy Limited", COS)).toBeNull();
  });

  test("degenerate names and ambiguous identities stay unresolved — never a guessed pick", () => {
    expect(SUT.matchRespondentToCompany("", COS)).toBeNull();
    expect(SUT.matchRespondentToCompany("India Limited", COS)).toBeNull();
    expect(
      SUT.matchRespondentToCompany("ABC Trading Ltd", [
        { ticker: "ABCA", name: "ABC Trading Ltd" },
        { ticker: "ABCB", name: "ABC Trading Limited" },
      ]),
    ).toBeNull();
  });
});

describe("fetchSebiOrders — parse → resolve → persist, honestly", () => {
  test("the three live-pinned listings: 3 real + 1 synthetic respondent resolve, unlisted parties honestly skipped, the doubled row deduped in-sweep", async () => {
    stubMode = {
      kind: "serve",
      routes: [
        { match: "smid=2", body: SEBI_LISTING_PAGE },
        { match: "smid=1", body: SEBI_SAT_PAGE },
        { match: "smid=3", body: SEBI_SETTLE_PAGE },
      ],
    };
    const res = await SUT.fetchSebiOrders({ maxPages: 1 });
    expect(res.failures).toEqual([]);
    expect(res.ordersSeen).toBe(12);
    expect(res.fetched).toBe(4);
    expect(sebiRows).toHaveLength(4);

    const ioc = sebiRows.find((r) => r.ticker === "IOC")!;
    expect(ioc.dateKey).toBe("2026-08-13");
    expect(ioc.category).toBe("ORDER; INSIDER TRADING");
    expect(ioc.partyName).toBe("Indian Oil Corporation Ltd.");
    expect(ioc.orderNo).toBeNull();
    expect(ioc.orderUrl).toContain("order-under-section-15-i-3");
    expect(ioc.sourceName).toBe("sebi.gov.in");
    expect(ioc.note).toBe("listing: Orders of Chairperson/Members");
    expect(ioc.summaryKey).toBe(SUT.buildSummaryKey(ioc.summary));

    const suzlon = sebiRows.find((r) => r.ticker === "SUZLON")!;
    expect(suzlon.partyName).toBe("Suzlon Energy Limited");
    expect(suzlon.category).toBe("ORDER");
    expect(suzlon.dateKey).toBe("2026-05-29");
    const mfsl = sebiRows.find((r) => r.ticker === "MFSL")!;
    expect(mfsl.partyName).toBe("Max Financial Services Limited");

    const xyz = sebiRows.filter((r) => r.ticker === "XYZSTEEL");
    expect(xyz).toHaveLength(1);
    expect(xyz[0]!.partyName).toBe("XYZ Steel Limited");
    expect(xyz[0]!.note).toBe("listing: Orders of SAT");
    expect(xyz[0]!.category).toBe("ORDER");

    expect(sebiRows.map((r) => r.ticker).sort()).toEqual(["IOC", "MFSL", "SUZLON", "XYZSTEEL"]);

    const sebiCalls = fetchCalls.filter((c) => c.includes("sebi.gov.in"));
    expect(sebiCalls.filter((c) => c.startsWith("GET")).length).toBe(3);
    expect(sebiCalls.every((c) => c.startsWith("GET"))).toBe(true);
  });

  test("idempotent re-run: the DB pre-read + the unique key hold — the second sweep writes nothing", async () => {
    stubMode = {
      kind: "serve",
      routes: [
        { match: "smid=2", body: SEBI_LISTING_PAGE },
        { match: "smid=1", body: SEBI_SAT_PAGE },
        { match: "smid=3", body: SEBI_SETTLE_PAGE },
      ],
    };
    await SUT.fetchSebiOrders({ maxPages: 1 });
    const again = await SUT.fetchSebiOrders({ maxPages: 1 });
    expect(again.fetched).toBe(0);
    expect(again.ordersSeen).toBe(12);
    expect(again.failures).toEqual([]);
    expect(sebiRows).toHaveLength(4);
  });

  test("pagination: page 2 rides the site's own AJAX POST; a listing the datacenter cannot reach degrades into failures[], never a throw", async () => {
    stubMode = {
      kind: "serve",
      routes: [
        { match: "smid=2", body: SEBI_LISTING_PAGE },
        { match: "getnewslistinfo.jsp", body: SEBI_AJAX_FRAGMENT },
      ],
    };
    const res = await SUT.fetchSebiOrders({ maxPages: 2 });
    expect(res.ordersSeen).toBe(7);
    expect(res.fetched).toBe(4);

    const posts = fetchCalls.filter((c) => c.startsWith("POST"));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toBe("POST https://www.sebi.gov.in/sebiweb/ajax/home/getnewslistinfo.jsp");
    expect(fetchCalls.filter((c) => c.startsWith("GET")).length).toBe(3);

    expect(res.failures).toHaveLength(2);
    expect(res.failures.some((f) => f.startsWith("Orders of SAT page 1: HTTP 403"))).toBe(true);
    expect(
      res.failures.some((f) => f.startsWith("Settlement Orders passed by the Board page 1: HTTP 403")),
    ).toBe(true);

    const religare = sebiRows.find((r) => r.ticker === "RELIGARE")!;
    expect(religare.partyName).toBe("Religare Enterprises Ltd.");
    expect(religare.dateKey).toBe("2026-05-13");
    expect(religare.category).toBe("FINAL ORDER; INSIDER TRADING");
  });

  test("SEBI wholly unreachable → honest failures, zero rows, zero stored — never a throw", async () => {
    stubMode = { kind: "reject" };
    const res = await SUT.fetchSebiOrders();
    expect(res.fetched).toBe(0);
    expect(res.ordersSeen).toBe(0);
    expect(res.failures).toHaveLength(3);
    for (const f of res.failures) expect(f).toContain("unreachable");
    expect(sebiRows).toHaveLength(0);
  });

  test("a persistence failure degrades into failures[] — never a throw", async () => {
    stubMode = { kind: "serve", routes: [{ match: "smid=2", body: SEBI_LISTING_PAGE }] };
    const originalCreateMany = fakeDb.sebiOrderRow.createMany;
    fakeDb.sebiOrderRow.createMany = async (): Promise<{ count: number }> => {
      throw new Error("table locked");
    };
    try {
      const res = await SUT.fetchSebiOrders({ maxPages: 1 });
      expect(res.fetched).toBe(0);
      expect(res.failures.some((f) => f.includes("sebi-orders fetch failed"))).toBe(true);
    } finally {
      fakeDb.sebiOrderRow.createMany = originalCreateMany;
    }
  });
});

describe("SEBI_ORDER_LISTINGS — the site's own category labels, verbatim", () => {
  test("the three live-verified listings carry the site's own labels", () => {
    expect(SUT.SEBI_ORDER_LISTINGS).toHaveLength(3);
    expect(SUT.SEBI_ORDER_LISTINGS.map((l) => l.label)).toEqual([
      "Orders of Chairperson/Members",
      "Orders of SAT",
      "Settlement Orders passed by the Board",
    ]);
    expect(SUT.SEBI_ORDER_LISTING_URL).toContain("HomeAction.do?doListing=yes");
    expect(SUT.SEBI_ORDER_PAGE_AJAX_URL).toContain("getnewslistinfo.jsp");
  });
});
