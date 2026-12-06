import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear, cacheDelete, cacheSet, TTL } from "../../src/lib/market-data/cache";
import type { ScreenerData, ScreenerRatios, TableData } from "../../src/lib/market-data/screener";
import type {
  ChartPoint,
  LiveQuote,
  YahooAnalyst,
  YahooBalanceSheetYear,
  YahooFundamentals,
  YahooProfile,
} from "../../src/lib/market-data/yahoo";
import type { UniverseEntry } from "../../src/lib/market-data/universe";
import type { CompanyIntelligence } from "../../src/lib/market-data/intelligence";

interface LiveStockRow {
  price: number;
  marketCapCr: number | null;
  week52High: number | null;
  week52Low: number | null;
  updatedAt: Date;
}

const liveStockRows = new Map<string, LiveStockRow>();
const pricePointRows = new Map<string, Array<{ close: number; dateKey: string }>>();
const verificationRows: Array<Record<string, unknown>> = [];

const __dbFactory = () => ({
  db: {
    liveStock: {
      findUnique: async ({ where }: { where: { ticker: string } }) => {
        const row = liveStockRows.get(where.ticker);
        return row ? { ...row } : null;
      },
    },
    stockPricePoint: {

      findFirst: async ({ where }: { where: { ticker: string } }) => {
        const rows = (pricePointRows.get(where.ticker) ?? [])
          .slice()
          .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        return rows[0] ? { ...rows[0] } : null;
      },
    },
    verificationLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        verificationRows.push(data);
        return data;
      },
    },
  },
});
mock.module("@/lib/db", __dbFactory);

mock.module(require.resolve("@/lib/db"), __dbFactory);

mock.module(require.resolve("../../src/lib/market-data/verification-service"), () => ({
  logVerification: async (entry: Record<string, unknown>) => {
    verificationRows.push({ ...entry });
  },
  logVerificationBatch: async (entries: Array<Record<string, unknown>>) => {
    for (const e of entries) verificationRows.push({ ...e });
  },
  logVerificationBatchForKind: async () => {},
  logVerificationRowForKind: async () => {},
  pruneVerificationLogs: async () => {},
  getVerificationStats: async () => null,
}));

const Q = "?iso=live-stock-dossier-test";
const realScreener = await import(require.resolve("../../src/lib/market-data/screener") + Q);
const realYahoo = await import(require.resolve("../../src/lib/market-data/yahoo") + Q);
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);
const realIntelligence = await import(require.resolve("../../src/lib/market-data/intelligence") + Q);

const FAIL = "FAIL" as const;
const screenerByTicker = new Map<string, ScreenerData | typeof FAIL>();
const summaryBySymbol = new Map<string, SummaryFixture | typeof FAIL>();
const chartBySymbol = new Map<string, ChartPoint[] | typeof FAIL>();
const peersByTicker = new Map<string, UniverseEntry[]>();
const intelByTicker = new Map<string, CompanyIntelligence>();
const usedTickers = new Set<string>();

const UNIVERSE_BY_TICKER = realUniverse.UNIVERSE_BY_TICKER;

mock.module("@/lib/market-data/screener", () => ({
  ...realScreener,
  getScreenerData: async (ticker: string): Promise<ScreenerData> => {
    const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
    const v = screenerByTicker.get(t);
    if (v === undefined) throw new Error(`[live-stock-dossier-test] screener leg not armed for ${t}`);
    if (v === FAIL) throw new Error(`screener.in page unavailable for ${t} (test fixture)`);
    return { ...v, ratios: { ...v.ratios } };
  },
}));

mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getQuoteSummary: async (symbol: string): Promise<SummaryFixture> => {
    const v = summaryBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[live-stock-dossier-test] summary leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo quoteSummary empty (test fixture)");
    return JSON.parse(JSON.stringify(v)) as SummaryFixture;
  },
  getChart: async (symbol: string): Promise<ChartPoint[]> => {
    const v = chartBySymbol.get(symbol);
    if (v === undefined) throw new Error(`[live-stock-dossier-test] chart leg not armed for ${symbol}`);
    if (v === FAIL) throw new Error("Yahoo chart fetch failed (test fixture)");
    return v.map((p) => ({ ...p }));
  },
}));

mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  ensureUniverse: async () => {},

  resolveYahooSymbol: async (ticker: string): Promise<{ yahooSymbol: string; exchange: "NSE" | "BSE" }> => {
    const t = ticker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
    return { yahooSymbol: `${t}.NS`, exchange: "NSE" };
  },
  sectorPeers: (ticker: string, limit = 10): UniverseEntry[] => {
    const mine = peersByTicker.get(ticker.toUpperCase());
    if (mine) return mine.slice(0, limit);

    return realUniverse.sectorPeers(ticker, limit);
  },
}));

mock.module("@/lib/market-data/intelligence", () => ({
  ...realIntelligence,
  getCompanyIntelligence: async (ticker: string): Promise<CompanyIntelligence | null> =>
    intelByTicker.get(ticker) ?? null,
}));

const realTradingView = await import(require.resolve("../../src/lib/market-data/tradingview") + Q);
const realGoogleFinance = await import(require.resolve("../../src/lib/market-data/google-finance") + Q);
const tvQuotesByTicker = new Map<string, LiveQuote[]>();
const gfQuotesByTicker = new Map<string, Awaited<ReturnType<typeof realGoogleFinance.googleFinanceQuote>>>();

mock.module("@/lib/market-data/tradingview", () => ({
  ...realTradingView,
  tradingViewQuotes: async (tickers: string[]): Promise<LiveQuote[]> => {
    const out: LiveQuote[] = [];
    for (const tick of tickers) {
      const t = tick.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
      out.push(...(tvQuotesByTicker.get(t) ?? []));
    }
    return out;
  },
}));

mock.module("@/lib/market-data/google-finance", () => ({
  ...realGoogleFinance,
  googleFinanceQuote: async (ticker: string, _exchange: "NSE" | "BSE") =>
    gfQuotesByTicker.get(ticker.trim().toUpperCase()) ?? null,
}));

