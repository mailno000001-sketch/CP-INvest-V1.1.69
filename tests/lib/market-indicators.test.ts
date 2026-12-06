import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { decodePrismaJoinRows } from "./test-helpers";

await import("../../src/lib/db");
const realYahoo = await import("../../src/lib/market-data/yahoo");

const PARAMS_PER_ROW = 5;

const executeRawCalls: Array<{
  sql: string;
  rows: Array<{ name: string; dateKey: string; value: number; source: string }>;
}> = [];

const stored = new Map<string, { value: number; source: string }>();

const fakeDb = {
  marketIndicatorPoint: {
    findUnique: async () => null,
    create: async () => ({}),
  },
  $executeRaw: (strings: TemplateStringsArray, ...args: unknown[]) => {
    const sql = strings.join("?");

    let values: unknown[] = [];
    for (const a of args) {
      if (a && typeof a === "object" && Array.isArray((a as { values?: unknown[] }).values)) {
        values = (a as { values: unknown[] }).values;
      }
    }
    const rows = decodePrismaJoinRows(values, PARAMS_PER_ROW);
    executeRawCalls.push({ sql, rows });

    let changed = 0;
    for (const r of rows) {
      const key = `${r.name}|${r.dateKey}`;
      const existing = stored.get(key);
      if (existing === undefined || existing.value !== r.value) {
        stored.set(key, { value: r.value, source: r.source });
        changed++;
      }
    }
    return Promise.resolve(changed);
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let goldChartPoints: Array<{ date: string; close: number; volume?: number | null }> = [];
let goldChartThrows = false;
mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getChart: async () => {
    if (goldChartThrows) throw new Error("simulated Yahoo outage");
    return goldChartPoints.map((p) => ({ ...p }));
  },
}));

const originalFetch = globalThis.fetch;

let fredResponses: Array<{ urlIncludes: string; status: number; body: string }> | null = null;

let fetchThrows = false;
globalThis.fetch = ((input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
  const url = String(input);
  if (fredResponses) {
    const hit = fredResponses.find((r) => url.includes(r.urlIncludes));
    if (hit) return Promise.resolve(new Response(hit.body, { status: hit.status }));
    return Promise.resolve(new Response("no fixture for this URL", { status: 404 }));
  }
  if (fetchThrows) return Promise.reject(new Error("simulated FRED outage"));
  return originalFetch(input, _init);
}) as typeof fetch;

afterAll(() => {
  globalThis.fetch = originalFetch;
});

const MI_PATH = require.resolve("../../src/lib/market-data/market-indicators");
const MI_FRESH = MI_PATH + "?iso=market-indicators-test";
if (require.cache[MI_PATH]) delete require.cache[MI_PATH];
const {
  parseTradingEconomics10Y,
  parseTeSeriesValue,
  MACRO_SERIES,
  REPO_RATE_NAME,
  CPI_YOY_NAME,
  BRENT_CRUDE_NAME,
  USDINR_NAME,
  GSEC_10Y_NAME,
  GSEC_2Y_NAME,
  GSEC_2Y_DEF,
  CROSS_ASSET_HISTORY,
  CROSS_ASSET_HISTORY_PERIOD1_SEC,
  GSEC_SOURCE,
  GSEC_WINDOW_DAYS,
  GSEC_YIELD_MIN,
  GSEC_YIELD_MAX,
  US_10Y_NAME,
  SPX_NAME,
  GOLD_NAME,
  WTI_CRUDE_NAME,
  DXY_NAME,
  parseFredCsv,
  FRED_HISTORY_SERIES,
  FRED_HISTORY_SOURCE,
  backfillMacroHistoryFromFred,
  backfillGoldHistoryFromYahoo,
  GOLD_YAHOO_SYMBOL,
  GOLD_YAHOO_RANGE,
  GOLD_USD_MIN,
  GOLD_USD_MAX,
  IIP_YOY_NAME,
  GDP_GROWTH_NAME,
  HANG_SENG_NAME,
  NIKKEI_225_NAME,
  EM_PROXY_NAME,
} = (await import(MI_FRESH)) as typeof import("../../src/lib/market-data/market-indicators");

const TE_LIVE_META = `TEChartsMeta = [{"value":7.062000000000,"converted_value":7.062000000000,"symbol":"GIND10YR:IND","first_date":"\\/Date(767491200000)\\/","last":7.062000000000,"type":"Bond","name":"India 10Y","full_name":"India Government Bond 10Y","country":"India","frequency":"Daily","precission":3}];`;

function tePage(meta: string): string {
  return `<html><head><title>India Government Bond Yield</title>` +
    `<script type="text/javascript" language="Javascript">${meta}</script>` +
    `</head><body><h1>India Government Bond Yield</h1></body></html>`;
}

