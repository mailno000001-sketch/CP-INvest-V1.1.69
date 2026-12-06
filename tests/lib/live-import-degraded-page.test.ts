import { beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheGet, cacheSet, cacheDelete } from "../../src/lib/market-data/cache";

class ScreenerRateLimitedError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ScreenerRateLimitedError";
  }
}

const emptyScreenerPage = (ticker: string) => ({
  ticker,
  name: ticker,
  url: `https://www.screener.in/company/${ticker}/`,
  variant: "consolidated",
  companyId: null,
  about: null,
  website: null,
  nseCode: ticker,
  bseCode: null,
  ratios: {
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
  },
  quarterly: { headers: [], rows: [] },
  profitLoss: { headers: [], rows: [] },
  balanceSheet: { headers: [], rows: [] },
  cashFlow: { headers: [], rows: [] },
  ratiosTable: { headers: [], rows: [] },
  shareholding: null,
  peers: [],
  documents: [],
  fetchedAt: new Date().toISOString(),
});

let problemRows: Array<{ kind: string; where: string; detail: string }> = [];
let screenerCalls = 0;

const fakeDb = {
  company: {
    findUnique: async () => ({
      id: "c1",
      ticker: "KWIL",
      name: "Kwality Walls India Ltd",
      financials: [],
      price: null,
      marketCapCr: null,
      dataProvenance: {},
    }),
    update: async () => {
      throw new Error("company.update must not run on a failed import");
    },
  },
  problemLog: {
    create: async ({ data }: { data: { kind: string; where: string; detail: string } }) => {
      problemRows.push(data);
      return data;
    },
    update: async () => ({}),
    findFirst: async () => null,
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const Q = "?iso=live-import-degraded-page-test";
const realScreener = await import(require.resolve("../../src/lib/market-data/screener") + Q);
const realYahoo = await import(require.resolve("../../src/lib/market-data/yahoo") + Q);
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);
const realProblemLog = await import(require.resolve("../../src/lib/market-data/problem-log") + Q);
const realDeepHistory = await import(require.resolve("../../src/lib/market-data/deep-history") + Q);
const realAnalytics = await import(require.resolve("../../src/lib/analytics-service") + Q);

const screenerFactory = () => ({
  ...realScreener,
  ScreenerRateLimitedError,
  getScreenerData: async (ticker: string) => { screenerCalls++; return emptyScreenerPage(ticker); },
  getScreenerSchedules: async () => {
    throw new Error("not reached: companyId is null on the degraded page");
  },
  searchScreener: async () => [],
  persistShareholdingSnapshots: async () => ({ ok: true, written: 0, updated: 0, unchanged: 0, promoterPledgeApplied: null }),
});
mock.module("@/lib/market-data/screener", screenerFactory);
mock.module(require.resolve("../../src/lib/market-data/screener"), screenerFactory);

const yahooFactory = () => ({
  ...realYahoo,
  getQuotes: async () => {
    throw new Error("yahoo down in this fixture");
  },
  getQuoteSummary: async () => {
    throw new Error("yahoo down in this fixture");
  },
  getBalanceSheet: async () => {
    throw new Error("yahoo down in this fixture");
  },
  getChart: async () => {
    throw new Error("yahoo down in this fixture");
  },
});
mock.module("@/lib/market-data/yahoo", yahooFactory);
mock.module(require.resolve("../../src/lib/market-data/yahoo"), yahooFactory);

const universeFactory = () => ({
  ...realUniverse,
  ensureUniverse: async () => undefined,
  resolveYahooSymbol: async () => null,
  UNIVERSE_BY_TICKER: new Map(),
});
mock.module("@/lib/market-data/universe", universeFactory);
mock.module(require.resolve("../../src/lib/market-data/universe"), universeFactory);

const problemLogFactory = () => ({
  ...realProblemLog,
  logProblem: async (input: { kind: string; where: string; detail: string }) => {
    problemRows.push(input);
    return "created";
  },
  markProblemsFixed: async () => 0,
  errBrief: (err: unknown, max = 360) => String(err).slice(0, max),
});
mock.module("@/lib/market-data/problem-log", problemLogFactory);
mock.module(require.resolve("../../src/lib/market-data/problem-log"), problemLogFactory);

const deepHistoryFactory = () => ({
  ...realDeepHistory,
  extendCompanyHistoryFromYahoo: async () => ({ ok: false, addedYears: [] }),
});
mock.module("@/lib/market-data/deep-history", deepHistoryFactory);
mock.module(require.resolve("../../src/lib/market-data/deep-history"), deepHistoryFactory);

const analyticsFactory = () => ({
  ...realAnalytics,
  invalidateCache: () => undefined,
});
mock.module("@/lib/analytics-service", analyticsFactory);
mock.module(require.resolve("../../src/lib/analytics-service"), analyticsFactory);

const SUT_PATH = require.resolve("../../src/lib/market-data/live-import");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { importOneCompany } = (await import(SUT_PATH + "?iso=live-import-degraded-page-test")) as typeof import("../../src/lib/market-data/live-import");

beforeEach(() => {
  problemRows = [];
  cacheDelete("scrimp:KWIL");
});

describe("degraded screener page → the cached copy is dropped so the retry refetches (2026-11-23 fix)", () => {
  test("a statement-less page fails the import AND leaves NO scrimp: cache entry behind", async () => {
    const res = await importOneCompany("KWIL");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("no usable statements parsed for KWIL");
    expect(res.error).toContain("variant=consolidated");
    expect(res.error).toContain("cached copy was dropped");

    expect(cacheGet("scrimp:KWIL")).toBeNull();
  });

  test("a PRE-EXISTING stale cache entry is also dropped (the 6-hour poisoned-entry bug the fix kills)", async () => {
    cacheSet("scrimp:KWIL", { data: emptyScreenerPage("KWIL") }, 60_000);
    expect(cacheGet("scrimp:KWIL")).not.toBeNull();
    const res = await importOneCompany("KWIL");
    expect(screenerCalls).toBe(1);
    expect(res.ok).toBe(false);
    expect(cacheGet("scrimp:KWIL")).toBeNull();
  });

  test("the problem row lands in the fetch-failure ledger with the page evidence inside", async () => {
    await importOneCompany("KWIL");
    for (let i = 0; i < 40 && !problemRows.some((p) => p.where === "live-import/importOneCompany:KWIL"); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const row = problemRows.find((p) => p.where === "live-import/importOneCompany:KWIL");
    expect(row).toBeDefined();
    expect(row?.kind).toBe("fetch-failure");
    expect(row?.detail).toContain("no usable statements parsed for KWIL");
    expect(row?.detail).toContain("plRows=0");
  });
});
