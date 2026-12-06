import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface LiveStockRow {
  ticker: string;
  name: string;
  sector: string | null;
  type: string;
  sid: string;
  isin: string | null;
  feed: string | null;
  exchange: string;
  yahooSymbol: string | null;
  price: number | null;
  marketCapCr: number | null;
  pe: number | null;
  week52High: number | null;
  week52Low: number | null;
  volume: number | null;
  bseCode: string | null;
  lastYahooAt: Date | null;
  updatedAt: Date;
}

let switchOn = false;
let ttFetchCalls = 0;
let dbReads = 0;
let liveRows: LiveStockRow[] = [];

const fakeDb = {
  liveStock: {
    findMany: async () => {
      dbReads++;
      return liveRows;
    },
  },
  $executeRaw: async () => 0,
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => switchOn,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));
mock.module(require.resolve("@/lib/auto-fetch-control"), () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => switchOn,
  setAutoFetchEnabled: async () => undefined,
  invalidateAutoFetchCache: () => undefined,
  AUTO_FETCH_SETTING_KEY: "autoFetchEnabled",
}));

const { setWarmupGate } = (await import(
  require.resolve("../../src/lib/market-data/warmup-gate") + "?iso=universe-cold-hydration-gate"
)) as typeof import("../../src/lib/market-data/warmup-gate");

mock.module(require.resolve("../../src/lib/market-data/tickertape"), () => ({
  fetchTickertapeUniverse: async () => {
    ttFetchCalls++;
    return [];
  },
  fetchTickertapeQuotes: async () => new Map<string, unknown>() as unknown as Map<string, import("../../src/lib/market-data/tickertape").TTQuote>,
  searchTickertape: async () => [],

  mapConcurrent: async <T, R>(items: T[], _concurrency: number, fn: (i: T, idx: number) => Promise<R>) =>
    Promise.all(items.map(fn)) as Promise<R[]>,
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/universe");
const SUT_FRESH = SUT_PATH + "?iso=universe-cold-hydration-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { getLiveUniverse } = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/universe");

afterAll(() => {
  mock.restore();

  const ttRec = require.resolve("../../src/lib/market-data/tickertape");
  if (require.cache[ttRec]) delete require.cache[ttRec];
  setWarmupGate(false);
});

const realFetch = globalThis.fetch;

beforeEach(() => {
  switchOn = false;
  setWarmupGate(false);
  ttFetchCalls = 0;
  dbReads = 0;
  liveRows = [
    {
      ticker: "COLDA",
      name: "Cold Boot A Ltd",
      sector: "Energy",
      type: "stock",
      sid: "sid-a",
      isin: "IN-COLDA",
      feed: null,
      exchange: "NSE",
      yahooSymbol: "COLDA.NS",
      price: 101.5,
      marketCapCr: 50_000,
      pe: 12.5,
      week52High: 120,
      week52Low: 80,
      volume: 1_000,
      bseCode: null,
      lastYahooAt: new Date("2026-10-01T10:00:00Z"),
      updatedAt: new Date(),
    },
    {
      ticker: "COLDB",
      name: "Cold Boot B Ltd",
      sector: null,
      type: "stock",
      sid: "sid-b",
      isin: null,
      feed: "kite",
      exchange: "BSE",
      yahooSymbol: null,
      price: null,
      marketCapCr: null,
      pe: null,
      week52High: null,
      week52Low: null,
      volume: null,
      bseCode: "500001",
      lastYahooAt: null,
      updatedAt: new Date(),
    },
  ];

  (globalThis as { __liveUniverseStore?: unknown }).__liveUniverseStore = undefined;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    throw new Error(`hermetic guard: unexpected fetch ${String(input)}`);
  }) as unknown as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = realFetch;

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
});

describe("v1.7.6 cold-boot local hydration (auto-fetch OFF standing order)", () => {
  test("cold store + switch OFF + stored DB rows → rows served from the DB with ZERO network", async () => {
    const out = await getLiveUniverse();

    expect(ttFetchCalls).toBe(0);

    expect(out.total).toBeGreaterThanOrEqual(2);
    const tickers = out.rows.map((r) => r.ticker);
    expect(tickers).toContain("COLDA");
    expect(tickers).toContain("COLDB");

    const colda = out.rows.find((r) => r.ticker === "COLDA");
    expect(colda).toBeTruthy();
    expect(colda!.sector).toBe("Energy");
    expect(colda!.price).toBe(101.5);
    expect(out.withQuotes).toBeGreaterThanOrEqual(1);

    const coldb = out.rows.find((r) => r.ticker === "COLDB");
    expect(coldb).toBeTruthy();
    expect(coldb!.noFeed).toBe(true);
  });

  test("hydration happens ONCE — a warm store is never re-read from the DB", async () => {
    await getLiveUniverse();
    const readsAfterFirst = dbReads;
    const totalFirst = (await getLiveUniverse()).total;
    expect(dbReads).toBe(readsAfterFirst);
    expect(totalFirst).toBeGreaterThanOrEqual(2);
    expect(ttFetchCalls).toBe(0);
  });

  test("wipe gate wins: after DELETE ALL DATA the store stays honestly empty (no hydration, no read)", async () => {
    setWarmupGate(true);
    const out = await getLiveUniverse();
    expect(out.total).toBe(0);
    expect(dbReads).toBe(0);
    expect(ttFetchCalls).toBe(0);
  });

  test("explicit force (the owner's REFRESH click) still takes the full network path", async () => {
    await getLiveUniverse({ force: true });
    expect(ttFetchCalls).toBe(1);
  });
});