describe("parseTradingEconomics10Y — GIND10YR:IND extraction", () => {
  test("parses the live-probed 7.062% from the real TEChartsMeta shape", () => {
    expect(parseTradingEconomics10Y(tePage(TE_LIVE_META))).toBe(7.062);
  });

  test("decoy maturities never win — the GIND10YR:IND entry is selected", () => {
    const meta = `TEChartsMeta = [` +
      `{"value":6.71,"symbol":"GIND2YR:IND","last":6.71,"type":"Bond","name":"India 2Y"},` +
      `{"value":6.9,"symbol":"GIND5YR:IND","last":6.9,"type":"Bond","name":"India 5Y"},` +
      `{"value":7.062,"symbol":"GIND10YR:IND","last":7.062,"type":"Bond","name":"India 10Y"},` +
      `{"value":7.4,"symbol":"GIND30YR:IND","last":7.4,"type":"Bond","name":"India 30Y"}];`;
    expect(parseTradingEconomics10Y(tePage(meta))).toBe(7.062);
  });

  test("falls back to value/converted_value when last is missing", () => {
    const meta = `TEChartsMeta = [{"value":6.981,"converted_value":6.981,"symbol":"GIND10YR:IND","name":"India 10Y"}];`;
    expect(parseTradingEconomics10Y(tePage(meta))).toBe(6.981);
  });

  test("falls back to the 'India 10Y' NAME when the symbol is renamed", () => {
    const meta = `TEChartsMeta = [` +
      `{"value":6.71,"symbol":"GIND2YR:IND","last":6.71,"name":"India 2Y"},` +
      `{"value":7.15,"symbol":"NEW10YSYMBOL:IND","last":7.15,"name":"India 10Y"}];`;
    expect(parseTradingEconomics10Y(tePage(meta))).toBe(7.15);
  });

  test("sanity band: a yield at 0 or ≥ 25% is a wrong-series parse, stored NEVER", () => {
    const zero = `TEChartsMeta = [{"symbol":"GIND10YR:IND","last":0,"name":"India 10Y"}];`;
    const absurd = `TEChartsMeta = [{"symbol":"GIND10YR:IND","last":31.5,"name":"India 10Y"}];`;
    expect(parseTradingEconomics10Y(tePage(zero))).toBeNull();
    expect(parseTradingEconomics10Y(tePage(absurd))).toBeNull();
  });

  test("missing TEChartsMeta / non-array / bad JSON → null (never a guessed yield)", () => {
    expect(parseTradingEconomics10Y("<html><body>no meta at all</body></html>")).toBeNull();
    expect(parseTradingEconomics10Y(tePage("TEChartsMeta = {not an array};"))).toBeNull();
    expect(parseTradingEconomics10Y(tePage("TEChartsMeta = [broken json];"))).toBeNull();
  });

  test("no GIND10YR:IND and no 'India 10Y' entry → null", () => {
    const meta = `TEChartsMeta = [{"symbol":"GIND2YR:IND","last":6.71,"name":"India 2Y"}];`;
    expect(parseTradingEconomics10Y(tePage(meta))).toBeNull();
  });
});

describe("exported constants", () => {
  test("indicator name, source tag and sanity band", () => {
    expect(GSEC_10Y_NAME).toBe("GSEC_10Y");
    expect(GSEC_SOURCE).toBe("tradingeconomics");
    expect(GSEC_YIELD_MIN).toBe(0);
    expect(GSEC_YIELD_MAX).toBe(25);
  });

  test("G-sec history window: 2 years (owner's order 2026-10-03)", () => {
    expect(GSEC_WINDOW_DAYS).toBe(730);
  });
});

const REPO_PAGE =
  `<html><head id="ctl00_Head1"><meta charset="utf-8" /><title>\n\tIndia Interest Rate\n</title>` +
  `<meta id="metaDesc" name="description" content="The benchmark interest rate in India was last recorded at 5.25 percent. ` +
  `This page provides - India Interest Rate - actual values, historical data, forecast, chart, statistics, economic calendar and news." />` +
  `<script type="text/javascript">TEChartsMeta = ''; var TEForecast = []; var TEChartUrl = '/india/interest-rate';</script>` +
  `</head><body><h1>India Interest Rate</h1></body></html>`;

const CPI_PAGE =
  `<html><head><title>\n\tIndia Inflation Rate\n</title>` +
  `<meta id="metaDesc" name="description" content="Inflation Rate in India increased to 4.82 percent in August from 4.44 percent in July of 2026. ` +
  `This page provides - India Inflation Rate - actual values, historical data, forecast, chart, statistics and news." />` +
  `<script type="text/javascript">TEChartsMeta = ''; var TEForecast = [];</script>` +
  `</head><body></body></html>`;

const BRENT_PAGE =
  `<html><head><meta id="metaDesc" name="description" content="Brent fell to 102.25 USD/Bbl on October 2, 2026, down 0.06% from the previous day." />` +
  `<script type="text/javascript">TEChartsMeta = [{"value":102.250000000000,"converted_value":102.250000000000,"symbol":"CO1:COM",` +
  `"first_date":"\\/Date(8985600000)\\/","last":102.250000000000,"type":"Commodity","name":"Brent","full_name":"Brent Oil",` +
  `"ticker":"CO1:COM","timezone":"UTC","has_daily":true}];</script>` +
  `</head><body></body></html>`;

const USDINR_PAGE =
  `<html><head><meta id="metaDesc" name="description" content="The USD/INR exchange rate fell to 96.1806 on October 2, 2026, down 0.11% from the previous session." />` +
  `<script type="text/javascript">TEChartsMeta = [{"value":96.132250000000,"converted_value":96.132250000000,"symbol":"USDINR:CUR",` +
  `"first_date":"\\/Date(94780800000)\\/","last":96.132250000000,"type":"Currency","name":"USDINR",` +
  `"full_name":"US Dollar Indian Rupee","ticker":"USDINR:CUR"}];</script>` +
  `</head><body></body></html>`;

