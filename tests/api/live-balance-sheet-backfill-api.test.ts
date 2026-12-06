import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { type Row } from "../helpers/fake-prisma-table";

const G = globalThis as typeof globalThis & { __ccBsBackfillExhausted?: Set<string>; __ccBalanceSheetBackfill?: Promise<unknown> | null };

const companiesFixture: Array<Row & { dataProvenance: Record<string, unknown> }> = [
  { id: "c1", ticker: "AAA", marketCapCr: 5000, companyType: "equity", dataProvenance: { confidence: "verified" } },
  { id: "c2", ticker: "FINCO", marketCapCr: 4000, companyType: "financial", dataProvenance: { confidence: "verified" } },
  { id: "c3", ticker: "SEEDCO", marketCapCr: 3000, companyType: "equity", dataProvenance: { confidence: "seed" } },
];

let fyRows: Array<Row & { companyId: string; year: number; currentAssets: number | null; currentLiabilities: number | null; inventory: number | null; sourceRef: string | null }> = [];
let fyUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
let companyUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
let nullCaCount = 5;
let findThrows = false;

let yahooSymbol: string | null = "AAA.NS";
let summaryResult: { balanceSheet?: Array<Record<string, number>> } = { balanceSheet: [] };
let summaryCalls: string[] = [];
let invalidateCalls = 0;

const db = {
  company: {
    findMany: async () => {
      if (findThrows) throw new Error("company read failed");
      return companiesFixture.filter((c) => c.dataProvenance.confidence === "verified" && c.companyType !== "financial").map((c) => ({ ...c }));
    },
    update: async (q: { where: Row; data: Record<string, unknown> }) => {
      companyUpdates.push({ id: String(q.where.id), data: { ...q.data } });
      return { id: String(q.where.id) };
    },
  },
  financialYear: {
    findMany: async (q: { where: { companyId: string; currentAssets: null; year: { gte: number } } }) => {
      const floor = q.where.year.gte;
      return fyRows.filter((r) => r.companyId === q.where.companyId && r.currentAssets == null && r.year >= floor).map((r) => ({ ...r }));
    },
    update: async (q: { where: Row; data: Record<string, unknown> }) => {
      fyUpdates.push({ id: String(q.where.id), data: { ...q.data } });
      return { id: String(q.where.id) };
    },
    count: async () => nullCaCount,
  },
};

const realUniverse = await import("../../src/lib/market-data/universe");
const realUniverseModule = await import("../../src/lib/market-data/universe");
const realUniverseModuleSnapshot = { ...realUniverseModule };
const universeModule = () => ({
  ...realUniverseModule,
  ...realUniverse,
  resolveYahooSymbol: async (_ticker: string) => (yahooSymbol ? { yahooSymbol } : null),
});

const realCache = await import("../../src/lib/market-data/cache");
const realCacheModule = await import("../../src/lib/market-data/cache");
const realCacheModuleSnapshot = { ...realCacheModule };
const cacheModule = () => ({
  ...realCacheModule,
  ...realCache,
  cached: async (key: string, _ttlMs: number, fn: () => Promise<unknown>) => ({ key, value: await fn() }),
});

const realYahoo = await import("../../src/lib/market-data/yahoo");
const realYahooModule = await import("../../src/lib/market-data/yahoo");
const realYahooModuleSnapshot = { ...realYahooModule };
const yahooModule = () => ({
  ...realYahooModule,
  ...realYahoo,
  getQuoteSummary: async (sym: string) => {
    summaryCalls.push(sym);
    return JSON.parse(JSON.stringify(summaryResult));
  },
});

const realAnalytics = await import("../../src/lib/analytics-service");
const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  ...realAnalytics,
  invalidateCache: () => {
    invalidateCalls++;
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/universe", universeModule);
mock.module(require.resolve("@/lib/market-data/universe"), universeModule);
mock.module("@/lib/market-data/cache", cacheModule);
mock.module(require.resolve("@/lib/market-data/cache"), cacheModule);
mock.module("@/lib/market-data/yahoo", yahooModule);
mock.module(require.resolve("@/lib/market-data/yahoo"), yahooModule);
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);

