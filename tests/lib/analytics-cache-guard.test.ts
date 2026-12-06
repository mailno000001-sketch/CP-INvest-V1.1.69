import { describe, expect, mock, test } from "bun:test";

const row = (id: string, ticker: string): Record<string, unknown> => ({
  id,
  ticker,
  name: `Company ${id}`,
  exchanges: "NSE",
  sector: "IT",
  industry: "Software",
  companyType: "industrial",
  listingYear: 2015,
  marketCapCr: 1000,
  price: null,
  description: "",
  businessOverview: "",
  moatNotes: "",
  managementNotes: "",
  riskNotes: "",
  moatScore: 0,
  w52High: null,
  w52Low: null,
  dataProvenance: { source: "test", asOf: "2025-03-31", methodology: "t", confidence: "illustrative" },
  financials: [],
  orders: [],
  orderBookYears: [],
});

let nextRows: Array<Record<string, unknown>> = [];

let holdNextRead: { promise: Promise<void>; resolve: () => void } | null = null;

let dbReads = 0;

const __dbFactory = () => ({
  db: {
    company: {
      findMany: async (): Promise<Array<Record<string, unknown>>> => {
        dbReads++;
        const hold = holdNextRead;
        holdNextRead = null;
        if (hold) await hold.promise;
        return nextRows;
      },
    },
  },
});
mock.module("@/lib/db", __dbFactory);

mock.module(require.resolve("@/lib/db"), __dbFactory);

const { getUniverseStats, invalidateCache, peekCachedAnalyticsTickers } = (await import(
  require.resolve("../../src/lib/analytics-service") + "?v=analytics-cache-guard"
)) as typeof import("../../src/lib/analytics-service");

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("analytics cache — v4.16.4 mid-import invalidation wins over the in-flight rebuild", () => {
  test("a rebuild that overlaps an invalidateCache() is NOT pinned as the fresh cache", async () => {

    nextRows = [row("c1", "TEST1")];
    let releaseRead: () => void = () => {};
    holdNextRead = {
      promise: new Promise<void>((resolve) => {
        releaseRead = resolve;
      }),
      resolve: () => releaseRead(),
    };
    const readsAtStart = dbReads;
    const first = getUniverseStats();

    await tick();
    expect(dbReads).toBe(readsAtStart + 1);
    expect(holdNextRead === null).toBe(true);

    invalidateCache();

    releaseRead();
    const s1 = await first;
    expect(s1.companyCount).toBe(1);

    nextRows = [row("c1", "TEST1"), row("c2", "TEST2")];
    const readsAfterFirst = dbReads;
    const s2 = await getUniverseStats();
    expect(dbReads).toBe(readsAfterFirst + 1);
    expect(s2.companyCount).toBe(2);

    const readsAfterSecond = dbReads;
    const s3 = await getUniverseStats();
    expect(dbReads).toBe(readsAfterSecond);
    expect(s3.companyCount).toBe(2);
  });
});

describe("peekCachedAnalyticsTickers — v1.9.2 non-building peek (the self-heal probe fix)", () => {
  test("cold cache → [] and ZERO database reads (never builds)", async () => {
    invalidateCache();
    const readsBefore = dbReads;
    const tickers = peekCachedAnalyticsTickers();
    expect(tickers).toEqual([]);
    expect(dbReads).toBe(readsBefore);
  });

  test("warm cache → the cached tickers, still zero reads", async () => {
    nextRows = [row("c1", "TEST1"), row("c2", "TEST2")];
    await getUniverseStats();
    const readsBefore = dbReads;
    const tickers = peekCachedAnalyticsTickers();
    expect(tickers).toEqual(["TEST1", "TEST2"]);
    expect(dbReads).toBe(readsBefore);
  });

  test("invalidateCache() → the peek is honest about the cold cache again", async () => {
    invalidateCache();
    expect(peekCachedAnalyticsTickers()).toEqual([]);
  });
});