describe("parseTeSeriesValue — the four Task 25-d macro series (live-probed fixtures)", () => {
  test("BRENT_CRUDE: the CO1:COM TEChartsMeta entry wins (102.25 USD/Bbl)", () => {
    const def = MACRO_SERIES.find((s) => s.name === "BRENT_CRUDE")!;
    expect(parseTeSeriesValue(BRENT_PAGE, def)).toBe(102.25);
  });

  test("BRENT_CRUDE: falls back to the meta-description sentence when meta is empty", () => {
    const def = MACRO_SERIES.find((s) => s.name === "BRENT_CRUDE")!;
    const page = BRENT_PAGE.replace(/TEChartsMeta = \[[\s\S]*?\];/, "TEChartsMeta = '';");
    expect(parseTeSeriesValue(page, def)).toBeCloseTo(102.25, 10);
  });

  test("USDINR: the USDINR:CUR TEChartsMeta entry wins (96.13225 INR per USD)", () => {
    const def = MACRO_SERIES.find((s) => s.name === "USDINR")!;
    expect(parseTeSeriesValue(USDINR_PAGE, def)).toBeCloseTo(96.13225, 10);
  });

  test("USDINR: falls back to the 'exchange rate fell to X' sentence", () => {
    const def = MACRO_SERIES.find((s) => s.name === "USDINR")!;
    const page = USDINR_PAGE.replace(/TEChartsMeta = \[[\s\S]*?\];/, "TEChartsMeta = '';");
    expect(parseTeSeriesValue(page, def)).toBeCloseTo(96.1806, 10);
  });

  test("REPO_RATE: empty TEChartsMeta → the meta-description sentence parses 5.25%", () => {
    const def = MACRO_SERIES.find((s) => s.name === "REPO_RATE")!;
    expect(parseTeSeriesValue(REPO_PAGE, def)).toBe(5.25);
  });

  test("CPI_YOY: empty TEChartsMeta → 'increased to 4.82 percent' parses 4.82%", () => {
    const def = MACRO_SERIES.find((s) => s.name === "CPI_YOY")!;
    expect(parseTeSeriesValue(CPI_PAGE, def)).toBe(4.82);
  });

  test("per-series sanity bands: a wrong-series value is stored NEVER", () => {
    const repo = MACRO_SERIES.find((s) => s.name === "REPO_RATE")!;
    const cpi = MACRO_SERIES.find((s) => s.name === "CPI_YOY")!;
    const brent = MACRO_SERIES.find((s) => s.name === "BRENT_CRUDE")!;
    const usdinr = MACRO_SERIES.find((s) => s.name === "USDINR")!;

    expect(parseTeSeriesValue(REPO_PAGE.replace("5.25", "18.4"), repo)).toBeNull();

    expect(parseTeSeriesValue(CPI_PAGE.replace("4.82", "40.1"), cpi)).toBeNull();

    expect(parseTeSeriesValue(BRENT_PAGE.replace(/102\.25/g, "5.5"), brent)).toBeNull();

    expect(parseTeSeriesValue(USDINR_PAGE.replace(/96\.1(3225|806)/g, "9.1"), usdinr)).toBeNull();
  });

  test("wrong-series decoys never win: a Brent page parsed with the CPI def → null", () => {
    const cpi = MACRO_SERIES.find((s) => s.name === "CPI_YOY")!;

    expect(parseTeSeriesValue(BRENT_PAGE, cpi)).toBeNull();
    const repo = MACRO_SERIES.find((s) => s.name === "REPO_RATE")!;

    expect(parseTeSeriesValue(CPI_PAGE, repo)).toBeNull();
  });

  test("MACRO_SERIES: the eleven mandated MarketIndicatorPoint row names (four domestic + the Sankalp V2 D4 global legs + the Task 4-a real-activity legs)", () => {
    expect(MACRO_SERIES.map((s) => s.name).sort()).toEqual(
      [REPO_RATE_NAME, CPI_YOY_NAME, BRENT_CRUDE_NAME, USDINR_NAME, "US_10Y", "SPX", "GOLD", "WTI_CRUDE", "DXY", IIP_YOY_NAME, GDP_GROWTH_NAME].sort(),
    );
    expect(REPO_RATE_NAME).toBe("REPO_RATE");
    expect(CPI_YOY_NAME).toBe("CPI_YOY");
    expect(BRENT_CRUDE_NAME).toBe("BRENT_CRUDE");
    expect(USDINR_NAME).toBe("USDINR");

    for (const s of MACRO_SERIES) {
      expect(s.url.startsWith("https://tradingeconomics.com/")).toBe(true);
      expect(s.min).toBeLessThan(s.max);
    }
  });
});

describe("plan B3 (2026-10-22) — the 2Y G-sec leg + the cross-asset history layer", () => {
  test("GSEC_2Y_DEF parses the 2Y page's GIND2Y:IND entry and its desc-sentence fallback", () => {

    const meta = `<script>TEChartsMeta=[{"symbol":"GIND2Y:IND","name":"India 2Y","full_name":"India 2 Year Bond Yield","last":6.767}];</script>`;
    expect(parseTeSeriesValue(meta, GSEC_2Y_DEF)).toBe(6.767);

    const desc = `<meta name="description" content="The yield on India 2 Year Bond Yield rose to 6.77 percents"/><script>TEChartsMeta=[];</script>`;
    expect(parseTeSeriesValue(desc, GSEC_2Y_DEF)).toBe(6.77);

    const absurd = `<script>TEChartsMeta=[{"symbol":"GIND2Y:IND","last":94.1}];</script>`;
    expect(parseTeSeriesValue(absurd, GSEC_2Y_DEF)).toBeNull();
    expect(GSEC_2Y_NAME).toBe("GSEC_2Y");
  });

  test("CROSS_ASSET_HISTORY deepens the SAME series names the engines already read", () => {
    expect(CROSS_ASSET_HISTORY.map((d) => `${d.symbol}→${d.name}`)).toEqual([
      "^GSPC→SPX",
      "INR=X→USDINR",
      "BZ=F→BRENT_CRUDE",
      "^INDIAVIX→INDIA_VIX",
      "^HSI→HANG_SENG",
      "^N225→NIKKEI_225",
      "EEMA→EM_PROXY",
    ]);

    expect(CROSS_ASSET_HISTORY_PERIOD1_SEC).toBe(1193875200);
  });
});

