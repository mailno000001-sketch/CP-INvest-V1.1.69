import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import type { YsCompany } from "../../src/lib/market-data/yahoo-screener";

const TMP = mkdtempSync(join(tmpdir(), "t15-ys-universe-"));
const TEMP_DB_PATH = join(TMP, "custom.db");
copyFileSync(join(import.meta.dir, "..", "..", "db", "schema-template.db"), TEMP_DB_PATH);
const tempDb = new PrismaClient({ datasourceUrl: `file:${TEMP_DB_PATH.replace(/\\/g, "/")}` });
mock.module("@/lib/db", () => ({ db: tempDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: tempDb }));
afterAll(async () => {
  await tempDb.$disconnect().catch(() => {});
  rmSync(TMP, { recursive: true, force: true });
});

const YAHOO_PATH = require.resolve("../../src/lib/market-data/yahoo");
const realYahoo = (await import(YAHOO_PATH + "?iso=yahoo-screener-universe-real-yahoo")) as typeof import("../../src/lib/market-data/yahoo");
mock.module(YAHOO_PATH, () => realYahoo);

const SCREENER_PATH = require.resolve("../../src/lib/market-data/yahoo-screener");
const ys = (await import(SCREENER_PATH + "?iso=yahoo-screener-universe-test")) as typeof import("../../src/lib/market-data/yahoo-screener");

interface RawRow {
  symbol?: string;
  shortName?: string;
  longName?: string;
  regularMarketPrice?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  regularMarketPreviousClose?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  marketCap?: number;
  trailingPE?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  trailingAnnualDividendYield?: number;
  marketState?: string;
  regularMarketTime?: number;
}

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; method: string; body?: Record<string, unknown>; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response | null>) | null = null;

function defaultCrumbFetch(url: string): Response | null {
  if (url.startsWith("https://fc.yahoo.com")) {
    return new Response("", { status: 404, headers: { "Set-Cookie": "A1S=qwe; Path=/; Domain=.yahoo.com" } });
  }
  if (url.includes("query1.finance.yahoo.com/v1/test/getcrumb")) {
    return new Response("testcrumb42", { status: 200 });
  }
  return null;
}

const jsonRes = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

const page = (total: number, quotes: RawRow[]) => ({ finance: { result: [{ total, quotes }] } });

function servePages(pages: Record<number, { total: number; quotes: RawRow[] }>) {
  fetchImpl = async (url, init) => {
    if (!url.includes("/v1/finance/screener")) return null;
    const offset = (JSON.parse(String(init?.body ?? "{}")) as { offset?: number }).offset ?? 0;
    const p = pages[offset] ?? { total: 0, quotes: [] };
    return jsonRes(page(p.total, p.quotes));
  };
}

const screenerPosts = () => fetchCalls.filter((c) => c.url.includes("/v1/finance/screener"));