for (const poisoned of [
  require.resolve("@/lib/market-data/screener"),
  require.resolve("@/lib/market-data/yahoo"),
  require.resolve("@/lib/market-data/universe"),
  require.resolve("@/lib/market-data/intelligence"),
  require.resolve("@/lib/market-data/live-stock"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const { buildLiveDossier } = (await import(
  require.resolve("@/lib/market-data/live-stock") + Q
)) as typeof import("../../src/lib/market-data/live-stock");

interface SummaryFixture {
  fundamentals: YahooFundamentals;
  analyst: YahooAnalyst;
  profile: YahooProfile;
  quote: LiveQuote | null;
  balanceSheet: YahooBalanceSheetYear[];
}

function lq(symbol: string, over: Partial<LiveQuote> = {}): LiveQuote {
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
    lastUpdated: "2026-09-16T10:00:00.000Z",
    sourceTier: "yahoo",
    ...over,
  };
}

function defaultSummary(): SummaryFixture {
  return {
    fundamentals: {
      trailingPE: 31.5,
      forwardPE: 24.2,
      priceToBook: 9.9,
      dividendYieldPct: 0.4,
      beta: 0.55,
      profitMarginsPct: 19.1,
      operatingMarginsPct: 26.4,
      returnOnEquityPct: 11,
      returnOnAssetsPct: 8.3,
      revenueGrowthPct: 6.2,
      earningsGrowthPct: 8.9,
      totalCashCr: 1200,
      totalDebtCr: 900,
      debtToEquity: 0.07,
      freeCashflowCr: 1450,
      epsTrailing: 38.5,
      epsForward: 41.2,
      bookValue: 350,
      earningsQuarterlyGrowthPct: 7.7,
    },
    analyst: {
      targetMean: 1050,
      targetHigh: 1200,
      targetLow: 900,
      targetMedian: 1040,
      recommendation: "buy",
      numberOfAnalysts: 31,
    },
    profile: {
      sector: "Information Technology",
      industry: "IT Services & Consulting",
      website: "https://summary.example",
      description: "Yahoo long business summary.",
      fullTimeEmployees: 600_000,
      country: "India",
    },

    quote: lq("SUMMARY.NS", { name: "Yahoo Page Name Ltd", marketCapCr: 135_000 }),
    balanceSheet: [],
  };
}

const defaultChart = (): ChartPoint[] => [
  { date: "2026-09-01", close: 1005, volume: 1000 },
  { date: "2026-09-02", close: 1010, volume: 1100 },
  { date: "2026-09-03", close: 1015, volume: 1200 },
];

function screenerPage(
  t: string,
  opts: {
    ratios?: Partial<ScreenerRatios>;
    ratiosAllNull?: boolean;
    withStatements?: boolean;
    peers?: Array<{ ticker: string; name: string }>;
  } = {},
): ScreenerData {
  const base: ScreenerRatios = {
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
  const ratios: ScreenerRatios = opts.ratiosAllNull
    ? {
        marketCapCr: null,
        currentPrice: null,
        high52: null,
        low52: null,
        stockPE: null,
        bookValue: null,
        dividendYieldPct: null,
        rocePct: null,
        roePct: null,
        faceValue: null,
      }
    : { ...base, ...opts.ratios };
  const empty: TableData = { headers: [], rows: [] };
  const profitLoss: TableData =
    opts.withStatements === false
      ? empty
      : {
          headers: ["Mar 2025"],
          rows: [
            { label: "Sales", values: [1200] },
            { label: "Net Profit", values: [152] },
          ],
        };
  return {
    ticker: t,
    name: `${t} Industries Ltd (Screener)`,
    url: `https://screener.in/company/${t}/`,
    variant: "consolidated",
    companyId: null,
    about: "Screener about text.",
    website: `https://${t.toLowerCase()}.example`,
    nseCode: t,
    bseCode: "543210",
    ratios,
    quarterly: empty,
    profitLoss,
    balanceSheet: empty,
    cashFlow: empty,
    ratiosTable: empty,
    shareholding: null,
    peers: opts.peers ?? [],
    documents: [],
    fetchedAt: "2026-09-16T08:00:00.000Z",
  };
}

function universeEntry(
  ticker: string,
  over: Partial<UniverseEntry> = {},
): UniverseEntry {
  return {
    ticker,
    name: `${ticker} (Universe Seed)`,
    sector: "Unclassified",
    cap: "LARGE",
    type: "stock",
    sid: `${ticker}-sid`,
    isin: null,
    ...over,
  };
}

interface ArmLegs {

  quote?: LiveQuote;

  summary?: SummaryFixture | null;
  chart?: ChartPoint[] | null;
  screener?: ScreenerData | null;

  universe?: UniverseEntry;

  liveStock?: LiveStockRow;

  pricePoints?: Array<{ close: number; dateKey: string }>;

  peers?: UniverseEntry[];

  intel?: CompanyIntelligence;
}

function arm(rawTicker: string, legs: ArmLegs = {}) {
  const t = rawTicker.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
  usedTickers.add(t);
  const sym = `${t}.NS`;

  cacheSet(`q:${sym}`, legs.quote ? [legs.quote] : [], TTL.quote);
  summaryBySymbol.set(
    sym,
    legs.summary === undefined ? defaultSummary() : legs.summary === null ? FAIL : legs.summary,
  );
  chartBySymbol.set(
    sym,
    legs.chart === undefined ? defaultChart() : legs.chart === null ? FAIL : legs.chart,
  );
  screenerByTicker.set(
    t,
    legs.screener === undefined ? screenerPage(t) : legs.screener === null ? FAIL : legs.screener,
  );
  if (legs.universe) UNIVERSE_BY_TICKER.set(t, legs.universe);
  if (legs.liveStock) liveStockRows.set(t, legs.liveStock);
  if (legs.pricePoints) pricePointRows.set(t, legs.pricePoints);
  if (legs.peers) peersByTicker.set(t, legs.peers);
  if (legs.intel) intelByTicker.set(t, legs.intel);
  return {
    run: async (
      opts?: Parameters<typeof buildLiveDossier>[1],
    ): Promise<Awaited<ReturnType<typeof buildLiveDossier>>> => {
      fetchCalls.length = 0;
      const d = await buildLiveDossier(rawTicker, { withIntel: false, ...opts });
      expect(
        fetchCalls,
        "hermetic: every leg is fixture-armed — buildLiveDossier must not touch the network",
      ).toEqual([]);
      return d;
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
  verificationRows.length = 0;
  tvQuotesByTicker.clear();
  gfQuotesByTicker.clear();

  for (const t of usedTickers) {
    cacheDelete(`q:${t}.NS`);
    cacheDelete(`sum:${t}.NS`);
    cacheDelete(`scr:${t}`);
    cacheClear(`chart:${t}.NS:`);
  }
  usedTickers.clear();
  screenerByTicker.clear();
  summaryBySymbol.clear();
  chartBySymbol.clear();
  peersByTicker.clear();
  intelByTicker.clear();
  liveStockRows.clear();
  pricePointRows.clear();
  UNIVERSE_BY_TICKER.clear();
});

describe("SCREENER-FIRST ratio precedence (the owner-requested rule)", () => {
  test("screener ratios win EVERY shared field — P/E, P/B (screener-derived), yield, book value, ROE", async () => {
    const { run } = arm("TCS");
    const d = await run();
    expect(d.valuation.trailingPE).toBe(25);
    expect(d.valuation.priceToBook).toBe(2.5);
    expect(d.valuation.dividendYieldPct).toBe(1.2);
    expect(d.valuation.bookValue).toBe(400);
    expect(d.financials.returnOnEquityPct).toBe(18);

    expect(d.screener.ratios).toEqual(screenerPage("TCS").ratios);

    expect(d.sources.some((s) => s.name === "Live news & intelligence")).toBe(false);
    expect(d.intelligence).toBeNull();
  });

  test("yahoo-only fields survive alongside screener-first ones (forward P/E, beta, EPS both ways) + chart passthrough", async () => {
    const { run } = arm("INFY");
    const d = await run();
    expect(d.valuation.forwardPE).toBe(24.2);
    expect(d.valuation.beta).toBe(0.55);
    expect(d.valuation.epsTrailing).toBe(38.5);
    expect(d.valuation.epsForward).toBe(41.2);

    expect(d.valuation.trailingPE).toBe(25);

    expect(d.chart.range).toBe("1y");
    expect(d.chart.points).toHaveLength(3);
    expect(d.chart.points[0]!.close).toBe(1005);

    expect(d.analyst).toEqual(defaultSummary().analyst);
  });

  test("screener page unavailable → yahoo fills every shared ratio + honest unavailable note", async () => {
    const { run } = arm("SBILIFE", { screener: null });
    const d = await run();
    expect(d.valuation.trailingPE).toBe(31.5);
    expect(d.valuation.priceToBook).toBe(9.9);
    expect(d.valuation.bookValue).toBe(350);
    expect(d.financials.returnOnEquityPct).toBe(11);
    expect(d.screener.available).toBe(false);
    expect(d.screener.note).toContain("unavailable");
    expect(d.screener.url).toBe("https://screener.in/company/SBILIFE/");
    const src = d.sources.find((s) => s.name === "Screener.in (10y statements)")!;
    expect(src.status).toBe("unavailable");
    expect(src.note).toBe("Page fetch failed");
  });

  test("screener shell page (all ratios null, no statements) → yahoo fills + sources say partial", async () => {
    const { run } = arm("HINDZINC", {
      screener: screenerPage("HINDZINC", { ratiosAllNull: true, withStatements: false }),
    });
    const d = await run();
    expect(d.valuation.trailingPE).toBe(31.5);
    expect(d.valuation.priceToBook).toBe(9.9);
    expect(d.valuation.bookValue).toBe(350);
    expect(d.screener.available).toBe(false);
    expect(d.screener.note).toBeNull();
    const src = d.sources.find((s) => s.name === "Screener.in (10y statements)")!;
    expect(src.status).toBe("partial");
  });
});

describe("price source cascade — live quote → screener → db-stale (the offline promise)", () => {
  test("agreeing quote + screener prices → cross-verified note, zero extra fetches, VERIFIED row logged", async () => {
    const { run } = arm("HDFCBANK", {
      quote: lq("HDFCBANK.NS", { price: 1010, marketCapCr: 135_000, week52High: 1040, week52Low: 780 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(1010);
    expect(d.quote.priceSource).toBe("live");
    expect(String(d.sources[0].note)).toContain("cross-verified");
    expect(String(d.sources[0].note)).toContain("yahoo + screener-in");
    await new Promise((r) => setTimeout(r, 30));
    const row = verificationRows.find((r2) => r2.entityKey === "HDFCBANK");
    expect(row?.verdict).toBe("PARTIAL");
    expect(String(row?.reason)).toContain("confirmed by screener-in");
    expect(String(row?.reason)).toContain("lagging derived fields");
  });

  test("quote-vs-screener conflict + TradingView agrees with the quote → confirmed, dissent named, price kept", async () => {
    tvQuotesByTicker.set("LTTS", [lq("LTTS.NS", { price: 776.2, marketCapCr: 92_000, week52High: 810, week52Low: 640 })]);
    const { run } = arm("LTTS", {
      quote: lq("LTTS.NS", { price: 777.5, marketCapCr: 92_000, week52High: 810, week52Low: 640 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(777.5);
    expect(d.quote.priceSource).toBe("live");
    expect(String(d.sources[0].note)).toContain("cross-verified");
    expect(String(d.sources[0].note)).toContain("tradingview");
    await new Promise((r) => setTimeout(r, 30));
    const row = verificationRows.find((r2) => r2.entityKey === "LTTS");
    expect(row?.verdict).toBe("VERIFIED");
    expect(String(row?.reason)).toContain("dissent: screener-in");
  });

  test("quote-vs-screener conflict + 2-of-3 majority against the quote → price AUTO-REPAIRED from the majority", async () => {
    tvQuotesByTicker.set("MOTHERSON", [lq("MOTHERSON.NS", { price: 1005 })]);
    const { run } = arm("MOTHERSON", {
      quote: lq("MOTHERSON.NS", { price: 777.5, marketCapCr: 92_000, week52High: 810, week52Low: 640 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(1005);
    expect(d.quote.priceSource).toBe("live");
    expect(String(d.sources[0].note)).toContain("AUTO-REPAIRED");
    expect(String(d.sources[0].note)).toContain("tradingview");
    await new Promise((r) => setTimeout(r, 30));
    const row = verificationRows.find((r2) => r2.entityKey === "MOTHERSON");
    expect(row?.verdict).toBe("VERIFIED");
    expect(String(row?.reason)).toContain("auto-repair");
  });

  test("quote-vs-screener conflict + every arbitration leg empty → REJECTED: primary kept for display, never written unverified", async () => {
    const { run } = arm("TITAN", {
      quote: lq("TITAN.NS", { price: 777.5, marketCapCr: 92_000, week52High: 810, week52Low: 640 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(777.5);
    expect(d.quote.priceSource).toBe("live");
    expect(d.quote.lastKnownAt).toBeNull();
    expect(d.quote.marketCapCr).toBe(92_000);
    expect(d.quote.week52High).toBe(810);
    expect(d.quote.week52Low).toBe(640);
    expect(d.quote.change).toBe(5);
    expect(d.quote.lastUpdated).toBe("2026-09-16T10:00:00.000Z");
    expect(d.sources[0]).toMatchObject({ name: "Yahoo Finance (live quote)", status: "ok" });
    expect(String(d.sources[0].note)).toContain("conflict");
    await new Promise((r) => setTimeout(r, 30));
    const row = verificationRows.find((r2) => r2.entityKey === "TITAN");
    expect(row?.verdict).toBe("REJECTED");
    expect(String(row?.reason)).toContain("NEVER written");
  });

  test("live quote present → priceSource 'live', price + mcap/52w from the quote, Yahoo credited", async () => {
    const { run } = arm("TITAN", {
      quote: lq("TITAN.NS", { price: 777.5, marketCapCr: 92_000, week52High: 810, week52Low: 640 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(777.5);
    expect(d.quote.priceSource).toBe("live");
    expect(d.quote.lastKnownAt).toBeNull();
    expect(d.quote.marketCapCr).toBe(92_000);
    expect(d.quote.week52High).toBe(810);
    expect(d.quote.week52Low).toBe(640);
    expect(d.quote.change).toBe(5);
    expect(d.quote.lastUpdated).toBe("2026-09-16T10:00:00.000Z");
    expect(d.sources[0]).toMatchObject({ name: "Yahoo Finance (live quote)", status: "ok" });
  });

  test("quote down, screener price present → priceSource 'screener' + screener mcap/52w fill the quote block", async () => {
    const { run } = arm("DRREDDY");
    const d = await run();
    expect(d.quote.price).toBe(1000);
    expect(d.quote.priceSource).toBe("screener");
    expect(d.quote.marketCapCr).toBe(13_000);
    expect(d.quote.week52High).toBe(1200);
    expect(d.quote.week52Low).toBe(600);
    expect(d.quote.lastKnownAt).toBeNull();
    expect(d.sources[0]).toMatchObject({ name: "Live quote (all tiers)", status: "unavailable" });
    expect(String(d.sources[0].note)).toContain("every tier");
  });

  test("all live prices down + LiveStock row → db-stale price, ISO lastKnownAt, honest source line", async () => {
    const { run } = arm("BPCL", {
      screener: null,
      summary: null,
      liveStock: {
        price: 900,
        marketCapCr: 8500,
        week52High: 950,
        week52Low: 400,
        updatedAt: new Date("2026-09-15T10:30:00.000Z"),
      },
    });
    const d = await run();
    expect(d.quote.price).toBe(900);
    expect(d.quote.priceSource).toBe("db-stale");
    expect(d.quote.lastKnownAt).toBe("2026-09-15T10:30:00.000Z");
    expect(d.quote.marketCapCr).toBe(8500);
    expect(d.quote.week52High).toBe(950);
    expect(d.quote.week52Low).toBe(400);
    expect(d.sources[0]).toMatchObject({ name: "Local database (last known price)", status: "partial" });
    expect(String(d.sources[0].note)).toContain("2026-09-15");
    expect(String(d.sources[0].note)).toContain("offline-safe");
  });

  test("no LiveStock row → newest StockPricePoint close, lastKnownAt = its dateKey", async () => {
    const { run } = arm("IDEA", {
      screener: null,
      summary: null,
      pricePoints: [
        { close: 875, dateKey: "2026-08-28" },
        { close: 880, dateKey: "2026-09-01" },
        { close: 860, dateKey: "2026-08-15" },
      ],
    });
    const d = await run();
    expect(d.quote.price).toBe(880);
    expect(d.quote.priceSource).toBe("db-stale");
    expect(d.quote.lastKnownAt).toBe("2026-09-01");
  });
});

describe("name / sector / about fallback chain — Yahoo summary → screener → universe → ticker", () => {
  test("step 1: the Yahoo summary's name + profile win over screener and universe", async () => {
    const { run } = arm("MARUTI", {
      quote: lq("MARUTI.NS"),
      universe: universeEntry("MARUTI", { name: "Maruti Universe Seed", sector: "Automobile" }),
    });
    const d = await run();
    expect(d.name).toBe("Yahoo Page Name Ltd");
    expect(d.sector).toBe("Information Technology");
    expect(d.about).toBe("Yahoo long business summary.");
  });

  test("step 2: summary down → screener name/about/website; sector falls to the universe seed", async () => {
    const { run } = arm("SUNTV", {
      summary: null,
      universe: universeEntry("SUNTV", { name: "Sun TV Network (seed)", sector: "Media" }),
    });
    const d = await run();
    expect(d.name).toBe("SUNTV Industries Ltd (Screener)");
    expect(d.about).toBe("Screener about text.");
    expect(d.website).toBe("https://suntv.example");
    expect(d.sector).toBe("Media");
    expect(d.industry).toBeNull();
  });

  test("steps 3+4: summary + screener down → universe seed name; nothing at all → the bare ticker", async () => {
    const a = arm("HDFCAMC", {
      summary: null,
      screener: null,
      universe: universeEntry("HDFCAMC", { name: "HDFC Asset Management Co", sector: "Financials" }),
    });
    const d1 = await a.run();
    expect(d1.name).toBe("HDFC Asset Management Co");
    expect(d1.sector).toBe("Financials");
    const b = arm("ORPHAN", { summary: null, screener: null });
    const d2 = await b.run();
    expect(d2.name).toBe("ORPHAN");
    expect(d2.sector).toBeNull();
  });
});

describe("source attribution honesty (v4.16.1 — credit the site that actually served)", () => {
  test("a TradingView-served quote is credited to TradingView, never 'Yahoo Finance'", async () => {
    const { run } = arm("TATAPOWER", {
      quote: lq("TATAPOWER.NS", { sourceTier: "tradingview", price: 288.4 }),
    });
    const d = await run();
    expect(d.quote.price).toBe(288.4);
    expect(d.sources[0].name).toContain("TradingView");
    expect(d.sources[0].name).not.toBe("Yahoo Finance (live quote)");
    expect(d.sources[0].status).toBe("ok");
  });

  test("a Google-Finance-served quote is credited to Google Finance", async () => {
    const { run } = arm("IRCTC", {
      quote: lq("IRCTC.NS", { sourceTier: "google-finance", price: 743 }),
    });
    const d = await run();
    expect(d.sources[0].name).toContain("Google Finance");
    expect(d.sources[0].name).not.toBe("Yahoo Finance (live quote)");
    expect(d.sources[0].status).toBe("ok");
  });
});

describe("screener statements & peers", () => {
  test("10y statements present → 'Screener.in (10y statements)' ok + screener's OWN peers kept (universe not consulted)", async () => {
    const { run } = arm("PERSISTENT", {
      screener: screenerPage("PERSISTENT", { peers: [{ ticker: "KPITTECH", name: "KPIT Technologies" }] }),
      peers: [universeEntry("HCLTECH"), universeEntry("LTIM")],
    });
    const d = await run();
    expect(d.screener.available).toBe(true);
    expect(d.screener.note).toBeNull();
    expect(d.screener.peers).toEqual([{ ticker: "KPITTECH", name: "KPIT Technologies" }]);
    const src = d.sources.find((s) => s.name === "Screener.in (10y statements)")!;
    expect(src.status).toBe("ok");
  });

  test("screener peers empty (AJAX-rendered on screener.in) → universe sectorPeers(t, 10) mapped through", async () => {
    const { run } = arm("GODREJCP", {
      peers: [
        universeEntry("HCLTECH", { name: "HCL Technologies" }),
        universeEntry("LTIM", { name: "LTIMindtree" }),
      ],
    });
    const d = await run();
    expect(d.screener.peers).toEqual([
      { ticker: "HCLTECH", name: "HCL Technologies" },
      { ticker: "LTIM", name: "LTIMindtree" },
    ]);
  });
});

describe("input normalization & derived-value guards", () => {
  test("ticker normalization: '.ns'/'.bo' suffixes stripped + upper-cased; chart range passthrough", async () => {
    const a = arm("wipro.ns");
    const d1 = await a.run({ range: "5y" });
    expect(d1.ticker).toBe("WIPRO");
    expect(d1.yahooSymbol).toBe("WIPRO.NS");
    expect(d1.exchange).toBe("NSE");
    expect(d1.chart.range).toBe("5y");
    const b = arm("zomato.bo");
    const d2 = await b.run();
    expect(d2.ticker).toBe("ZOMATO");
    expect(d2.yahooSymbol).toBe("ZOMATO.NS");
  });

  test("screenerPB guard: bookValue ≤ 0 / null or price null → P/B falls to yahoo — never NaN or Infinity", async () => {
    const a = arm("SAIL", { screener: screenerPage("SAIL", { ratios: { currentPrice: 500, bookValue: 0 } }) });
    const b = arm("NMDC", { screener: screenerPage("NMDC", { ratios: { currentPrice: 500, bookValue: null } }) });
    const c = arm("COALINDIA", { screener: screenerPage("COALINDIA", { ratios: { currentPrice: null, bookValue: 400 } }) });
    for (const d of [await a.run(), await b.run(), await c.run()]) {
      expect(d.valuation.priceToBook).toBe(9.9);
      expect(Number.isFinite(d.valuation.priceToBook)).toBe(true);
    }
  });
});

describe("intelligence passthrough (withIntel)", () => {
  test("withIntel: true → the briefing rides along + its own source line says ok", async () => {
    const intel: CompanyIntelligence = {
      ticker: "ASIANPAINT",
      companyName: "Asian Paints",
      orders: { summary: "Strong order book.", items: [] },
      plans: { summary: "Capex planned.", items: [] },
      future: {
        outlook: "Positive",
        growthDrivers: ["Decorative demand"],
        risks: ["Input costs"],
        analystView: null,
      },
      latestNews: [],
      fetchedAt: "2026-09-16T09:00:00.000Z",
    };
    const { run } = arm("ASIANPAINT", { intel });
    const d = await run({ withIntel: true });
    expect(d.intelligence).toEqual(intel);
    expect(d.sources.find((s) => s.name === "Live news & intelligence")).toMatchObject({ status: "ok" });
  });
});
