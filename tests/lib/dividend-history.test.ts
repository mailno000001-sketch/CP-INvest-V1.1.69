import { beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear } from "../../src/lib/market-data/cache";

type DivRow = {
  id: string;
  ticker: string;
  exDateKey: string;
  amount: number;
  source: string;
};

let divRows: DivRow[] = [];
let upsertCalls = 0;

const fakeDb = {
  dividendEvent: {
    upsert: async (args: {
      where: { ticker_exDateKey_amount: { ticker: string; exDateKey: string; amount: number } };
      create: Omit<DivRow, "id">;
    }) => {
      const w = args.where.ticker_exDateKey_amount;
      upsertCalls++;
      const existing = divRows.find(
        (r) => r.ticker === w.ticker && r.exDateKey === w.exDateKey && r.amount === w.amount,
      );
      if (existing) return { ...existing };
      const row: DivRow = { id: `dv${divRows.length}`, ...args.create };
      divRows.push(row);
      return { ...row };
    },
  },
  watchlistItem: {
    findMany: async () => [{ ticker: "RELIANCE" }, { ticker: "TCS" }],
  },
  holding: {
    findMany: async () => [{ company: { ticker: "HINDUNILVR" } }, { company: { ticker: null } }],
  },
  company: {
    findMany: async ({ take }: { take?: number }) => {
      const all = [{ ticker: "TCS" }, { ticker: "INFY" }, { ticker: "ITC" }];
      return typeof take === "number" ? all.slice(0, take) : all;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realUniverse = (await import(
  require.resolve("../../src/lib/market-data/universe") + "?iso=dividend-history-universe-real"
)) as typeof import("../../src/lib/market-data/universe");
mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  resolveYahooSymbol: async (ticker: string) => ({
    yahooSymbol: `${ticker.trim().toUpperCase()}.NS`,
    exchange: "NSE" as const,
  }),
}));
mock.module(require.resolve("../../src/lib/market-data/universe"), () => ({
  ...realUniverse,
  resolveYahooSymbol: async (ticker: string) => ({
    yahooSymbol: `${ticker.trim().toUpperCase()}.NS`,
    exchange: "NSE" as const,
  }),
}));

const realYahoo = (await import(
  require.resolve("../../src/lib/market-data/yahoo") + "?iso=dividend-history-yahoo-real"
)) as typeof import("../../src/lib/market-data/yahoo");
mock.module("@/lib/market-data/yahoo", () => ({ ...realYahoo }));
mock.module(require.resolve("../../src/lib/market-data/yahoo"), () => ({ ...realYahoo }));

type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "serve"; body: string };
let stubMode: StubMode = { kind: "403" };
let fetchCalls: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  fetchCalls.push(url);
  if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("<html>refused</html>", { status: 403 });
  return new Response(stubMode.body, { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/dividend-history");
const SUT_FRESH = SUT_PATH + "?iso=dividend-history-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/dividend-history");

beforeEach(() => {
  divRows = [];
  upsertCalls = 0;
  stubMode = { kind: "403" };
  fetchCalls = [];
  cacheClear();
});

const RELIANCE_CHART_FIXTURE = JSON.stringify({
  chart: {
    result: [
      {
        meta: { currency: "INR", symbol: "RELIANCE.NS", instrumentType: "EQUITY" },
        timestamp: [1660794300, 1780631100],
        indicators: {
          quote: [{ close: [2500, 2600], volume: [1000, 2000] }],
          adjclose: [{ adjclose: [2400, 2550] }],
        },
        events: {
          dividends: {
            "1660794300": { amount: 4, date: 1660794300 },
            "1691235600": { amount: 8, date: 1691235600 },
            "1722797100": { amount: 9, date: 1722797100 },
            "1780631100": { amount: 6, date: 1780631100 },
            "junk-zero": { amount: 0, date: 1679600700 },
            "junk-negative": { amount: -3, date: 1679600700 },
            "junk-string": { amount: "seven", date: 1679600700 },
            "junk-undated": { amount: 5 },
            "junk-year-1800": { amount: 5, date: -5364662400 },
          },
          splits: { "1092928200": { numerator: 1, denominator: 1, date: 1092928200 } },
        },
      },
    ],
  },
});

const DIVIDENDS_ONLY_FIXTURE = JSON.stringify({
  chart: {
    result: [
      {
        meta: { currency: "INR", symbol: "TCS.NS" },
        events: { dividends: { "1642563900": { amount: 7, date: 1642563900 } } },
      },
    ],
  },
});

const NO_EVENTS_FIXTURE = JSON.stringify({
  chart: { result: [{ meta: { symbol: "XYZ.NS" }, timestamp: [1660794300], indicators: { quote: [{ close: [10], volume: [1] }] } }] },
});

describe("parseDividendHistoryChartJson — the live-probed chart shape (PURE)", () => {
  test("exactly the four genuine events land with IST dateKeys; every junk entry is dropped by the house gates", () => {
    const r = SUT.parseDividendHistoryChartJson(JSON.parse(RELIANCE_CHART_FIXTURE));
    expect(r.length).toBe(4);
    expect(r).toContainEqual({ dateKey: "2022-08-18", amount: 4 });
    expect(r).toContainEqual({ dateKey: "2023-08-05", amount: 8 });
    expect(r).toContainEqual({ dateKey: "2024-08-05", amount: 9 });
    expect(r).toContainEqual({ dateKey: "2026-06-05", amount: 6 });
    expect(r.every((d) => d.amount > 0)).toBe(true);
  });

  test("a dividends-only serve with NO price bars still yields its events (the pure parse's raison d'être)", () => {
    const r = SUT.parseDividendHistoryChartJson(JSON.parse(DIVIDENDS_ONLY_FIXTURE));
    expect(r).toEqual([{ dateKey: "2022-01-19", amount: 7 }]);
  });

  test("an empty events object, a missing events leg and non-object bodies all parse to [] — never a throw", () => {
    expect(SUT.parseDividendHistoryChartJson(JSON.parse(NO_EVENTS_FIXTURE))).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson({ chart: { result: [{ timestamp: [1] }] } })).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson({ chart: { result: [] } })).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson({ chart: {} })).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson(null)).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson("not-an-object")).toEqual([]);
    expect(SUT.parseDividendHistoryChartJson(undefined)).toEqual([]);
  });
});