const IIP_PAGE =
  `<html><head><title>\n\tIndia Industrial Production\n</title>` +
  `<meta id="metaDesc" name="description" content="Industrial Production in India increased 8 percent in August of 2026 over the same month in the previous year. ` +
  `This page provides - India Industrial Production - actual values, historical data, forecast, chart, statistics, economic calendar and news." />` +
  `<script type="text/javascript">TEChartsMeta = ''; var TEForecast = [];</script>` +
  `</head><body></body></html>`;

const GDP_PAGE =
  `<html><head><title>\n\tIndia GDP Annual Growth Rate\n</title>` +
  `<meta id="metaDesc" name="description" content="The Gross Domestic Product (GDP) in India expanded 7.80 percent in the second quarter of 2026 over the same quarter of the previous year. ` +
  `This page provides - India GDP Annual Growth Rate - actual values, historical data, forecast, chart, statistics, economic calendar and news." />` +
  `<script type="text/javascript">TEChartsMeta = ''; var TEForecast = [];</script>` +
  `</head><body></body></html>`;

describe("Task 4-a — the IIP + GDP real-activity legs (live-probed fixtures)", () => {
  test("IIP_YOY: empty TEChartsMeta → 'Industrial Production in India increased 8 percent' parses 8%", () => {
    const def = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    expect(parseTeSeriesValue(IIP_PAGE, def)).toBe(8);
  });

  test("GDP_GROWTH: empty TEChartsMeta → '(GDP) in India expanded 7.80 percent' parses 7.8%", () => {
    const def = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;
    expect(parseTeSeriesValue(GDP_PAGE, def)).toBe(7.8);
  });

  test("the sign lives in the VERB: a contraction sentence parses NEGATIVE (the live Euro Area shape)", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;

    const iipContraction = IIP_PAGE.replace(
      "Industrial Production in India increased 8 percent in August of 2026 over the same month in the previous year.",
      "Industrial Production in India decreased 1.10 percent in August of 2026 over the same month in the previous year.",
    );
    expect(parseTeSeriesValue(iipContraction, iip)).toBe(-1.1);
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;
    const gdpContraction = GDP_PAGE.replace(
      "The Gross Domestic Product (GDP) in India expanded 7.80 percent in the second quarter of 2026 over the same quarter of the previous year.",
      "The Gross Domestic Product (GDP) in India contracted 6.6 percent in the second quarter of 2026 over the same quarter of the previous year.",
    );
    expect(parseTeSeriesValue(gdpContraction, gdp)).toBe(-6.6);
  });

  test("the 'to'-variant fallbacks parse (the CPI-style sentence shape TE may serve)", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;
    expect(parseTeSeriesValue(IIP_PAGE.replace("increased 8 percent", "rose to 3.9 percent"), iip)).toBe(3.9);
    expect(parseTeSeriesValue(GDP_PAGE.replace("expanded 7.80 percent", "increased to 8.2 percent"), gdp)).toBe(8.2);

    expect(parseTeSeriesValue(IIP_PAGE.replace("increased 8 percent", "fell to 2.1 percent"), iip)).toBe(-2.1);
  });

  test("per-series sanity bands: a wrong-series value is stored NEVER (the mandated bands)", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;

    expect(parseTeSeriesValue(IIP_PAGE.replace("increased 8 percent", "increased 41.5 percent"), iip)).toBeNull();

    expect(parseTeSeriesValue(IIP_PAGE.replace("increased 8 percent", "decreased 33 percent"), iip)).toBeNull();

    expect(parseTeSeriesValue(GDP_PAGE.replace("expanded 7.80 percent", "expanded 18.4 percent"), gdp)).toBeNull();
  });

  test("wrong-country decoys never win: the patterns are anchored on 'in India'", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;

    const euroAreaIip =
      `<meta name="description" content="Industrial Production In the Euro Area decreased 1.10 percent in August of 2026 over the same month in the previous year." />` +
      `<script type="text/javascript">TEChartsMeta = '';</script>`;
    expect(parseTeSeriesValue(euroAreaIip, iip)).toBeNull();
    const ukGdp =
      `<meta name="description" content="The Gross Domestic Product (GDP) in the United Kingdom expanded 1.40 percent in the second quarter of 2026 over the same quarter of the previous year." />` +
      `<script type="text/javascript">TEChartsMeta = '';</script>`;
    expect(parseTeSeriesValue(ukGdp, gdp)).toBeNull();

    expect(parseTeSeriesValue(IIP_PAGE, gdp)).toBeNull();
    expect(parseTeSeriesValue(GDP_PAGE, iip)).toBeNull();
  });

  test("TEChartsMeta NAME fallbacks win when TE ever serves one (rename-proof legs)", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    const iipMeta = IIP_PAGE.replace(
      "TEChartsMeta = '';",
      `TEChartsMeta = [{"value":5.9,"symbol":"INIPYOY:IND","last":5.9,"name":"India Industrial Production"}];`,
    );
    expect(parseTeSeriesValue(iipMeta, iip)).toBe(5.9);
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;
    const gdpMeta = GDP_PAGE.replace(
      "TEChartsMeta = '';",
      `TEChartsMeta = [{"value":7.2,"symbol":"INGDPY:IND","last":7.2,"name":"India GDP Annual Growth Rate"}];`,
    );
    expect(parseTeSeriesValue(gdpMeta, gdp)).toBe(7.2);

    const absurd = IIP_PAGE.replace("increased 8 percent", "increased 94.1 percent").replace(
      "TEChartsMeta = '';",
      `TEChartsMeta = [{"symbol":"INIPYOY:IND","last":94.1,"name":"India Industrial Production"}];`,
    );
    expect(parseTeSeriesValue(absurd, iip)).toBeNull();
  });

  test("the defs exist with the mandated URLs + sanity bands, appended at the END of MACRO_SERIES (byte-compatible order)", () => {
    const iip = MACRO_SERIES.find((s) => s.name === IIP_YOY_NAME)!;
    expect(iip.url).toBe("https://tradingeconomics.com/india/industrial-production");
    expect(iip.min).toBe(-30);
    expect(iip.max).toBe(30);
    expect(iip.label).toBe("India industrial production YoY");
    const gdp = MACRO_SERIES.find((s) => s.name === GDP_GROWTH_NAME)!;
    expect(gdp.url).toBe("https://tradingeconomics.com/india/gdp-growth-annual");
    expect(gdp.min).toBe(-12);
    expect(gdp.max).toBe(15);
    expect(gdp.label).toBe("India GDP growth annual");

    expect(MACRO_SERIES.slice(0, 9).map((s) => s.name)).toEqual([
      "REPO_RATE", "CPI_YOY", "BRENT_CRUDE", "USDINR", "US_10Y", "SPX", "GOLD", "WTI_CRUDE", "DXY",
    ]);
    expect(MACRO_SERIES.slice(9).map((s) => s.name)).toEqual(["IIP_YOY", "GDP_GROWTH"]);

    expect(IIP_YOY_NAME).toBe("IIP_YOY");
    expect(GDP_GROWTH_NAME).toBe("GDP_GROWTH");
  });
});