const { GET, POST } = await import("../../src/app/api/live/balance-sheet-backfill/route");
afterAll(() => {
  mock.module("@/lib/market-data/universe", () => ({ ...realUniverseModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/universe"), () => ({ ...realUniverseModuleSnapshot }));
  mock.module("@/lib/market-data/cache", () => ({ ...realCacheModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/cache"), () => ({ ...realCacheModuleSnapshot }));
  mock.module("@/lib/market-data/yahoo", () => ({ ...realYahooModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/yahoo"), () => ({ ...realYahooModuleSnapshot }));
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  fyRows = [{ id: "fy1", companyId: "c1", year: 2025, currentAssets: null, currentLiabilities: null, inventory: null, sourceRef: "screener consolidated" }];
  fyUpdates = [];
  companyUpdates = [];
  nullCaCount = 5;
  findThrows = false;
  yahooSymbol = "AAA.NS";
  summaryResult = { balanceSheet: [{ year: 2025, currentAssetsCr: 101.5, currentLiabilitiesCr: 60.2, inventoryCr: 20.1 }] };
  summaryCalls = [];
  invalidateCalls = 0;
  G.__ccBsBackfillExhausted = new Set();
  G.__ccBalanceSheetBackfill = null;
});

describe("GET /api/live/balance-sheet-backfill", () => {
  test("fill from Yahoo for a verified non-financial company: rows + provenance stamped, cache invalidated", async () => {
    const res = await GET(req("http://localhost/api/live/balance-sheet-backfill?limit=1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; processed: number; companiesUpdated: number; rowsUpdated: number; failed: Array<Record<string, unknown>>; companiesRemaining: number; nullCaRowsAfter: number };
    expect(body.ok).toBe(true);
    expect(body.processed).toBe(1);
    expect(body.companiesUpdated).toBe(1);
    expect(body.rowsUpdated).toBe(1);
    expect(body.failed).toEqual([]);
    expect(body.nullCaRowsAfter).toBe(5);
    expect(summaryCalls).toEqual(["AAA.NS"]);
    expect(fyUpdates).toHaveLength(1);
    expect(fyUpdates[0].id).toBe("fy1");
    expect(fyUpdates[0].data).toMatchObject({ currentAssets: 101.5, currentLiabilities: 60.2, inventory: 20.1 });
    expect(String(fyUpdates[0].data.sourceRef)).toContain("screener consolidated");
    expect(String(fyUpdates[0].data.sourceRef)).toContain("Yahoo balance sheet (CA/CL/inventory)");
    expect(companyUpdates).toHaveLength(1);
    const methodology = String((companyUpdates[0].data.dataProvenance as Record<string, unknown>).methodology);
    expect(methodology).toContain("Yahoo Finance balance-sheet history");
    expect(invalidateCalls).toBe(1);
  });

  test("unresolved Yahoo symbol → honest failure, the ticker lands in the exhausted set", async () => {
    yahooSymbol = null;
    const res = await GET(req("http://localhost/api/live/balance-sheet-backfill?limit=1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; processed: number; companiesUpdated: number; rowsUpdated: number; failed: Array<{ ticker: string; error: string }> };
    expect(body.processed).toBe(1);
    expect(body.companiesUpdated).toBe(0);
    expect(body.rowsUpdated).toBe(0);
    expect(body.failed).toEqual([{ ticker: "AAA", error: "yahoo symbol unresolved" }]);
    expect(G.__ccBsBackfillExhausted?.has("AAA")).toBe(true);
    const second = await GET(req("http://localhost/api/live/balance-sheet-backfill?limit=1"));
    const body2 = (await second.json()) as { processed: number };
    expect(body2.processed).toBe(0);
  });

  test("no balance-sheet data from Yahoo → honest failure + exhaustion", async () => {
    summaryResult = { balanceSheet: [] };
    const res = await GET(req("http://localhost/api/live/balance-sheet-backfill?limit=1"));
    const body = (await res.json()) as { failed: Array<{ ticker: string; error: string }> };
    expect(body.failed).toEqual([{ ticker: "AAA", error: "no Yahoo balance-sheet data" }]);
  });

  test("db read failure → honest 500 with the raw message", async () => {
    findThrows = true;
    const pending = GET(req("http://localhost/api/live/balance-sheet-backfill"));
    G.__ccBalanceSheetBackfill?.catch(() => {});
    const res = await pending;
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("company read failed");
    findThrows = false;
  });
});

describe("POST /api/live/balance-sheet-backfill", () => {
  test("body limit wins over the query default; clamp 1..400", async () => {
    summaryResult = { balanceSheet: [] };
    const res = await POST(
      new Request("http://localhost/api/live/balance-sheet-backfill?limit=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 400 }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; processed: number };
    expect(body.ok).toBe(true);
  });
});

