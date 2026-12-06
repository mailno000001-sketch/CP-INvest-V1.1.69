import { beforeEach, describe, expect, mock, test } from "bun:test";

interface Tier3Call {
  ticker: string;
  exchange: "NSE" | "BSE";
}
const googleCalls: Tier3Call[] = [];

let _yahooAsked: string[] = [];

let yahooRows: Array<Record<string, unknown>> = [];

let tvRows: Array<Record<string, unknown>> = [];
let googleNext: Record<string, unknown> | null = null;

const realYahoo = await import("../../src/lib/market-data/yahoo");

mock.module("@/lib/market-data/yahoo", () => ({
  ...realYahoo,
  getQuotes: async (symbols: string[]) => {
    _yahooAsked = symbols;
    return yahooRows.map((r) => ({ ...r }));
  },
}));

mock.module(require.resolve("@/lib/market-data/yahoo"), () => ({
  ...realYahoo,
  getQuotes: async (symbols: string[]) => {
    _yahooAsked = symbols;
    return yahooRows.map((r) => ({ ...r }));
  },
}));

mock.module("@/lib/market-data/tradingview", () => ({
  tradingViewQuotes: async () => tvRows.map((r) => ({ ...r })),
  tradingViewBestByTicker: (quotes: Array<Record<string, unknown>>) => {
    const best = new Map<string, Record<string, unknown>>();
    for (const q of quotes) {
      const cur = best.get(String(q.ticker));

      if (!cur || (cur.price == null && q.price != null)) best.set(String(q.ticker), q);
    }
    return best;
  },
}));
mock.module(require.resolve("@/lib/market-data/tradingview"), () => ({
  tradingViewQuotes: async () => tvRows.map((r) => ({ ...r })),
  tradingViewBestByTicker: (quotes: Array<Record<string, unknown>>) => {
    const best = new Map<string, Record<string, unknown>>();
    for (const q of quotes) {
      const cur = best.get(String(q.ticker));
      if (!cur || (cur.price == null && q.price != null)) best.set(String(q.ticker), q);
    }
    return best;
  },
}));

mock.module("@/lib/market-data/google-finance", () => ({
  googleFinanceQuote: async (ticker: string, exchange: "NSE" | "BSE" = "NSE") => {
    googleCalls.push({ ticker, exchange });
    return googleNext ? { ...googleNext } : null;
  },
}));
mock.module(require.resolve("@/lib/market-data/google-finance"), () => ({
  googleFinanceQuote: async (ticker: string, exchange: "NSE" | "BSE" = "NSE") => {
    googleCalls.push({ ticker, exchange });
    return googleNext ? { ...googleNext } : null;
  },
}));

const { getQuotesReliable, resetGfNetworkMemoForTests } = (await import(
  require.resolve("../../src/lib/market-data/quote-fallback") + "?iso=quote-fallback-test"
)) as typeof import("../../src/lib/market-data/quote-fallback");

const yq = (symbol: string, price: number): Record<string, unknown> => ({
  symbol,
  ticker: symbol.replace(/\.(NS|BO)$/i, ""),
  exchange: "NSE",
  name: symbol,
  price,
  prevClose: price,
  change: 0,
  changePct: 0,
  dayHigh: null,
  dayLow: null,
  volume: 1000,
  marketCapCr: 100_000,
  trailingPE: 20,
  dividendYieldPct: null,
  week52High: price * 1.2,
  week52Low: price * 0.8,
  currency: "INR",
  marketState: "REGULAR",
  lastUpdated: new Date().toISOString(),
  sourceTier: "yahoo",
});

const tvq = (ticker: string, price: number): Record<string, unknown> => ({
  symbol: `${ticker}.NS`,
  ticker,
  exchange: "NSE",
  name: ticker,
  price,
  prevClose: price,
  change: 0,
  changePct: 0,
  dayHigh: null,
  dayLow: null,
  volume: 2000,
  marketCapCr: 90_000,
  trailingPE: null,
  dividendYieldPct: null,
  week52High: null,
  week52Low: null,
  currency: "INR",
  marketState: null,
  lastUpdated: new Date().toISOString(),
});