describe("Task 4-a — the global correlation legs (CROSS_ASSET_HISTORY)", () => {
  test("the three new Yahoo-history legs with their mandated bounds + names", () => {
    expect(HANG_SENG_NAME).toBe("HANG_SENG");
    expect(NIKKEI_225_NAME).toBe("NIKKEI_225");
    expect(EM_PROXY_NAME).toBe("EM_PROXY");
    const hsi = CROSS_ASSET_HISTORY.find((d) => d.name === HANG_SENG_NAME)!;
    expect(hsi.symbol).toBe("^HSI");
    expect(hsi.min).toBe(5000);
    expect(hsi.max).toBe(45000);
    const n225 = CROSS_ASSET_HISTORY.find((d) => d.name === NIKKEI_225_NAME)!;
    expect(n225.symbol).toBe("^N225");
    expect(n225.min).toBe(5000);
    expect(n225.max).toBe(90000);
    const eema = CROSS_ASSET_HISTORY.find((d) => d.name === EM_PROXY_NAME)!;
    expect(eema.symbol).toBe("EEMA");
    expect(eema.min).toBe(10);
    expect(eema.max).toBe(200);

    expect(CROSS_ASSET_HISTORY).toHaveLength(7);
    expect(CROSS_ASSET_HISTORY.slice(0, 4).map((d) => `${d.symbol}→${d.name}`)).toEqual([
      "^GSPC→SPX",
      "INR=X→USDINR",
      "BZ=F→BRENT_CRUDE",
      "^INDIAVIX→INDIA_VIX",
    ]);
  });
});

function fredCsv(seriesId: string, rows: string[]): string {
  return `observation_date,${seriesId}\r\n` + rows.join("\r\n") + "\r\n";
}

const FRED_FIXTURES: Array<{ urlIncludes: string; status: number; body: string }> = [
  {
    urlIncludes: "fredgraph.csv?id=DCOILBRENTEU",
    status: 200,
    body: fredCsv("DCOILBRENTEU", ["1987-05-20,18.63", "1987-05-21,18.98", "2020-04-20,.", "2026-10-20,115.22"]),
  },
  {
    urlIncludes: "fredgraph.csv?id=DCOILWTICO",
    status: 200,
    body: fredCsv("DCOILWTICO", ["1986-01-02,25.56", "2020-04-20,-36.98", "2020-04-21,13.64", "2026-10-20,107.89"]),
  },
  {
    urlIncludes: "fredgraph.csv?id=DGS10",
    status: 200,
    body: fredCsv("DGS10", ["1962-01-02,4.06", "2026-10-21,3.98"]),
  },
  {
    urlIncludes: "fredgraph.csv?id=DTWEXBGS",
    status: 200,
    body: fredCsv("DTWEXBGS", ["2006-01-02,101.4155", "2026-10-16,121.4048"]),
  },
  {
    urlIncludes: "fredgraph.csv?id=SP500",
    status: 200,
    body: fredCsv("SP500", ["2016-10-24,2151.33", "2026-10-21,7757.17"]),
  },
];

