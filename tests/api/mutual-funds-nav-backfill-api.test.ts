import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let statusFixture: Record<string, unknown> = {};
let batchFixture: Record<string, unknown> = {};
let statusCalls = 0;
let batchCalls: number[] = [];
let statusThrows = false;
let batchThrows = false;

const realNavBackfillModule = await import("../../src/lib/market-data/mf-nav-backfill");
const realNavBackfillModuleSnapshot = { ...realNavBackfillModule };
const navBackfillModule = () => ({
  ...realNavBackfillModule,
  navBackfillStatus: async () => {
    statusCalls++;
    if (statusThrows) throw new Error("status read blew up");
    return { ...statusFixture };
  },
  backfillNavBatch: async (limit: number) => {
    batchCalls.push(limit);
    if (batchThrows) throw new Error("nav source throttled");
    return { ...batchFixture };
  },
});

mock.module("@/lib/market-data/mf-nav-backfill", navBackfillModule);
mock.module(require.resolve("@/lib/market-data/mf-nav-backfill"), navBackfillModule);

const { GET, POST } = await import("../../src/app/api/mutual-funds/nav-backfill/route");
afterAll(() => {
  mock.module("@/lib/market-data/mf-nav-backfill", () => ({ ...realNavBackfillModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/mf-nav-backfill"), () => ({ ...realNavBackfillModuleSnapshot }));
});


beforeEach(() => {
  statusFixture = { pendingFunds: 12, navPointsStored: 4000, lastRunAt: "2026-12-04T06:00:00Z" };
  batchFixture = { processed: 25, rowsWritten: 2400, failed: [] };
  statusCalls = 0;
  batchCalls = [];
  statusThrows = false;
  batchThrows = false;
});

describe("GET /api/mutual-funds/nav-backfill", () => {
  test("status wrapped under { status }", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: Record<string, unknown> };
    expect(body.status).toEqual(statusFixture);
    expect(statusCalls).toBe(1);
  });

  test("status failure → honest 500", async () => {
    statusThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Status read failed");
  });
});

describe("POST /api/mutual-funds/nav-backfill", () => {
  test("default limit 200 reaches the batch runner", async () => {
    const res = await POST(new Request("http://localhost/api/mutual-funds/nav-backfill", { method: "POST" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual(batchFixture);
    expect(batchCalls).toEqual([200]);
  });

  test("?limit outside 1..500 keeps the 200 default; valid values floor through", async () => {
    await POST(new Request("http://localhost/api/mutual-funds/nav-backfill?limit=9999", { method: "POST" }));
    expect(batchCalls).toEqual([200]);
    await POST(new Request("http://localhost/api/mutual-funds/nav-backfill?limit=0", { method: "POST" }));
    expect(batchCalls).toEqual([200, 200]);
    await POST(new Request("http://localhost/api/mutual-funds/nav-backfill?limit=7", { method: "POST" }));
    expect(batchCalls).toEqual([200, 200, 7]);
    await POST(new Request("http://localhost/api/mutual-funds/nav-backfill?limit=12.9", { method: "POST" }));
    expect(batchCalls).toEqual([200, 200, 7, 12]);
  });

  test("batch failure → honest 500 that names the safe state", async () => {
    batchThrows = true;
    const res = await POST(new Request("http://localhost/api/mutual-funds/nav-backfill", { method: "POST" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("NAV history backfill failed — nav source throttled. Tracked NAVs are safe.");
  });
});