describe("fetchDividendHistoryForTicker — the fetch half (fetch STUBBED, never live)", () => {
  test("a served chart ⇒ every genuine event upserted once under the (ticker, exDateKey, amount) triple, source yahoo-chart", async () => {
    stubMode = { kind: "serve", body: RELIANCE_CHART_FIXTURE };
    const r = await SUT.fetchDividendHistoryForTicker("reliance");
    expect(r.ok).toBe(true);
    expect(r.ticker).toBe("RELIANCE");
    expect(r.eventsSeen).toBe(4);
    expect(r.eventsWritten).toBe(4);
    expect(divRows.length).toBe(4);
    expect(divRows.every((x) => x.ticker === "RELIANCE")).toBe(true);
    expect(divRows.every((x) => x.source === "yahoo-chart")).toBe(true);
    expect(divRows.map((x) => x.exDateKey).sort()).toEqual(["2022-08-18", "2023-08-05", "2024-08-05", "2026-06-05"]);

    expect(fetchCalls.length).toBe(1);
    expect(fetchCalls[0]).toContain("query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS");
    expect(fetchCalls[0]).toContain("range=5y");
    expect(fetchCalls[0]).toContain("interval=1mo");
    expect(fetchCalls[0]).toContain("events=div");
  });

  test("an idempotent replay re-serves from the 12h cache and NEVER duplicates a row", async () => {
    stubMode = { kind: "serve", body: RELIANCE_CHART_FIXTURE };
    await SUT.fetchDividendHistoryForTicker("RELIANCE");
    const r2 = await SUT.fetchDividendHistoryForTicker("RELIANCE");
    expect(r2.ok).toBe(true);
    expect(r2.eventsWritten).toBe(4);
    expect(divRows.length).toBe(4);
    expect(fetchCalls.length).toBe(1);
    expect(upsertCalls).toBe(8);
  });

  test("a serve with no events ⇒ the honest no-dividend note, zero writes, ok:true (a no-dividend company is not a failure)", async () => {
    stubMode = { kind: "serve", body: NO_EVENTS_FIXTURE };
    const r = await SUT.fetchDividendHistoryForTicker("XYZ");
    expect(r.ok).toBe(true);
    expect(r.eventsSeen).toBe(0);
    expect(r.eventsWritten).toBe(0);
    expect(r.note).toContain("no declared dividends");
    expect(divRows.length).toBe(0);
  });

  test("the 403 wall (an HTML refuse body) ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    stubMode = { kind: "403" };
    const r = await SUT.fetchDividendHistoryForTicker("RELIANCE");
    expect(r.ok).toBe(false);
    expect(r.eventsWritten).toBe(0);
    expect(r.note).toContain("dividend-history fetch failed");
    expect(divRows.length).toBe(0);
  });

  test("a REJECTING fetch ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    stubMode = { kind: "reject" };
    const r = await SUT.fetchDividendHistoryForTicker("RELIANCE");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("dividend-history fetch failed");
  });
});