beforeEach(() => {
  googleCalls.length = 0;
  _yahooAsked = [];
  yahooRows = [];
  tvRows = [];
  googleNext = null;

  resetGfNetworkMemoForTests();
});

describe("getQuotesReliable — tier semantics", () => {
  test("tier 1 serves everything → tiers 2/3 never run (early exit)", async () => {
    yahooRows = [yq("RELIANCE.NS", 100), yq("TCS.NS", 200)];
    const out = await getQuotesReliable(["RELIANCE.NS", "TCS.NS"]);
    expect(out).toHaveLength(2);
    expect(out.every((q) => q.sourceTier === "yahoo")).toBe(true);
    expect(tvRows.length).toBe(0);
    expect(googleCalls).toHaveLength(0);
  });

  test("tier 2 fills ONLY the still-missing symbol — the Yahoo-served row is never overwritten", async () => {
    yahooRows = [yq("RELIANCE.NS", 100)];
    tvRows = [tvq("RELIANCE", 555), tvq("TCS", 200)];
    const out = await getQuotesReliable(["RELIANCE.NS", "TCS.NS"]);
    expect(out).toHaveLength(2);
    const ril = out.find((q) => q.symbol === "RELIANCE.NS")!;
    const tcs = out.find((q) => q.symbol === "TCS.NS")!;

    expect(ril.price).toBe(100);
    expect(ril.sourceTier).toBe("yahoo");
    expect(tcs.price).toBe(200);
    expect(tcs.sourceTier).toBe("tradingview");
    expect(googleCalls).toHaveLength(0);
  });

  test("v4.15.1: a .BO (BSE) symbol reaching tier 3 is probed on Google's BSE page", async () => {

    yahooRows = [];
    tvRows = [];
    googleNext = {
      ticker: "XYZ",
      exchange: "BSE",
      price: 42.5,
      prevClose: 41,
      week52High: 60,
      week52Low: 30,
      fetchedAt: new Date().toISOString(),
    };
    const out = await getQuotesReliable(["XYZ.BO"]);
    expect(out).toHaveLength(1);
    expect(out[0].price).toBe(42.5);
    expect(out[0].sourceTier).toBe("google-finance");
    expect(googleCalls).toHaveLength(1);
    expect(googleCalls[0]).toEqual({ ticker: "XYZ", exchange: "BSE" });
  });

  test("an .NS symbol reaching tier 3 still probes the NSE page", async () => {
    yahooRows = [];
    tvRows = [];
    googleNext = {
      ticker: "ABC",
      exchange: "NSE",
      price: 10,
      prevClose: 9.5,
      week52High: 12,
      week52Low: 8,
      fetchedAt: new Date().toISOString(),
    };
    const out = await getQuotesReliable(["ABC.NS"]);
    expect(out[0].sourceTier).toBe("google-finance");
    expect(googleCalls[0]?.exchange).toBe("NSE");
  });

  test("a ₹0/null-price Google row is NOT applied (junk never wins)", async () => {
    yahooRows = [];
    tvRows = [];
    googleNext = {
      ticker: "JUNK",
      exchange: "NSE",
      price: 0,
      prevClose: null,
      week52High: null,
      week52Low: null,
      fetchedAt: new Date().toISOString(),
    };
    const out = await getQuotesReliable(["JUNK.NS"]);
    expect(out).toHaveLength(0);
  });

  test("v4.16.6 NO CAP: EVERY still-missing symbol is probed (the old 12-symbol tier-3 cap is gone)", async () => {

    yahooRows = [];
    tvRows = [];
    googleNext = {
      ticker: "FILL",
      exchange: "NSE",
      price: 10,
      prevClose: 9.5,
      week52High: 12,
      week52Low: 8,
      fetchedAt: new Date().toISOString(),
    };
    const symbols = Array.from({ length: 15 }, (_, i) => `S${i}.NS`);
    const out = await getQuotesReliable(symbols);
    expect(googleCalls).toHaveLength(15);
    expect(out).toHaveLength(15);
    expect(out.every((q) => q.sourceTier === "google-finance")).toBe(true);
  });
});
