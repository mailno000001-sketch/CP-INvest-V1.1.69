import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const MIN_POINTS_FOR_RISK = 60;

let statusFixture: Record<string, unknown> = {};
let batchFixture: Record<string, unknown> = {};
let scopeFixture: string[] = [];
let statusCalls = 0;
let batchCalls: Array<string[]> = [];
let statusThrows = false;
let batchThrows = false;

const realPriceBackfillModule = await import("../../src/lib/market-data/price-backfill");
const realPriceBackfillModuleSnapshot = { ...realPriceBackfillModule };
const priceBackfillModule = () => ({
  ...realPriceBackfillModule,
  MIN_POINTS_FOR_RISK,
  getPriceBackfillStatus: async () => {
    statusCalls++;
    if (statusThrows) throw new Error("status unreadable");
    return { ...statusFixture };
  },
  backfillBatch: async (tickers: string[]) => {
    batchCalls.push(tickers);
    if (batchThrows) throw new Error("yahoo throttled");
    return { ...batchFixture };
  },
  pickBackfillScope: async (limit: number) => scopeFixture.slice(0, limit),
});

mock.module("@/lib/market-data/price-backfill", priceBackfillModule);
mock.module(require.resolve("@/lib/market-data/price-backfill"), priceBackfillModule);

const { GET, POST } = await import("../../src/app/api/live/price-history/route");
afterAll(() => {
  mock.module("@/lib/market-data/price-backfill", () => ({ ...realPriceBackfillModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/price-backfill"), () => ({ ...realPriceBackfillModuleSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/live/price-history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  statusFixture = { pendingTickers: 12, pointsStored: 42000, lastRunAt: "2026-12-04T07:00:00Z" };
  batchFixture = { processed: 2, pointsWritten: 130, results: [] };
  scopeFixture = [];
  statusCalls = 0;
  batchCalls = [];
  statusThrows = false;
  batchThrows = false;
});

describe("GET /api/live/price-history", () => {
  test("statusRoute envelope: ok:true + status + minPointsForRisk extra", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; status: Record<string, unknown>; minPointsForRisk: number };
    expect(body.ok).toBe(true);
    expect(body.status).toEqual(statusFixture);
    expect(body.minPointsForRisk).toBe(60);
    expect(statusCalls).toBe(1);
  });

  test("status failure → ok:false 500 with the sliced message", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("status unreadable");
  });
});

describe("POST /api/live/price-history", () => {
  test("explicit tickers list (uppercased, filtered, capped at 60) → batch + status", async () => {
    const res = await POST(post({ tickers: ["reliance", "infy", "bad$ticker"] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown>; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual(batchFixture);
    expect(body.status).toEqual(statusFixture);
    expect(batchCalls).toEqual([["RELIANCE", "INFY"]]);
  });

  test("no tickers + empty scope → the honest empty batch, no fetch attempt", async () => {
    scopeFixture = [];
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: { processed: number; pointsWritten: number; results: Array<unknown> }; note: string };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual({ processed: 0, pointsWritten: 0, results: [] });
    expect(body.note).toBe("no tickers need backfill right now");
    expect(batchCalls).toHaveLength(0);
  });

  test("no tickers + scope picks candidates → batch runs with the scoped set", async () => {
    scopeFixture = ["AAA", "BBB", "CCC"];
    const res = await POST(post({ limit: 2 }));
    expect(res.status).toBe(200);
    expect(batchCalls).toEqual([["AAA", "BBB"]]);
  });

  test("batch failure → honest 500", async () => {
    batchThrows = true;
    const res = await POST(post({ tickers: ["AAA"] }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("yahoo throttled");
  });
});