describe("parseFredCsv — the two-column fredgraph.csv serve (pure)", () => {
  test("parses the live-probed DCOILBRENTEU shape: header skipped, dateKeys AS-IS, values numeric", () => {
    const csv = "observation_date,DCOILBRENTEU\n1987-05-20,18.63\n1987-05-21,18.98\n";
    expect(parseFredCsv(csv)).toEqual([
      { dateKey: "1987-05-20", value: 18.63 },
      { dateKey: "1987-05-21", value: 18.98 },
    ]);
  });

  test("CRLF line endings + a trailing newline (the real serve's shape)", () => {
    expect(parseFredCsv("observation_date,DGS10\r\n1962-01-02,4.06\r\n")).toEqual([
      { dateKey: "1962-01-02", value: 4.06 },
    ]);
  });

  test("'.' rows (FRED's missing-value marker) are skipped — never a fabricated value", () => {
    const csv = "observation_date,DCOILBRENTEU\n1987-05-20,18.63\n1987-05-21,.\n1987-05-22,.\n1987-05-23,19.1\n";
    expect(parseFredCsv(csv)).toEqual([
      { dateKey: "1987-05-20", value: 18.63 },
      { dateKey: "1987-05-23", value: 19.1 },
    ]);
  });

  test("malformed rows are skipped: no comma, non-numeric value, junk date, out-of-band year, blank lines", () => {
    const csv = [
      "observation_date,SP500",
      "2016-10-24,2151.33",
      "2016-10-25",
      "2016-10-26,abc",
      "not-a-date,2151.33",
      "2101-01-01,2151.33",
      "",
      "2016-10-27,2157.17",
    ].join("\n");
    expect(parseFredCsv(csv)).toEqual([
      { dateKey: "2016-10-24", value: 2151.33 },
      { dateKey: "2016-10-27", value: 2157.17 },
    ]);
  });

  test("empty / whitespace / header-only / garbage input → empty array (never a throw)", () => {
    expect(parseFredCsv("")).toEqual([]);
    expect(parseFredCsv("   \r\n  \n")).toEqual([]);
    expect(parseFredCsv("observation_date,DCOILWTICO\n")).toEqual([]);
    expect(parseFredCsv("total garbage with no dates at all")).toEqual([]);
  });

  test("extra columns beyond the second are ignored defensively (the endpoint never serves them)", () => {
    expect(parseFredCsv("observation_date,DGS10,extra\n2026-10-21,3.98,junk\n")).toEqual([
      { dateKey: "2026-10-21", value: 3.98 },
    ]);
  });
});

describe("Task 10-b — the FRED history series contract", () => {
  test("the five EXISTING MarketIndicatorPoint names (the engines' names), the FRED ids, the mandated bands", () => {
    expect(FRED_HISTORY_SERIES.map((s) => s.name)).toEqual([
      BRENT_CRUDE_NAME,
      WTI_CRUDE_NAME,
      US_10Y_NAME,
      DXY_NAME,
      SPX_NAME,
    ]);

    expect(FRED_HISTORY_SERIES.map((s) => s.fredId)).toEqual([
      "DCOILBRENTEU",
      "DCOILWTICO",
      "DGS10",
      "DTWEXBGS",
      "SP500",
    ]);

    expect(FRED_HISTORY_SERIES.map((s) => [s.min, s.max])).toEqual([
      [10, 300],
      [10, 300],
      [0, 20],
      [60, 160],
      [200, 10000],
    ]);

    expect(FRED_HISTORY_SOURCE).toBe("fred-graph-csv");
  });

  test("every FRED name is a name the engines ALREADY read (an existing MACRO_SERIES leg) — no invented names", () => {
    const teNames = new Set(MACRO_SERIES.map((s) => s.name));
    for (const s of FRED_HISTORY_SERIES) {
      expect(teNames.has(s.name)).toBe(true);
    }
  });

  test("the honest deviations are caveated into the runtime notes", () => {
    const wti = FRED_HISTORY_SERIES.find((s) => s.name === WTI_CRUDE_NAME)!;
    expect(wti.caveat).toContain("DCOILWTICO");
    const dxy = FRED_HISTORY_SERIES.find((s) => s.name === DXY_NAME)!;
    expect(dxy.caveat).toContain("broad trade-weighted");
    const spx = FRED_HISTORY_SERIES.find((s) => s.name === SPX_NAME)!;
    expect(spx.caveat).toContain("10-year");
  });
});

