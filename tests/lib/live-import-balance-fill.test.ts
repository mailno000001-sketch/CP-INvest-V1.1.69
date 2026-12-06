import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear, cacheDelete, cacheSet, TTL } from "../../src/lib/market-data/cache";
import type { ScreenerData, ScreenerRatios, TableData } from "../../src/lib/market-data/screener";
import type {
  ChartPoint,
  ChartWithMeta,
  LiveQuote,
  YahooAnalyst,
  YahooBalanceSheetYear,
  YahooFundamentals,
  YahooProfile,
} from "../../src/lib/market-data/yahoo";

interface FyRow {
  id: string;
  companyId: string;
  fiscalYear: string;
  year: number;
  reportingDate: string;
  revenue: number | null;
  pat: number | null;
  cash: number | null;
  goodwill: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  inventory: number | null;
  grossProfit: number | null;
  materialCostPct: number | null;
  manufacturingCostPct: number | null;
  [key: string]: unknown;
}

interface DbCompanyRow {
  id: string;
  ticker: string;
  name: string;
  exchanges: string;
  sector: string | null;
  industry: string | null;
  companyType: string;
  listingYear: number | null;
  price: number | null;
  marketCapCr: number | null;
  w52High: number | null;
  w52Low: number | null;
  description: string | null;
  businessOverview: string | null;
  moatNotes: string | null;
  managementNotes: string | null;
  riskNotes: string | null;
  moatScore: number | null;
  dataProvenance: Record<string, unknown>;
  financials: FyRow[];
  orders: unknown[];
  orderBookYears: unknown[];
}

const companyRows = new Map<string, DbCompanyRow | null>();
const dbWriteAttempts: string[] = [];

const __realDbModule = await import(require.resolve("../../src/lib/db"));
const __dbFactory = () => ({
  ...__realDbModule,
  db: {
    company: {
      findUnique: async ({ where }: { where: { ticker: string } }) => {
        const row = companyRows.get(where.ticker);
        return row ? (JSON.parse(JSON.stringify(row)) as DbCompanyRow) : null;
      },
      update: () => {
        dbWriteAttempts.push("company.update");
        throw new Error("[bsfill-test] the analysis bundle must be read-only — company.update called");
      },
    },
    financialYear: {
      createMany: () => {
        dbWriteAttempts.push("financialYear.createMany");
        throw new Error("[bsfill-test] the analysis bundle must be read-only — financialYear.createMany called");
      },
      deleteMany: () => {
        dbWriteAttempts.push("financialYear.deleteMany");
        throw new Error("[bsfill-test] the analysis bundle must be read-only — financialYear.deleteMany called");
      },
      update: () => {
        dbWriteAttempts.push("financialYear.update");
        throw new Error("[bsfill-test] the analysis bundle must be read-only — financialYear.update called");
      },
    },
  },
});
mock.module("@/lib/db", __dbFactory);
mock.module(require.resolve("@/lib/db"), __dbFactory);

const Q = "?iso=live-import-bsfill-test";
const realScreener = await import(require.resolve("../../src/lib/market-data/screener") + Q);
const realYahoo = await import(require.resolve("../../src/lib/market-data/yahoo") + Q);
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);

const FAIL = "FAIL" as const;
const bsBySymbol = new Map<string, YahooBalanceSheetYear[] | typeof FAIL>();
const summaryBySymbol = new Map<string, SummaryShape | typeof FAIL>();
const chartBySymbol = new Map<string, ChartPoint[] | typeof FAIL>();
const screenerByTicker = new Map<string, ScreenerData | typeof FAIL>();
const usedTickers = new Set<string>();

let bsFetchCount = 0;

const UNIVERSE_BY_TICKER = realUniverse.UNIVERSE_BY_TICKER;

interface SummaryShape {
  fundamentals: YahooFundamentals;
  analyst: YahooAnalyst;
  profile: YahooProfile;
  quote: LiveQuote | null;
  balanceSheet: YahooBalanceSheetYear[];
}

mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getBalanceSheet: async (symbol: string): Promise<YahooBalanceSheetYear[]> => {
    bsFetchCount++;
    const v = bsBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[bsfill-test] getBalanceSheet leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo balance-sheet fetch failed (test fixture)");
    return v.map((r) => ({ ...r }));
  },
  getQuoteSummary: async (symbol: string): Promise<SummaryShape> => {
    const v = summaryBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[bsfill-test] summary leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo quoteSummary empty (test fixture)");
    return JSON.parse(JSON.stringify(v)) as SummaryShape;
  },
  getChart: async (symbol: string): Promise<ChartPoint[]> => {
    const v = chartBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[bsfill-test] chart leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo chart fetch failed (test fixture)");
    return v.map((p) => ({ ...p }));
  },
  getChartWithMeta: async (symbol: string): Promise<ChartWithMeta> => {
    const v = chartBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[bsfill-test] chart leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo chart fetch failed (test fixture)");
    return { points: v.map((p) => ({ ...p })), firstTradeYear: null };
  },
}));

mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  ensureUniverse: async () => {},

  resolveYahooSymbol: async (ticker: string): Promise<{ yahooSymbol: string; exchange: "NSE" | "BSE" }> => {
    const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
    return { yahooSymbol: `${t}.NS`, exchange: "NSE" };
  },
}));