const G = globalThis as unknown as {
  __ysScreenerStore?: { at: number; companies: YsCompany[]; inFlight: Promise<YsCompany[]> | null };
};
const { db } = await import("../../src/lib/db");
const clearSnapshotRow = async () => {
  try {
    await db.appSetting.deleteMany({ where: { key: "universeSnapshotV1" } });
  } catch {
  }
};
const freshStore = () => {
  G.__ysScreenerStore = { at: 0, companies: [], inFlight: null };

  (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
};

beforeEach(async () => {
  await clearSnapshotRow();
  fetchCalls.length = 0;
  fetchImpl = null;
  freshStore();
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    fetchCalls.push({
      url: u,
      method: init?.method ?? "GET",
      body: init?.body != null ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
      init,
    });
    if (fetchImpl) {
      const res = await fetchImpl(u, init);
      if (res) return res;
    }
    const crumb = defaultCrumbFetch(u);
    if (crumb) return crumb;
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});

afterEach(async () => {
  await clearSnapshotRow();
  globalThis.fetch = realFetch;
  fetchImpl = null;
  freshStore();
});

const relianceRow: RawRow = {
  symbol: "RELIANCE.NS",
  shortName: "RELIANCE",
  longName: "Reliance Industries Limited",
  regularMarketPrice: 1477.25,
  regularMarketChange: 5.1,
  regularMarketChangePercent: 0.35,
  regularMarketPreviousClose: 1472.15,
  regularMarketDayHigh: 1481,
  regularMarketDayLow: 1465.55,
  regularMarketVolume: 8_123_456,
  marketCap: 19_935_000_000_000,
  trailingPE: 24.5,
  fiftyTwoWeekHigh: 1608.8,
  fiftyTwoWeekLow: 1115.55,
  trailingAnnualDividendYield: 0.0035,
  marketState: "REGULAR",
  regularMarketTime: 1_750_000_000,
};

const crumbOf = (u: string) => /[?&]crumb=([^&]+)/.exec(u)?.[1] ?? "";

describe("fetchYahooScreenerUniverse — happy path (single page)", () => {
  test("one page: request contract + full YsCompany field mapping", async () => {
    servePages({
      0: { total: 2, quotes: [relianceRow, { symbol: "HARCR.BO", shortName: "HARCR" }] },
    });

    const out = await ys.fetchYahooScreenerUniverse();
    expect(out).toHaveLength(2);

    const r = out[0];
    expect(r.base).toBe("RELIANCE");
    expect(r.symbol).toBe("RELIANCE.NS");
    expect(r.name).toBe("Reliance Industries Limited");
    expect(r.exchange).toBe("NSE");
    expect(r.sme).toBe(false);
    expect(r.price).toBe(1477.25);
    expect(r.change).toBe(5.1);
    expect(r.changePct).toBe(0.35);
    expect(r.prevClose).toBe(1472.15);
    expect(r.dayHigh).toBe(1481);
    expect(r.dayLow).toBe(1465.55);
    expect(r.volume).toBe(8_123_456);
    expect(r.marketCapCr).toBe(1_993_500);
    expect(r.pe).toBe(24.5);
    expect(r.week52High).toBe(1608.8);
    expect(r.week52Low).toBe(1115.55);
    expect(r.divYieldPct).toBeCloseTo(0.35, 6);
    expect(r.marketState).toBe("REGULAR");
    expect(r.time).toBe("2025-06-15T15:06:40.000Z");

    const h = out[1];
    expect(h.symbol).toBe("HARCR.BO");
    expect(h.base).toBe("HARCR");
    expect(h.name).toBe("HARCR");
    expect(h.exchange).toBe("BSE");
    expect(h.price).toBeNull();
    expect(h.marketCapCr).toBeNull();
    expect(r.pe).toBe(24.5);

    const posts = screenerPosts();
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.url.startsWith("https://query2.finance.yahoo.com/v1/finance/screener?crumb=")).toBe(true);
    expect(p.url).toContain("lang=en-IN&region=IN");
    expect(p.method).toBe("POST");
    expect(p.body).toEqual({
      size: 250,
      offset: 0,
      sortField: "intradaymarketcap",
      sortAsc: false,
      quoteType: "EQUITY",
      query: { operator: "or", operands: [{ operator: "eq", operands: ["region", "in"] }] },
      parse: true,
    });

    const headers = new Headers(p.init?.headers);
    expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    expect(headers.get("Referer")).toBe("https://finance.yahoo.com/");
    expect(headers.get("Origin")).toBe("https://finance.yahoo.com");
  });

  test("name ladder: longName beats shortName beats the bare base symbol", async () => {
    servePages({
      0: {
        total: 3,
        quotes: [
          { symbol: "AAA.NS", shortName: "S-A", longName: "L-A" },
          { symbol: "BBB.NS", shortName: "  S-B  " },
          { symbol: "CCC.NS" },
        ],
      },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out.map((c) => [c.base, c.name])).toEqual([
      ["AAA", "L-A"],
      ["BBB", "S-B"],
      ["CCC", "CCC"],
    ]);
  });
});

describe("fetchYahooScreenerUniverse — dual-listing collapse (key = BASE symbol)", () => {
  test(".NS on page 1 + .BO on page 2 → ONE entry, the NSE mainboard row survives", async () => {
    servePages({
      0: { total: 251, quotes: [{ symbol: "RELIANCE.NS", longName: "Reliance Industries", marketCap: 100 * 1e7 }] },
      250: { total: 251, quotes: [{ symbol: "RELIANCE.BO", longName: "Reliance Industries", marketCap: 99 * 1e7 }] },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out).toHaveLength(1);
    expect(out[0].symbol).toBe("RELIANCE.NS");
    expect(out[0].marketCapCr).toBe(100);
    expect(screenerPosts()).toHaveLength(2);
  });

  test(".BO on page 1 + .NS on page 2 → the later NSE row REPLACES (rank preference)", async () => {
    servePages({
      0: { total: 251, quotes: [{ symbol: "TCS.BO", longName: "Tata Consultancy", marketCap: 1200 * 1e7 }] },
      250: { total: 251, quotes: [{ symbol: "TCS.NS", longName: "Tata Consultancy", marketCap: 1199 * 1e7 }] },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out).toHaveLength(1);
    expect(out[0].symbol).toBe("TCS.NS");
    expect(out[0].marketCapCr).toBe(1199);
  });

  test("the -SM suffix is PART of the collapse key: an SME row and a mainboard row of one company stay TWO entries; SME-vs-SME never clobbers", async () => {
    servePages({
      0: {
        total: 251,
        quotes: [
          { symbol: "VEEKAYEM-SM.NS", longName: "Veekayem Fashion", marketCap: 3 * 1e7 },
        ],
      },
      250: {
        total: 251,
        quotes: [
          { symbol: "VEEKAYEM.BO", longName: "Veekayem Fashion", marketCap: 5 * 1e7 },
          { symbol: "VEEKAYEM-SM.BO", longName: "Veekayem Fashion", marketCap: 3 * 1e7 },
        ],
      },
    });
    const out = await ys.fetchYahooScreenerUniverse();

    expect(out.map((c) => c.base).sort()).toEqual(["VEEKAYEM", "VEEKAYEM-SM"]);
    const sme = out.find((c) => c.base === "VEEKAYEM-SM")!;
    expect(sme.symbol).toBe("VEEKAYEM-SM.NS");
    expect(sme.sme).toBe(true);
    expect(out.find((c) => c.base === "VEEKAYEM")!.sme).toBe(false);
  });

  test("SUSPECTED src inconsistency: within the FIRST page the collapse is last-write-wins — rank() is NOT consulted", async () => {

    servePages({
      0: {
        total: 2,
        quotes: [
          { symbol: "RELIANCE.NS", longName: "Reliance Industries", marketCap: 100 * 1e7 },
          { symbol: "RELIANCE.BO", longName: "Reliance Industries", marketCap: 99 * 1e7 },
        ],
      },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out).toHaveLength(1);
    expect(out[0].symbol).toBe("RELIANCE.BO");
  });
});

describe("fetchYahooScreenerUniverse — row filtering and honest nulls", () => {
  test("non-NSE/BSE symbols and empty bases are dropped; junk numerics stay honest nulls", async () => {
    servePages({
      0: {
        total: 7,
        quotes: [
          { symbol: "RELIANCE.NS", longName: "Reliance Industries" },
          { symbol: "AAPL", longName: "Apple Inc." },
          { symbol: "RELIANCE.L", longName: "Reliance PLC London" },
          { symbol: ".NS", longName: "Empty base" },
          { symbol: "JUNK.NS", longName: "Junky", marketCap: Number.NaN, regularMarketPrice: Number.POSITIVE_INFINITY },
          { symbol: "STR.NS", longName: "String Numbers", marketCap: "123" as unknown as number, regularMarketTime: "yesterday" as unknown as number },
          { symbol: "773GJSDL29.BO", longName: "Some SDL thing" },
        ],
      },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out.map((c) => c.symbol)).toEqual(["RELIANCE.NS", "JUNK.NS", "STR.NS", "773GJSDL29.BO"]);
    const junk = out[1];
    expect(junk.marketCapCr).toBeNull();
    expect(junk.price).toBeNull();
    const str = out[2];
    expect(str.marketCapCr).toBeNull();
    expect(str.time).toBeNull();
    expect(out[3].base).toBe("773GJSDL29");
  });

  test("total = 0 still parses the served rows and fans out NO extra pages", async () => {
    servePages({ 0: { total: 0, quotes: [{ symbol: "ONLY.NS", longName: "Only Row" }] } });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out.map((c) => c.base)).toEqual(["ONLY"]);
    expect(screenerPosts()).toHaveLength(1);
  });
});

describe("fetchYahooScreenerUniverse — pagination, tolerance, sort", () => {
  test("total 501 → page POSTs at offsets 0/250/500; result sorted mcap-desc, null mcap last", async () => {
    servePages({
      0: {
        total: 501,
        quotes: [
          { symbol: "BIG.NS", longName: "Big", marketCap: 100 * 1e7 },
          { symbol: "MID.BO", longName: "Mid", marketCap: 50 * 1e7 },
        ],
      },
      250: {
        total: 501,
        quotes: [
          { symbol: "MID2.NS", longName: "Mid Two", marketCap: 75 * 1e7 },
          { symbol: "BIG.BO", longName: "Big", marketCap: 99 * 1e7 },
        ],
      },
      500: { total: 501, quotes: [{ symbol: "NULLMCAP.NS", longName: "No Cap" }] },
    });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(screenerPosts().map((p) => (p.body?.offset as number))).toEqual([0, 250, 500]);
    expect(out.map((c) => c.base)).toEqual(["BIG", "MID2", "MID", "NULLMCAP"]);
    expect(out[0].symbol).toBe("BIG.NS");
    expect(out[3].marketCapCr).toBeNull();
  });

  test("a FAILED later page is tolerated — the pages that succeeded still ship", async () => {
    fetchImpl = async (url) => {
      if (!url.includes("/v1/finance/screener")) return null;
      const posts = screenerPosts().length;
      if (posts > 1) return new Response("boom", { status: 500 });
      return jsonRes(page(251, [{ symbol: "P1.NS", longName: "Page One", marketCap: 10 * 1e7 }]));
    };
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out.map((c) => c.base)).toEqual(["P1"]);
  });

  test("offset fan-out is capped at total 12,000 (48 POSTs for total 12,050)", async () => {
    servePages({ 0: { total: 12_050, quotes: [] } });
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out).toEqual([]);

    expect(screenerPosts()).toHaveLength(48);
  });
});

describe("fetchYahooScreenerUniverse — failure, cache and rotation", () => {
  test("network failure on the FIRST page with no cached snapshot → honest rejection (upstream catches)", async () => {

    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    await expect(ys.fetchYahooScreenerUniverse()).rejects.toThrow(/connection refused/);
  });

  test("v1.1.54 fallback: Yahoo unreachable + nothing in memory → the persisted DB snapshot is served, marked stale via universeCaptureAt", async () => {
    const at = Date.now() - 2 * 3600_000;
    const seeded: YsCompany[] = [
      {
        base: "RELIANCE",
        symbol: "RELIANCE.NS",
        name: "Reliance Industries Limited",
        exchange: "NSE",
        sme: false,
        price: 1477.25,
        change: 5.1,
        changePct: 0.35,
        prevClose: 1472.15,
        dayHigh: 1481,
        dayLow: 1465.55,
        volume: 8_123_456,
        marketCapCr: 1_993_500,
        pe: 24.5,
        week52High: 1608.8,
        week52Low: 1115.55,
        divYieldPct: 0.35,
        marketState: "REGULAR",
        time: null,
      },
    ];
    await db.appSetting.upsert({
      where: { key: "universeSnapshotV1" },
      update: { value: JSON.stringify({ at, companies: seeded }) },
      create: { key: "universeSnapshotV1", value: JSON.stringify({ at, companies: seeded }) },
    });
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    const served = await ys.fetchYahooScreenerUniverse();
    expect(served).toHaveLength(1);
    expect(served[0]?.base).toBe("RELIANCE");
    expect(ys.universeCaptureAt()).toBe(at);
  });

  test("HTTP 500 on the first page → rejection (fresh store)", async () => {
    fetchImpl = async (url) => {
      if (!url.includes("/v1/finance/screener")) return null;
      return new Response("server error", { status: 500 });
    };
    await expect(ys.fetchYahooScreenerUniverse()).rejects.toThrow(/screener page HTTP 500/);
  });

  test("200 with a finance.error body → rejection carries the API's description", async () => {
    fetchImpl = async (url) => {
      if (!url.includes("/v1/finance/screener")) return null;
      return jsonRes({ finance: { error: { code: "Bad Request", description: "Invalid Crumb" } } });
    };
    await expect(ys.fetchYahooScreenerUniverse()).rejects.toThrow(/Invalid Crumb/);
  });

  test("200 with NO finance.result → rejection names the empty result", async () => {
    fetchImpl = async (url) => {
      if (!url.includes("/v1/finance/screener")) return null;
      return jsonRes({});
    };
    await expect(ys.fetchYahooScreenerUniverse()).rejects.toThrow(/screener empty result/);
  });

  test("well-formed but EMPTY response (total 0, no quotes) → [] — no throw", async () => {
    servePages({ 0: { total: 0, quotes: [] } });
    expect(await ys.fetchYahooScreenerUniverse()).toEqual([]);
  });

  test("stale-serve: an EXPIRED snapshot survives a later hard failure", async () => {

    servePages({ 0: { total: 1, quotes: [{ symbol: "RELIANCE.NS", longName: "Reliance Industries", marketCap: 100 * 1e7 }] } });
    const first = await ys.fetchYahooScreenerUniverse();
    expect(first.map((c) => c.base)).toEqual(["RELIANCE"]);

    fetchImpl = async (url) => {
      if (!url.includes("/v1/finance/screener")) return null;
      throw new Error("fetch failed: connection refused");
    };
    const realNow = Date.now;
    const fakeNow = realNow() + 25 * 3600_000;
    Date.now = () => fakeNow;
    try {
      const stale = await ys.fetchYahooScreenerUniverse();
      expect(stale.map((c) => c.base)).toEqual(["RELIANCE"]);
    } finally {
      Date.now = realNow;
    }
  });

  test("24 h store cache: an immediate second call serves the snapshot with ZERO new POSTs", async () => {
    servePages({ 0: { total: 1, quotes: [{ symbol: "ONE.NS", longName: "One" }] } });
    await ys.fetchYahooScreenerUniverse();
    const postsAfterFirst = screenerPosts().length;
    const again = await ys.fetchYahooScreenerUniverse();
    expect(screenerPosts().length).toBe(postsAfterFirst);
    expect(again.map((c) => c.base)).toEqual(["ONE"]);
  });

  test("force = true refetches even inside the TTL window", async () => {
    servePages({ 0: { total: 1, quotes: [{ symbol: "ONE.NS", longName: "One" }] } });
    await ys.fetchYahooScreenerUniverse();
    await ys.fetchYahooScreenerUniverse(true);
    expect(screenerPosts()).toHaveLength(2);
  });

  test("in-flight guard: two concurrent callers share ONE fetch run", async () => {
    servePages({ 0: { total: 1, quotes: [{ symbol: "ONE.NS", longName: "One" }] } });
    const p1 = ys.fetchYahooScreenerUniverse();
    const p2 = ys.fetchYahooScreenerUniverse();
    const [a, b] = await Promise.all([p1, p2]);
    expect(a).toBe(b);
    expect(screenerPosts()).toHaveLength(1);
  });

  test("401 on the first POST → crumb refresh → the retried POST succeeds with a ROTATED crumb", async () => {
    let screenerCalls = 0;
    let getcrumbCalls = 0;
    fetchImpl = async (url) => {
      if (url.includes("getcrumb")) {
        getcrumbCalls++;
        return new Response(getcrumbCalls === 1 ? "crumb-a" : "crumb-b", { status: 200 });
      }
      if (url.includes("/v1/finance/screener")) {
        screenerCalls++;
        if (screenerCalls === 1) return new Response("no crumb", { status: 401 });
        return jsonRes(page(1, [{ symbol: "RELIANCE.NS", longName: "Reliance Industries", marketCap: 100 * 1e7 }]));
      }
      return null;
    };
    const out = await ys.fetchYahooScreenerUniverse();
    expect(out.map((c) => c.base)).toEqual(["RELIANCE"]);
    const posts = screenerPosts();
    expect(posts).toHaveLength(2);
    expect(crumbOf(posts[0].url)).toBeTruthy();
    expect(crumbOf(posts[1].url)).toBeTruthy();
    expect(crumbOf(posts[1].url)).not.toBe(crumbOf(posts[0].url));
  });
});