describe("backfillMacroHistoryFromFred — the history backfill legs (mocked fetch, fake db)", () => {
  beforeEach(() => {
    executeRawCalls.length = 0;
    stored.clear();
    fredResponses = FRED_FIXTURES.map((f) => ({ ...f }));
    fetchThrows = false;
  });

  test("happy path: all five legs deepened under the engines' names, spans + counts honest", async () => {
    const res = await backfillMacroHistoryFromFred();
    expect(res.map((r) => r.name)).toEqual([BRENT_CRUDE_NAME, WTI_CRUDE_NAME, US_10Y_NAME, DXY_NAME, SPX_NAME]);
    expect(res.every((r) => r.ok)).toBe(true);
    const byName = new Map(res.map((r) => [r.name, r]));

    expect(byName.get(BRENT_CRUDE_NAME)!.rowsWritten).toBe(3);
    expect(byName.get(WTI_CRUDE_NAME)!.rowsWritten).toBe(3);
    expect(byName.get(US_10Y_NAME)!.rowsWritten).toBe(2);
    expect(byName.get(DXY_NAME)!.rowsWritten).toBe(2);
    expect(byName.get(SPX_NAME)!.rowsWritten).toBe(2);

    expect(byName.get(BRENT_CRUDE_NAME)!.firstDateKey).toBe("1987-05-20");
    expect(byName.get(BRENT_CRUDE_NAME)!.lastDateKey).toBe("2026-10-20");
    expect(byName.get(US_10Y_NAME)!.firstDateKey).toBe("1962-01-02");
    expect(byName.get(US_10Y_NAME)!.lastDateKey).toBe("2026-10-21");

    expect(executeRawCalls[0]!.sql).toContain("INSERT INTO MarketIndicatorPoint");
    expect(executeRawCalls[0]!.sql).toContain("ON CONFLICT(name, dateKey) DO UPDATE");
    expect(executeRawCalls[0]!.sql).toContain("WHERE MarketIndicatorPoint.value != excluded.value");

    for (const call of executeRawCalls) {
      for (const r of call.rows) {
        expect(FRED_HISTORY_SERIES.some((s) => s.name === r.name)).toBe(true);
        expect(r.source).toBe("fred-graph-csv");
      }
    }

    expect(stored.get("BRENT_CRUDE|1987-05-20")).toEqual({ value: 18.63, source: "fred-graph-csv" });
    expect(stored.get("US_10Y|1962-01-02")).toEqual({ value: 4.06, source: "fred-graph-csv" });
    expect(stored.get("SPX|2016-10-24")).toEqual({ value: 2151.33, source: "fred-graph-csv" });
  }, 20000);

  test("band filtering: out-of-band values are stored NEVER (the real negative Apr-2020 WTI print)", async () => {
    const res = await backfillMacroHistoryFromFred();
    const wti = res.find((r) => r.name === WTI_CRUDE_NAME)!;
    expect(wti.ok).toBe(true);
    expect(stored.has("WTI_CRUDE|2020-04-20")).toBe(false);
    expect(wti.note).toContain("1 outside the 10–300 band skipped honestly");

    expect(stored.get("WTI_CRUDE|2020-04-21")).toEqual({ value: 13.64, source: "fred-graph-csv" });
  }, 20000);

  test("idempotence: an unchanged re-run writes 0 everywhere and touches nothing", async () => {
    const first = await backfillMacroHistoryFromFred();
    expect(first.every((r) => r.ok)).toBe(true);
    const sizeAfterFirst = stored.size;
    const second = await backfillMacroHistoryFromFred();
    expect(second.every((r) => r.ok)).toBe(true);
    expect(second.map((r) => r.rowsWritten)).toEqual([0, 0, 0, 0, 0]);
    expect(stored.size).toBe(sizeAfterFirst);

    expect(second[0]!.firstDateKey).toBe("1987-05-20");
    expect(second[0]!.lastDateKey).toBe("2026-10-20");
  }, 20000);

  test("revision: a changed value on a served row updates exactly that row", async () => {
    await backfillMacroHistoryFromFred();

    fredResponses = FRED_FIXTURES.map((f) =>
      f.urlIncludes.includes("DCOILBRENTEU")
        ? {
            ...f,
            body: fredCsv("DCOILBRENTEU", ["1987-05-20,18.63", "1987-05-21,19.5", "2020-04-20,.", "2026-10-20,115.22"]),
          }
        : { ...f },
    );
    const second = await backfillMacroHistoryFromFred();
    const brent = second.find((r) => r.name === BRENT_CRUDE_NAME)!;
    expect(brent.ok).toBe(true);
    expect(brent.rowsWritten).toBe(1);
    expect(stored.get("BRENT_CRUDE|1987-05-21")).toEqual({ value: 19.5, source: "fred-graph-csv" });
    expect(second.filter((r) => r.rowsWritten === 0)).toHaveLength(4);
  }, 20000);

  test("chunking: a >60-row serve splits across INSERT statements (SQLite parameter bound)", async () => {

    const rows = Array.from({ length: 130 }, (_, i) => {
      const d = new Date(Date.UTC(2020, 0, 1 + i));
      const dateKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      return `${dateKey},${(4 + i / 100).toFixed(2)}`;
    });
    fredResponses = FRED_FIXTURES.map((f) =>
      f.urlIncludes.includes("DGS10") ? { ...f, body: fredCsv("DGS10", rows) } : { ...f },
    );
    const res = await backfillMacroHistoryFromFred();
    const tenY = res.find((r) => r.name === US_10Y_NAME)!;
    expect(tenY.ok).toBe(true);
    expect(tenY.rowsWritten).toBe(130);
    const dgsCalls = executeRawCalls.filter((c) => c.rows.length > 0 && c.rows[0]!.name === US_10Y_NAME);
    expect(dgsCalls.map((c) => c.rows.length)).toEqual([60, 60, 10]);
  }, 20000);

  test("a 404 on ONE series is an honest ok:false note — the other legs still succeed", async () => {
    fredResponses = FRED_FIXTURES.map((f) =>
      f.urlIncludes.includes("DTWEXBGS")
        ? { urlIncludes: f.urlIncludes, status: 404, body: "<html>Error - St. Louis Fed</html>" }
        : { ...f },
    );
    const res = await backfillMacroHistoryFromFred();
    const dxy = res.find((r) => r.name === DXY_NAME)!;
    expect(dxy.ok).toBe(false);
    expect(dxy.rowsWritten).toBe(0);
    expect(dxy.firstDateKey).toBeNull();
    expect(dxy.lastDateKey).toBeNull();
    expect(dxy.note).toContain("FRED HTTP 404");
    expect(res.filter((r) => r.ok)).toHaveLength(4);
    expect(stored.has("DXY|2006-01-02")).toBe(false);
  }, 20000);

  test("a network outage fails all five legs honestly — never a throw", async () => {
    fredResponses = null;
    fetchThrows = true;
    const res = await backfillMacroHistoryFromFred();
    expect(res).toHaveLength(5);
    expect(res.every((r) => r.ok)).toBe(false);
    expect(res.every((r) => r.rowsWritten === 0)).toBe(true);
    expect(res.every((r) => r.note === "simulated FRED outage")).toBe(true);
  }, 20000);
});