describe("sweepDividendHistory — the chunked sweep (fetchOne INJECTED, zero network)", () => {
  test("60 tickers ⇒ 2 chunks of 50, per-ticker results aggregated, the Rule-15 note names every number", async () => {
    const tickers = Array.from({ length: 60 }, (_, i) => `T${String(i).padStart(2, "0")}`);
    const r = await SUT.sweepDividendHistory(tickers, {
      tickerPauseMs: 0,
      chunkPauseMs: 0,
      fetchOne: async (t) => ({ ticker: t, ok: true, eventsSeen: 2, eventsWritten: 2, note: "" }),
    });
    expect(r.ok).toBe(true);
    expect(r.processed).toBe(60);
    expect(r.tickersOk).toBe(60);
    expect(r.eventsWritten).toBe(120);
    expect(r.chunks).toBe(2);
    expect(r.remainingUnswept).toBe(0);
    expect(r.note).toContain("60 ticker(s) swept across 2 chunk(s)");
    expect(r.note).toContain("120 dividend event(s) upserted");
  });

  test("duplicates + case variants collapse (the de-duped clean list); an empty list ⇒ the honest no-tickers note", async () => {
    const seen: string[] = [];
    const r = await SUT.sweepDividendHistory(["AAA", "aaa", "Aaa", " BBB "], {
      tickerPauseMs: 0,
      fetchOne: async (t) => {
        seen.push(t);
        return { ticker: t, ok: true, eventsSeen: 0, eventsWritten: 0, note: "" };
      },
    });
    expect(seen).toEqual(["AAA", "BBB"]);
    expect(r.processed).toBe(2);
    const empty = await SUT.sweepDividendHistory([], { fetchOne: async (t) => ({ ticker: t, ok: true, eventsSeen: 0, eventsWritten: 0, note: "" }) });
    expect(empty.ok).toBe(false);
    expect(empty.note).toBe("no tickers to sweep");
  });

  test("the maxFresh batch cap stops mid-chunk and names what a later run continues from (nothing dropped)", async () => {
    const tickers = Array.from({ length: 57 }, (_, i) => `T${String(i).padStart(2, "0")}`);
    const r = await SUT.sweepDividendHistory(tickers, {
      tickerPauseMs: 0,
      chunkPauseMs: 0,
      maxFresh: 3,
      fetchOne: async (t) => ({ ticker: t, ok: true, eventsSeen: 1, eventsWritten: 1, note: "" }),
    });
    expect(r.processed).toBe(3);
    expect(r.remainingUnswept).toBe(54);
    expect(r.note).toContain("per-run batch cap reached");
    expect(r.note).toContain("54 ticker(s) left for the next run");
  });

  test("per-ticker failures are honest {ok:false} results — the sweep never throws, ok only when ≥1 ticker succeeded", async () => {
    const r = await SUT.sweepDividendHistory(["GOOD", "BAD"], {
      tickerPauseMs: 0,
      fetchOne: async (t) =>
        t === "GOOD"
          ? { ticker: t, ok: true, eventsSeen: 3, eventsWritten: 3, note: "" }
          : { ticker: t, ok: false, eventsSeen: 0, eventsWritten: 0, note: "yahoo refused" },
    });
    expect(r.ok).toBe(true);
    expect(r.tickersOk).toBe(1);
    expect(r.results.find((x) => x.ticker === "BAD")!.ok).toBe(false);
    expect(r.note).toContain("1 failure(s)");
    const allBad = await SUT.sweepDividendHistory(["X"], {
      tickerPauseMs: 0,
      fetchOne: async (t) => ({ ticker: t, ok: false, eventsSeen: 0, eventsWritten: 0, note: "no" }),
    });
    expect(allBad.ok).toBe(false);
  });
});

describe("collectDividendUniverse — the watchlist + holdings + top-mcap scope (offline db)", () => {
  test("watchlist STOCKs first, then holdings' companies, then top-mcap — de-duplicated, upper-cased; a null holding ticker skipped", async () => {
    const r = await SUT.collectDividendUniverse();
    expect(r).toEqual(["RELIANCE", "TCS", "HINDUNILVR", "INFY", "ITC"]);
  });
});
