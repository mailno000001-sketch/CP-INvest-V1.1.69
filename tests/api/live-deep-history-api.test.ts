import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let statusFixture: Record<string, unknown> = {};
let batchFixture: Record<string, unknown> = {};
let scopeFixture: string[] = [];
let statusCalls = 0;
let batchCalls: Array<string[]> = [];
let statusThrows = false;
let batchThrows = false;

const realDeepHistoryModule = await import("../../src/lib/market-data/deep-history");
const realDeepHistoryModuleSnapshot = { ...realDeepHistoryModule };
const deepHistoryModule = () => ({
  ...realDeepHistoryModule,
  getDeepHistoryStatus: async () => {
    statusCalls++;
    if (statusThrows) throw new Error("queue unreadable");
    return { ...statusFixture };
  },
  extendBatch: async (tickers: string[]) => {
    batchCalls.push(tickers);
    if (batchThrows) throw new Error("screener refused");
    return { ...batchFixture };
  },
  pickDeepHistoryScope: async (limit: number) => scopeFixture.slice(0, limit),
});

mock.module("@/lib/market-data/deep-history", deepHistoryModule);
mock.module(require.resolve("@/lib/market-data/deep-history"), deepHistoryModule);

const { GET, POST } = await import("../../src/app/api/live/deep-history/route");
afterAll(() => {
  mock.module("@/lib/market-data/deep-history", () => ({ ...realDeepHistoryModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/deep-history"), () => ({ ...realDeepHistoryModuleSnapshot }));
});


const post = (body: unknown): Request =>
  new Request("http://localhost/api/live/deep-history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  statusFixture = { queued: 8, rowsStored: 120000, lastRunAt: "2026-12-04T04:00:00Z" };
  batchFixture = { processed: 1, rowsInserted: 240, results: [] };
  scopeFixture = [];
  statusCalls = 0;
  batchCalls = [];
  statusThrows = false;
  batchThrows = false;
});

describe("GET /api/live/deep-history", () => {
  test("statusRoute envelope with the deep-history status", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.status).toEqual(statusFixture);
  });

  test("status failure → ok:false 500", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("queue unreadable");
  });
});

describe("POST /api/live/deep-history", () => {
  test("explicit tickers (uppercased, filtered, capped at 40) → batch + fresh status", async () => {
    const res = await POST(post({ tickers: ["reliance", "ok&co", "no$pe"] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown>; status: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual(batchFixture);
    expect(batchCalls).toEqual([["RELIANCE", "OK&CO"]]);
    expect(statusCalls).toBe(1);
  });

  test("empty scope → the honest empty result with the queue note", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: { processed: number; rowsInserted: number; results: Array<unknown> }; note: string };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual({ processed: 0, rowsInserted: 0, results: [] });
    expect(body.note).toBe("no companies left in the deep-history queue");
    expect(batchCalls).toHaveLength(0);
  });

  test("batch failure → honest 500", async () => {
    batchThrows = true;
    const res = await POST(post({ tickers: ["AAA"] }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("screener refused");
  });
});