mock.module("@/lib/market-data/screener", () => ({
  ...realScreener,
  getScreenerData: async (ticker: string): Promise<ScreenerData> => {
    const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
    const v = screenerByTicker.get(t);
    if (v === undefined) throw new Error(`[bsfill-test] screener leg not armed for ${t}`);
    if (v === FAIL) throw new Error(`screener.in page unavailable for ${t} (test fixture)`);
    return JSON.parse(JSON.stringify(v)) as ScreenerData;
  },

  getScreenerSchedules: () => {
    throw new Error("[bsfill-test] getScreenerSchedules must not run — companyId is null on every fixture");
  },
  searchScreener: () => {
    throw new Error("[bsfill-test] searchScreener must not run — the primary page is always armed");
  },
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/live-import");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { buildLiveEngineBundle } = (await import(
  SUT_PATH + Q
)) as typeof import("../../src/lib/market-data/live-import");

type Bundle = NonNullable<Awaited<ReturnType<typeof buildLiveEngineBundle>>>;

const RELIANCE_BS: YahooBalanceSheetYear[] = [
  { year: 2026, currentAssetsCr: 594249, currentLiabilitiesCr: 541254, inventoryCr: 166941, totalAssetsCr: 2178140, cashCr: 137327, goodwillCr: 28462 },
  { year: 2025, currentAssetsCr: 499270, currentLiabilitiesCr: 453737, inventoryCr: 146062, totalAssetsCr: 1950121, cashCr: 100645, goodwillCr: 24530 },
  { year: 2024, currentAssetsCr: 470100, currentLiabilitiesCr: 397367, inventoryCr: 152770, totalAssetsCr: 1755986, cashCr: 93540, goodwillCr: 14989 },
  { year: 2023, currentAssetsCr: 425296, currentLiabilitiesCr: 395743, inventoryCr: 140008, totalAssetsCr: 1607431, cashCr: 34156, goodwillCr: 15270 },
];

function fyRow(t: string, year: number, over: Partial<FyRow> = {}): FyRow {
  return {
    id: `fy-${t}-${year}`,
    companyId: `cmp-${t}`,
    fiscalYear: `FY${year}`,
    year,
    reportingDate: `${year}-03-31`,
    revenue: 1000 + year,
    pat: 100 + year,
    cash: null,
    goodwill: null,
    currentAssets: null,
    currentLiabilities: null,
    inventory: null,
    grossProfit: null,
    materialCostPct: null,
    manufacturingCostPct: null,
    ...over,
  };
}

function dbCompany(t: string, financials: FyRow[]): DbCompanyRow {
  return {
    id: `cmp-${t}`,
    ticker: t,
    name: `${t} Industries Ltd`,
    exchanges: "NSE",
    sector: "Industrials",
    industry: "Manufacturing",
    companyType: "industrial",
    listingYear: 2010,
    price: 1000,
    marketCapCr: 130_000,
    w52High: 1200,
    w52Low: 800,
    description: `Fixture company ${t}`,
    businessOverview: "Fixture overview",
    moatNotes: "Fixture moat notes",
    managementNotes: "Fixture management notes",
    riskNotes: "Fixture risk notes",
    moatScore: 6,
    dataProvenance: {
      source: "Live import — Screener.in consolidated + Yahoo Finance live quote",
      asOf: new Date().toISOString(),
      methodology: "Stored methodology.",
      confidence: "verified",
      rowRef: "screener.in/company/fixture",
    },
    financials,
    orders: [],
    orderBookYears: [],
  };
}

function lq(symbol: string): LiveQuote {
  const ticker = symbol.replace(/\.(NS|BO)$/i, "");
  return {
    symbol,
    ticker,
    exchange: "NSE",
    name: `${ticker} Ltd`,
    price: 1010,
    prevClose: 1005,
    change: 5,
    changePct: 0.5,
    dayHigh: 1020,
    dayLow: 1000,
    volume: 987_654,
    marketCapCr: 135_000,
    trailingPE: 31.5,
    dividendYieldPct: 0.4,
    week52High: 1040,
    week52Low: 780,
    currency: "INR",
    marketState: "REGULAR",
    lastUpdated: "2026-10-03T10:00:00.000Z",
    sourceTier: "yahoo",
  };
}

function screenerPage(t: string): ScreenerData {
  const empty: TableData = { headers: [], rows: [] };
  const ratios: ScreenerRatios = {
    marketCapCr: 13_000,
    currentPrice: 1000,
    high52: 1200,
    low52: 600,
    stockPE: 25,
    bookValue: 400,
    dividendYieldPct: 1.2,
    rocePct: 21,
    roePct: 18,
    faceValue: 1,
  };
  return {
    ticker: t,
    name: `${t} Industries Ltd (Screener)`,
    url: `https://www.screener.in/company/${t}/`,
    variant: "consolidated",
    companyId: null,
    about: "Screener about text.",
    website: `https://${t.toLowerCase()}.example`,
    nseCode: t,
    bseCode: "543210",
    ratios,
    quarterly: empty,
    profitLoss: {
      headers: ["Mar 2023", "Mar 2024", "Mar 2025"],
      rows: [
        { label: "Sales", values: [900, 1000, 1100] },
        { label: "Net Profit", values: [90, 100, 110] },
      ],
    },
    balanceSheet: empty,
    cashFlow: empty,
    ratiosTable: empty,
    shareholding: null,
    peers: [],
    documents: [],
    fetchedAt: "2026-10-03T08:00:00.000Z",
  };
}

function summaryWithBs(balanceSheet: YahooBalanceSheetYear[], totalCashCr: number | null): SummaryShape {
  return {
    fundamentals: {
      trailingPE: null,
      forwardPE: null,
      priceToBook: null,
      dividendYieldPct: null,
      beta: null,
      profitMarginsPct: null,
      operatingMarginsPct: null,
      returnOnEquityPct: null,
      returnOnAssetsPct: null,
      revenueGrowthPct: null,
      earningsGrowthPct: null,
      totalCashCr,
      totalDebtCr: null,
      debtToEquity: null,
      freeCashflowCr: null,
      epsTrailing: null,
      epsForward: null,
      bookValue: null,
      earningsQuarterlyGrowthPct: null,
    },
    analyst: {
      targetMean: null,
      targetHigh: null,
      targetLow: null,
      targetMedian: null,
      recommendation: null,
      numberOfAnalysts: null,
    },
    profile: {
      sector: "Industrials",
      industry: "Manufacturing",
      website: null,
      description: "Yahoo long business summary.",
      fullTimeEmployees: null,
      country: "India",
    },
    quote: null,
    balanceSheet,
  };
}

function arm(
  rawTicker: string,
  legs: {

    company: DbCompanyRow | null;

    bs?: YahooBalanceSheetYear[] | typeof FAIL;

    summary?: SummaryShape;

    chart?: ChartPoint[];

    screener?: ScreenerData;
  },
) {
  const t = rawTicker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  usedTickers.add(t);
  const sym = `${t}.NS`;

  cacheSet(`q:${sym}`, [lq(sym)], TTL.quote);
  bsBySymbol.set(sym, legs.bs ?? RELIANCE_BS);
  if (legs.summary) summaryBySymbol.set(sym, legs.summary);
  if (legs.chart) chartBySymbol.set(sym, legs.chart);
  if (legs.screener) screenerByTicker.set(t, legs.screener);
  companyRows.set(t, legs.company);
  return {
    run: async (): Promise<Bundle> => {
      fetchCalls.length = 0;
      dbWriteAttempts.length = 0;
      const b = await buildLiveEngineBundle(rawTicker);
      expect(
        fetchCalls,
        "hermetic: every leg is fixture-armed — buildLiveEngineBundle must not touch the network",
      ).toEqual([]);
      expect(dbWriteAttempts, "the analysis bundle is read-only — no DB write may happen").toEqual([]);
      if (!b) throw new Error("[bsfill-test] buildLiveEngineBundle returned null — a fixture leg failed");
      return b;
    },
  };
}

const realFetch = globalThis.fetch;
const fetchCalls: string[] = [];

beforeEach(() => {
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    fetchCalls.push(String(url));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;

  for (const t of usedTickers) {
    cacheDelete(`q:${t}.NS`);
    cacheDelete(`sum:${t}.NS`);
    cacheDelete(`ybs:${t}.NS`);
    cacheDelete(`scrb:${t}`);
    cacheDelete(`scr:${t}`);
    cacheClear(`chart:${t}.NS:`);
  }
  usedTickers.clear();
  companyRows.clear();
  bsBySymbol.clear();
  summaryBySymbol.clear();
  chartBySymbol.clear();
  screenerByTicker.clear();
  UNIVERSE_BY_TICKER.clear();
});

describe("FAST PATH — per-year cash + goodwill in-memory fill (Task 18-b)", () => {
  test("null cash/goodwill cells fill per year from the ybs: fetch; latest-FY stored cash NEVER overwritten", async () => {

    const rows = [
      fyRow("BSFILLA", 2022),
      fyRow("BSFILLA", 2023),
      fyRow("BSFILLA", 2024),
      fyRow("BSFILLA", 2025),
      fyRow("BSFILLA", 2026, { cash: 137999 }),
    ];
    const { run } = arm("BSFILLA", { company: dbCompany("BSFILLA", rows) });
    const b = await run();

    const byYear = new Map(b.financials.map((f) => [f.year, f]));

    expect(byYear.get(2023)?.cash).toBeCloseTo(34156, 6);
    expect(byYear.get(2024)?.cash).toBeCloseTo(93540, 6);
    expect(byYear.get(2025)?.cash).toBeCloseTo(100645, 6);
    expect(byYear.get(2026)?.cash).toBe(137999);
    expect(byYear.get(2022)?.cash).toBeNull();

    expect(byYear.get(2023)?.goodwill).toBeCloseTo(15270, 6);
    expect(byYear.get(2024)?.goodwill).toBeCloseTo(14989, 6);
    expect(byYear.get(2025)?.goodwill).toBeCloseTo(24530, 6);
    expect(byYear.get(2026)?.goodwill).toBeCloseTo(28462, 6);
    expect(byYear.get(2022)?.goodwill).toBeNull();

    for (const f of b.financials) {
      expect(f.currentAssets).toBeNull();
      expect(f.currentLiabilities).toBeNull();
      expect(f.inventory).toBeNull();
    }

    const methodology = (b.profile.dataProvenance as { methodology?: string }).methodology ?? "";
    expect(methodology.startsWith("Stored methodology.")).toBe(true);
    expect(methodology).toBe(
      "Stored methodology." +
        " Cash & cash equivalents on FY2023, FY2024, FY2025 and goodwill on FY2023, FY2024, FY2025, FY2026" +
        " filled per year from Yahoo Finance balance-sheet history where the stored rows are silent; stored values stay primary.",
    );
  });

  test("all cash/goodwill cells already stored → the ybs: fetch NEVER fires", async () => {
    const rows = [
      fyRow("BSFILLB", 2024, { cash: 93540.55, goodwill: 14989.55 }),
      fyRow("BSFILLB", 2025, { cash: 100645.55, goodwill: 24530.55 }),
      fyRow("BSFILLB", 2026, { cash: 137327.55, goodwill: 28462.55 }),
    ];
    const { run } = arm("BSFILLB", { company: dbCompany("BSFILLB", rows) });
    const before = bsFetchCount;
    const b = await run();
    expect(bsFetchCount).toBe(before);

    for (const f of b.financials) {
      expect(f.cash).not.toBeNull();
      expect(f.goodwill).not.toBeNull();
    }
    expect((b.profile.dataProvenance as { methodology?: string }).methodology).toBe("Stored methodology.");
  });

  test("stored values from ANY source win in-memory too — the note lists ONLY the filled years", async () => {

    const rows = [
      fyRow("BSFILLC", 2023),
      fyRow("BSFILLC", 2024, { cash: 93540.55, goodwill: 14999 }),
      fyRow("BSFILLC", 2025),
      fyRow("BSFILLC", 2026, { cash: 137999, goodwill: 999 }),
    ];
    const { run } = arm("BSFILLC", { company: dbCompany("BSFILLC", rows) });
    const b = await run();
    const byYear = new Map(b.financials.map((f) => [f.year, f]));
    expect(byYear.get(2024)?.cash).toBe(93540.55);
    expect(byYear.get(2024)?.goodwill).toBe(14999);
    expect(byYear.get(2026)?.cash).toBe(137999);
    expect(byYear.get(2026)?.goodwill).toBe(999);
    expect(byYear.get(2023)?.cash).toBeCloseTo(34156, 6);
    expect(byYear.get(2023)?.goodwill).toBeCloseTo(15270, 6);
    expect(byYear.get(2025)?.cash).toBeCloseTo(100645, 6);
    expect(byYear.get(2025)?.goodwill).toBeCloseTo(24530, 6);

    const methodology = (b.profile.dataProvenance as { methodology?: string }).methodology ?? "";
    expect(methodology).toBe(
      "Stored methodology." +
        " Cash & cash equivalents on FY2023, FY2025 and goodwill on FY2023, FY2025" +
        " filled per year from Yahoo Finance balance-sheet history where the stored rows are silent; stored values stay primary.",
    );
  });

  test("Yahoo balance-sheet failure → honest nulls, no note, the bundle still returns", async () => {
    const rows = [fyRow("BSFILLD", 2024), fyRow("BSFILLD", 2025)];
    const { run } = arm("BSFILLD", { company: dbCompany("BSFILLD", rows), bs: FAIL });
    const b = await run();
    for (const f of b.financials) {
      expect(f.cash).toBeNull();
      expect(f.goodwill).toBeNull();
    }
    expect((b.profile.dataProvenance as { methodology?: string }).methodology).toBe("Stored methodology.");
  });
});

describe("SLOW PATH — the transient bundle's fill (Task 18-b)", () => {
  test("per-year cash + goodwill flow from the summary's balanceSheet; the mapper's latest-FY totalCash leg WINS over the BS fill", async () => {

    const sum = summaryWithBs(
      [
        { year: 2025, currentAssetsCr: 499270, currentLiabilitiesCr: 453737, inventoryCr: 146062, totalAssetsCr: 1950121, cashCr: 100645, goodwillCr: 24530 },
        { year: 2024, currentAssetsCr: 470100, currentLiabilitiesCr: 397367, inventoryCr: 152770, totalAssetsCr: 1755986, cashCr: 93540, goodwillCr: 14989 },
      ],
      41000,
    );
    const { run } = arm("BSFILLE", {
      company: null,
      summary: sum,
      chart: [
        { date: "2023-03-01", close: 700, volume: null },
        { date: "2024-03-01", close: 900, volume: null },
        { date: "2025-03-01", close: 1000, volume: null },
      ],
      screener: screenerPage("BSFILLE"),
    });
    const b = await run();
    expect(b.financials.map((f) => f.year)).toEqual([2023, 2024, 2025]);

    const fy2025 = b.financials.find((f) => f.year === 2025)!;
    const fy2024 = b.financials.find((f) => f.year === 2024)!;
    const fy2023 = b.financials.find((f) => f.year === 2023)!;

    expect(fy2025.cash).toBe(41000);
    expect(fy2025.goodwill).toBeCloseTo(24530, 6);
    expect(fy2025.currentAssets).toBeCloseTo(499270, 6);

    expect(fy2024.cash).toBeCloseTo(93540, 6);
    expect(fy2024.goodwill).toBeCloseTo(14989, 6);
    expect(fy2024.currentAssets).toBeCloseTo(470100, 6);

    expect(fy2023.cash).toBeNull();
    expect(fy2023.goodwill).toBeNull();
    expect(fy2023.currentAssets).toBeNull();

    const methodology = (b.profile.dataProvenance as { methodology?: string }).methodology ?? "";
    expect(methodology).toContain(
      "Current-asset/liability/inventory split (CA/CL) for FY2024, FY2025 filled from Yahoo Finance balance-sheet history where screener.in is silent",
    );
    expect(methodology).toContain(
      "cash & cash equivalents for FY2024 filled per year from the same Yahoo balance-sheet history (the reported cash-and-equivalents line)",
    );
    expect(methodology).toContain(
      "goodwill for FY2024, FY2025 filled per year from the same Yahoo balance-sheet history",
    );
    expect(methodology).toContain("; screener/stored values stay primary.");
  });
});
