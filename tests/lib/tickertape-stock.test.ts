import { afterEach, beforeEach, describe, expect, test } from "bun:test";

const TT_PATH = require.resolve("../../src/lib/market-data/tickertape");

async function freshTT(tag: string): Promise<typeof import("../../src/lib/market-data/tickertape")> {
  return (await import(TT_PATH + "?iso=tickertape-stock-" + tag)) as typeof import("../../src/lib/market-data/tickertape");
}

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string) => Promise<Response>) | null = null;

const jsonRes = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

const okData = (data: unknown) => jsonRes({ success: true, data });

beforeEach(() => {
  fetchCalls.length = 0;
  fetchImpl = null;
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    fetchCalls.push({ url: u, init });
    if (fetchImpl) return fetchImpl(u);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

describe("fetchTickertapeUniverse — the NSE+BSE directory", () => {
  test("rows map to TTSecurity: ticker trimmed+upper-cased, sid dedupe, etf typing, honest nulls", async () => {
    fetchImpl = async (url) => {
      expect(url).toBe("https://api.tickertape.in/stocks/list?ex=nse");
      return okData([
        { sid: "RELI", name: "Reliance Industries", ticker: "reliance", type: "stock", slug: "reliance-industries", isin: "INE002A01018" },
        { sid: "NIFTYBEES", name: "Nippon India ETF Nifty BeES", ticker: "NIFTYBEES", type: "etf", slug: "niftybees", isin: "INF204KA12Z1" },
        { sid: "TCS", name: "Tata Consultancy Services", ticker: "  tcs  " },
        { sid: "", ticker: "NOSID", name: "No Sid Co" },
        { ticker: "NOTICKER", name: "No Ticker Co" },
        { sid: "RELI", ticker: "RELIANCE2", name: "Duplicate sid" },
        { sid: "NONAME", ticker: "NONAME" },
        { sid: "EMPTYNAME", ticker: "EMPTYNAME", name: "" },
        { sid: "WEIRDTYPE", ticker: "WEIRDTYPE", type: "ETF" },
        { sid: "NOISIN", ticker: "NOISIN", isin: "" },
      ]);
    };
    const tt = await freshTT("universe-happy");
    const out = await tt.fetchTickertapeUniverse();

    expect(out).toHaveLength(7);
    expect(out[0]).toEqual({
      sid: "RELI",
      name: "Reliance Industries",
      ticker: "RELIANCE",
      type: "stock",
      slug: "reliance-industries",
      isin: "INE002A01018",
    });
    expect(out[1]).toEqual({
      sid: "NIFTYBEES",
      name: "Nippon India ETF Nifty BeES",
      ticker: "NIFTYBEES",
      type: "etf",
      slug: "niftybees",
      isin: "INF204KA12Z1",
    });
    expect(out[2].ticker).toBe("TCS");
    expect(out[3]).toEqual({ sid: "NONAME", name: "NONAME", ticker: "NONAME", type: "stock", slug: "", isin: null });
    expect(out[4]).toEqual({ sid: "EMPTYNAME", name: "", ticker: "EMPTYNAME", type: "stock", slug: "", isin: null });
    expect(out[5].type).toBe("stock");
    expect(out[6].isin).toBeNull();

    const headers = new Headers(fetchCalls[0].init?.headers);
    expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    expect(headers.get("Accept")).toBe("application/json");
  });

  test("well-formed but EMPTY directory (data: []) → [] — no throw", async () => {
    fetchImpl = async () => okData([]);
    const tt = await freshTT("universe-empty");
    expect(await tt.fetchTickertapeUniverse()).toEqual([]);
  });

  test("12 h cache: immediate second call fetches nothing; after 13 h it refetches", async () => {
    let serveFirst = true;
    fetchImpl = async () =>
      okData(serveFirst
        ? [{ sid: "RELI", name: "Reliance Industries", ticker: "RELIANCE", type: "stock", slug: "r", isin: null }]
        : [{ sid: "TCS", name: "Tata Consultancy", ticker: "TCS", type: "stock", slug: "t", isin: null }]);
    const tt = await freshTT("universe-cache");

    const first = await tt.fetchTickertapeUniverse();
    expect(first.map((s) => s.sid)).toEqual(["RELI"]);
    const cached = await tt.fetchTickertapeUniverse();
    expect(fetchCalls).toHaveLength(1);
    expect(cached).toBe(first);

    serveFirst = false;
    const realNow = Date.now;
    const fakeNow = realNow() + 13 * 3600_000;
    Date.now = () => fakeNow;
    try {
      const refreshed = await tt.fetchTickertapeUniverse();
      expect(fetchCalls).toHaveLength(2);
      expect(refreshed.map((s) => s.sid)).toEqual(["TCS"]);
    } finally {
      Date.now = realNow;
    }
  });

  test("HTTP 500 → REJECTS (no internal catch — universe.ts catches upstream)", async () => {
    fetchImpl = async () => new Response("server error", { status: 500 });
    const tt = await freshTT("universe-http500");
    await expect(tt.fetchTickertapeUniverse()).rejects.toThrow(/tickertape HTTP 500/);
  });

  test("success:false envelope → REJECTS with the API's error string", async () => {
    fetchImpl = async () => jsonRes({ success: false, error: "quota exceeded" });
    const tt = await freshTT("universe-success-false");
    await expect(tt.fetchTickertapeUniverse()).rejects.toThrow(/tickertape error: quota exceeded/);
  });

  test("garbage data (non-array / null) → REJECTS honestly (never a fake [])", async () => {
    fetchImpl = async () => okData({ not: "an array" });
    const ttA = await freshTT("universe-garbage-a");
    await expect(ttA.fetchTickertapeUniverse()).rejects.toThrow();

    fetchImpl = async () => okData(null);
    const ttB = await freshTT("universe-garbage-b");
    await expect(ttB.fetchTickertapeUniverse()).rejects.toThrow();
  });
});

describe("fetchTickertapeQuotes — chunked live quotes", () => {
  test("quotes map with computed changePct; close ≤ 0 or missing legs → null; sid-less rows skipped", async () => {
    fetchImpl = async (url) => {
      expect(url).toBe("https://api.tickertape.in/stocks/quotes?sids=RELI,TCS,INFY,HDFC,BARE");
      return okData([
        { sid: "RELI", price: 1477.25, close: 1472.15, change: 5.1, high: 1481, low: 1465.55, volume: 8123456, date: "2026-09-25T10:15:00+05:30" },
        { sid: "TCS", price: 105, close: 100, change: 5, high: 106, low: 99, volume: 1000, date: "2026-09-25T10:15:00+05:30" },
        { sid: "INFY", price: 1500, close: 0 },
        { sid: "HDFC", price: null, close: 800 },
        { sid: "", price: 1 },
        { sid: "BARE" },
      ]);
    };
    const tt = await freshTT("quotes-happy");
    const quotes = await tt.fetchTickertapeQuotes(["RELI", "TCS", "INFY", "HDFC", "BARE"]);

    expect(quotes.size).toBe(5);
    const reli = quotes.get("RELI")!;

    expect({ ...reli, changePct: null }).toEqual({
      sid: "RELI",
      price: 1477.25,
      close: 1472.15,
      change: 5.1,
      changePct: null,
      high: 1481,
      low: 1465.55,
      volume: 8123456,
      date: "2026-09-25T10:15:00+05:30",
    });
    expect(reli.changePct).toBeCloseTo(0.346432, 5);
    expect(quotes.get("TCS")!.changePct).toBeCloseTo(5, 6);
    expect(quotes.get("INFY")!.changePct).toBeNull();
    expect(quotes.get("HDFC")!.price).toBeNull();
    expect(quotes.get("HDFC")!.changePct).toBeNull();
    expect(quotes.get("BARE")).toEqual({
      sid: "BARE",
      price: null,
      close: null,
      change: null,
      changePct: null,
      high: null,
      low: null,
      volume: null,
      date: null,
    });
  });

  test("205 sids → TWO requests of 200 + 5 (the batching that paces the API)", async () => {
    fetchImpl = async () => okData([]);
    const tt = await freshTT("quotes-chunk");
    const sids = Array.from({ length: 205 }, (_, i) => `S${i}`);
    await tt.fetchTickertapeQuotes(sids);
    expect(fetchCalls.map((c) => c.url)).toEqual([
      `https://api.tickertape.in/stocks/quotes?sids=${sids.slice(0, 200).join(",")}`,
      `https://api.tickertape.in/stocks/quotes?sids=${sids.slice(200).join(",")}`,
    ]);
  });

  test("a failed batch (HTTP 500) and a success:false batch are skipped — the rest still ship, no throw", async () => {
    fetchImpl = async (url) => {
      if (url.includes("S400")) return new Response("server error", { status: 500 });
      if (url.includes("S200")) return jsonRes({ success: false, error: "rate limited" });
      return okData([{ sid: "S0", price: 10, close: 10 }]);
    };
    const tt = await freshTT("quotes-batch-fail");
    const sids = Array.from({ length: 450 }, (_, i) => `S${i}`);
    const quotes = await tt.fetchTickertapeQuotes(sids);
    expect(quotes.size).toBe(1);
    expect(quotes.get("S0")!.price).toBe(10);
    expect(quotes.has("S200")).toBe(false);
    expect(quotes.has("S400")).toBe(false);
    expect(fetchCalls).toHaveLength(3);
  });

  test("empty sid list → NO requests, empty map", async () => {
    const tt = await freshTT("quotes-empty");
    const quotes = await tt.fetchTickertapeQuotes([]);
    expect(quotes.size).toBe(0);
    expect(fetchCalls).toHaveLength(0);
  });

  test("data:null for a batch → no entries, no throw (nullish-coalesced to [])", async () => {
    fetchImpl = async () => okData(null);
    const tt = await freshTT("quotes-null-data");
    const quotes = await tt.fetchTickertapeQuotes(["RELI"]);
    expect(quotes.size).toBe(0);
    expect(fetchCalls).toHaveLength(1);
  });
});

describe("searchTickertape — search with sector + exchange", () => {
  test("hits map from stock.info; ticker upper-cased; missing legs honest null; info-less results skipped", async () => {
    fetchImpl = async (url) => {
      expect(url).toBe("https://api.tickertape.in/stocks/search?text=reliance%20ind");
      return okData({
        searchResults: [
          {
            sid: "RELI",
            stock: { info: { name: "Reliance Industries", sector: "Oil & Gas", ticker: "reliance", exchange: "NSE", description: "India's largest private sector company." } },
          },
          { sid: "NOINFO" },
          { sid: "BEES", stock: { info: { name: "Nifty BeES", ticker: "NIFTYBEES" } } },
        ],
      });
    };
    const tt = await freshTT("search-happy");
    const hits = await tt.searchTickertape("  reliance ind  ");
    expect(hits).toEqual([
      {
        sid: "RELI",
        ticker: "RELIANCE",
        name: "Reliance Industries",
        sector: "Oil & Gas",
        exchange: "NSE",
        description: "India's largest private sector company.",
      },
      { sid: "BEES", ticker: "NIFTYBEES", name: "Nifty BeES", sector: null, exchange: null, description: null },
    ]);
  });

  test("whitespace-only query → [] with ZERO requests", async () => {
    const tt = await freshTT("search-blank");
    expect(await tt.searchTickertape("   ")).toEqual([]);
    expect(fetchCalls).toHaveLength(0);
  });

  test("HTTP failure → [] (never a throw)", async () => {
    fetchImpl = async () => new Response("server error", { status: 500 });
    const tt = await freshTT("search-http500");
    expect(await tt.searchTickertape("reliance")).toEqual([]);
  });

  test("absent searchResults (data: {}) → []", async () => {
    fetchImpl = async () => okData({});
    const tt = await freshTT("search-no-results");
    expect(await tt.searchTickertape("reliance")).toEqual([]);
  });
});
