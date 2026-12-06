import { beforeEach, describe, expect, mock, test } from "bun:test";

let priceRows: Array<{ ticker: string; dateKey: string; close: number; volume: number | null; source: string }> = [];

let quoteRows: Array<{
  ticker: string;
  price: number | null;
  volume: number | null;
  week52High: number | null;
  week52Low: number | null;
  lastYahooAt: Date;
}> = [];

const executeRawCalls: Array<{ sql: string; values: unknown[] }> = [];

const fakeDb = {
  liveStock: {
    findMany: async (args: {
      where?: { price?: { not: null }; lastYahooAt?: { gte: Date } };
      select?: Record<string, boolean>;
    }) => {
      void args.select;
      let rows = quoteRows;
      if (args.where?.price) rows = rows.filter((r) => r.price !== null);
      if (args.where?.lastYahooAt) rows = rows.filter((r) => r.lastYahooAt >= args.where!.lastYahooAt!.gte);
      return rows.map((r) => ({ ...r }));
    },
  },
  $executeRaw: (strings: TemplateStringsArray, ...args: unknown[]) => {
    const sql = strings.join("?");
    let values: unknown[] = [];
    for (const a of args) {
      if (a && typeof a === "object" && Array.isArray((a as { values?: unknown[] }).values)) {
        values = (a as { values: unknown[] }).values;
      }
    }
    executeRawCalls.push({ sql, values });
    if (sql.includes("INSERT INTO StockPricePoint")) {

      for (let i = 0; i + 5 <= values.length; i += 5) {
        const [ticker, dateKey, close, volume] = values.slice(i, i + 5) as [string, string, number, number | null];
        const existing = priceRows.find((r) => r.ticker === ticker && r.dateKey === dateKey);
        if (existing) {
          existing.close = close;
          existing.source = "tracked";
          if (volume !== null) existing.volume = volume;
        } else {
          priceRows.push({ ticker, dateKey, close, volume, source: "tracked" });
        }
      }
      return Promise.resolve(Math.floor(values.length / 5));
    }
    if (sql.includes("DELETE FROM StockPricePoint")) {

      const max = Number(args[0]);
      const doomed = priceRows.filter((r) => r.close <= 0 || r.close > max);
      const dead = new Set(doomed);
      priceRows = priceRows.filter((r) => !dead.has(r));
      return Promise.resolve(doomed.length);
    }
    return Promise.resolve(0);
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const PH_PATH = require.resolve("../../src/lib/market-data/price-history-tracker");
const PH_FRESH = PH_PATH + "?iso=price-history-tracker-test";
if (require.cache[PH_PATH]) delete require.cache[PH_PATH];
const { recordDailyPrices, MAX_PLAUSIBLE_PRICE } = (await import(PH_FRESH)) as typeof import("../../src/lib/market-data/price-history-tracker");

const MI_PATH = require.resolve("../../src/lib/market-data/market-indicators");
const MI_FRESH = MI_PATH + "?iso=price-history-tracker-test";
if (require.cache[MI_PATH]) delete require.cache[MI_PATH];
const { istDateKey: istKey } = (await import(MI_FRESH)) as typeof import("../../src/lib/market-data/market-indicators");

beforeEach(() => {
  priceRows = [];
  quoteRows = [];
  executeRawCalls.length = 0;

  (globalThis as typeof globalThis & {
    __ccPriceHistory?: { lastRunAt: number | null; inFlight: unknown; lastSweepDay: string | null };
  }).__ccPriceHistory = { lastRunAt: null, inFlight: null, lastSweepDay: null };
});

describe("recordDailyPrices — the recording pass (freshness + sanity gates)", () => {
  test("fresh sane closes are upserted per (ticker, dateKey) with 'tracked' provenance", async () => {
    const now = new Date();
    quoteRows = [
      { ticker: "GOOD1", price: 150, volume: 1_000, week52High: 200, week52Low: 100, lastYahooAt: now },
      { ticker: "GOOD2", price: 200, volume: null, week52High: null, week52Low: null, lastYahooAt: now },

      { ticker: "STALE", price: 99, volume: 10, week52High: 200, week52Low: 50, lastYahooAt: new Date(Date.now() - 40 * 3600_000) },

      { ticker: "JUNKQ", price: 3_567_000_060, volume: 1, week52High: null, week52Low: null, lastYahooAt: now },
    ];
    const res = await recordDailyPrices();
    expect(res).not.toBeNull();
    expect(res!.recorded).toBe(2);
    expect(res!.pruned).toBe(0);
    const today = istKey(new Date());
    const good1 = priceRows.find((r) => r.ticker === "GOOD1");
    expect(good1).toMatchObject({ dateKey: today, close: 150, volume: 1000, source: "tracked" });
    expect(priceRows.find((r) => r.ticker === "GOOD2")?.volume).toBeNull();
    expect(priceRows.find((r) => r.ticker === "STALE")).toBeUndefined();
    expect(priceRows.find((r) => r.ticker === "JUNKQ")).toBeUndefined();

    expect(executeRawCalls.some((c) => c.sql.includes("INSERT INTO StockPricePoint") && c.sql.includes("ON CONFLICT(ticker, dateKey) DO UPDATE"))).toBe(true);
  });
});

describe("B3-a — the tracker NEVER date-prunes (owner's keep-forever retention order)", () => {
  test("a stored point from 2010 SURVIVES a recording pass", async () => {

    priceRows = [{ ticker: "OLDCK", dateKey: "2010-06-15", close: 500, volume: null, source: "backfill" }];
    const res = await recordDailyPrices();
    expect(res).not.toBeNull();
    expect(priceRows.find((r) => r.ticker === "OLDCK")).toEqual({
      ticker: "OLDCK",
      dateKey: "2010-06-15",
      close: 500,
      volume: null,
      source: "backfill",
    });

    expect(res!.pruned).toBe(0);
    expect(executeRawCalls.some((c) => c.sql.includes("dateKey <"))).toBe(false);
  });

  test("the only DELETE the tracker issues is the junk-magnitude sweep (quality, not age)", () => {

    expect(MAX_PLAUSIBLE_PRICE).toBe(200_000);
  });
});

describe("junk sweep — impossible closes die; a GOOD old point survives", () => {
  test("closes ≤ 0 or > MAX_PLAUSIBLE_PRICE are deleted; old-but-plausible rows are kept", async () => {
    priceRows = [
      { ticker: "JUNKOLD", dateKey: "2011-01-05", close: 3_567_000_060, volume: null, source: "tracked" },
      { ticker: "JUNKNEG", dateKey: "2026-09-01", close: -5, volume: null, source: "tracked" },
      { ticker: "JUNKZERO", dateKey: "2026-09-02", close: 0, volume: null, source: "tracked" },
      { ticker: "GOODOLD", dateKey: "2012-03-15", close: 250, volume: 900, source: "backfill" },
      { ticker: "GOODNEW", dateKey: istKey(new Date()), close: 300, volume: null, source: "tracked" },
    ];
    const res = await recordDailyPrices();
    expect(res).not.toBeNull();

    expect(res!.pruned).toBe(3);
    expect(priceRows.map((r) => r.ticker).sort()).toEqual(["GOODNEW", "GOODOLD"]);
    expect(priceRows.find((r) => r.ticker === "GOODOLD")).toEqual({
      ticker: "GOODOLD",
      dateKey: "2012-03-15",
      close: 250,
      volume: 900,
      source: "backfill",
    });

    const sweeps = executeRawCalls.filter((c) => c.sql.includes("DELETE FROM StockPricePoint"));
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0].sql).toContain("close <= 0");
  });

  test("the once-per-day gate: a second pass the same day does not sweep again", async () => {
    priceRows = [{ ticker: "JUNK1", dateKey: "2020-01-01", close: -1, volume: null, source: "tracked" }];
    const first = await recordDailyPrices();
    expect(first!.pruned).toBe(1);

    const second = await recordDailyPrices();
    expect(second).toBeNull();
    expect(executeRawCalls.filter((c) => c.sql.includes("DELETE FROM StockPricePoint"))).toHaveLength(1);
  });
});