describe("backfillGoldHistoryFromYahoo — the GC=F 10y history leg (mocked chart, fake db)", () => {
  beforeEach(() => {
    executeRawCalls.length = 0;
    stored.clear();
    goldChartPoints = [];
    goldChartThrows = false;
    fredResponses = null;
    fetchThrows = false;
  });

  test("contract constants: GC=F, 10y, the mandated 100–5000 USD/oz band, name GOLD", () => {
    expect(GOLD_YAHOO_SYMBOL).toBe("GC=F");
    expect(GOLD_YAHOO_RANGE).toBe("10y");
    expect(GOLD_USD_MIN).toBe(100);
    expect(GOLD_USD_MAX).toBe(5000);
    expect(GOLD_NAME).toBe("GOLD");
  });

  test("happy path: bars stored under GOLD with source yahoo-chart, honest span + counts", async () => {
    goldChartPoints = [
      { date: "2016-10-24T00:00:00.000Z", close: 1266.6 },
      { date: "2020-08-06T00:00:00.000Z", close: 2061.1 },
      { date: "2026-10-21T00:00:00.000Z", close: 2712.4 },
    ];
    const res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(true);
    expect(res.name).toBe(GOLD_NAME);
    expect(res.rowsWritten).toBe(3);
    expect(res.firstDateKey).toBe("2016-10-24");
    expect(res.lastDateKey).toBe("2026-10-21");
    expect(stored.get("GOLD|2020-08-06")).toEqual({ value: 2061.1, source: "yahoo-chart" });

    expect(executeRawCalls[0]!.sql).toContain("INSERT INTO MarketIndicatorPoint");
    expect(executeRawCalls[0]!.sql).toContain("ON CONFLICT(name, dateKey) DO UPDATE");
    expect(executeRawCalls[0]!.sql).toContain("WHERE MarketIndicatorPoint.value != excluded.value");
    for (const r of executeRawCalls[0]!.rows) {
      expect(r.name).toBe(GOLD_NAME);
      expect(r.source).toBe("yahoo-chart");
    }
  });

  test("band + junk honesty: out-of-band closes and unparseable dates are stored NEVER", async () => {
    goldChartPoints = [
      { date: "2016-10-24T00:00:00.000Z", close: 1266.6 },
      { date: "2016-10-25T00:00:00.000Z", close: 50 },
      { date: "2016-10-26T00:00:00.000Z", close: 9999 },
      { date: "not-a-date", close: 1300 },
      { date: "1899-06-01T00:00:00.000Z", close: 1300 },
      { date: "2016-10-27T00:00:00.000Z", close: Number.NaN },
      { date: "2016-10-28T00:00:00.000Z", close: 1268.9 },
    ];
    const res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(stored.has("GOLD|2016-10-25")).toBe(false);
    expect(stored.has("GOLD|2016-10-26")).toBe(false);
    expect(stored.get("GOLD|2016-10-28")).toEqual({ value: 1268.9, source: "yahoo-chart" });
  });

  test("a same-day duplicate inside one response is last-wins (the IST boundary)", async () => {

    goldChartPoints = [
      { date: "2016-10-24T00:00:00.000Z", close: 1266.6 },
      { date: "2016-10-23T18:30:00.000Z", close: 1270.0 },
      { date: "2016-10-25T00:00:00.000Z", close: 1268.9 },
    ];
    const res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(stored.get("GOLD|2016-10-24")).toEqual({ value: 1270.0, source: "yahoo-chart" });
  });

  test("chunking: 125 bars split 60 + 60 + 5 across INSERT statements", async () => {
    goldChartPoints = Array.from({ length: 125 }, (_, i) => ({
      date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString(),
      close: 1500 + i,
    }));
    const res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(125);
    expect(executeRawCalls.map((c) => c.rows.length)).toEqual([60, 60, 5]);
  });

  test("idempotence: an unchanged re-run writes 0", async () => {
    goldChartPoints = [
      { date: "2016-10-24T00:00:00.000Z", close: 1266.6 },
      { date: "2026-10-21T00:00:00.000Z", close: 2712.4 },
    ];
    await backfillGoldHistoryFromYahoo();
    const second = await backfillGoldHistoryFromYahoo();
    expect(second.ok).toBe(true);
    expect(second.rowsWritten).toBe(0);
    expect(stored.size).toBe(2);
  });

  test("honest failures: an empty chart and a Yahoo outage → ok:false notes, never a throw", async () => {
    let res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.firstDateKey).toBeNull();
    expect(res.note).toContain("no usable gold bars");
    goldChartThrows = true;
    res = await backfillGoldHistoryFromYahoo();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("simulated Yahoo outage");
  });
});
