import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const trendRows: Row[] = [
  { dateKey: "2026-12-03", rank: 1, query: "election results", score: 100 },
  { dateKey: "2026-12-03", rank: 2, query: "gold rate", score: 75 },
  { dateKey: "2026-12-02", rank: 1, query: "election results", score: 95 },
  { dateKey: "2026-12-01", rank: 1, query: "sensex", score: 90 },
];

let syncFixture: Record<string, unknown> = {};
let syncCalls = 0;
let syncThrows = false;

const db = {
  googleTrendRow: fakeTable(trendRows),
};

const realTrendsModule = await import("../../src/lib/market-data/google-trends");
const realTrendsModuleSnapshot = { ...realTrendsModule };
const trendsModule = () => ({
  ...realTrendsModule,
  syncGoogleTrends: async () => {
    syncCalls++;
    if (syncThrows) throw new Error("rss unreachable");
    return { ...syncFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/google-trends", trendsModule);
mock.module(require.resolve("@/lib/market-data/google-trends"), trendsModule);

const { GET, POST } = await import("../../src/app/api/google-trends/route");
afterAll(() => {
  mock.module("@/lib/market-data/google-trends", () => ({ ...realTrendsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/google-trends"), () => ({ ...realTrendsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  syncFixture = { ok: true, daysWritten: 1, rowsWritten: 20 };
  syncCalls = 0;
  syncThrows = false;
});

describe("GET /api/google-trends", () => {
  test("days bucketed by dateKey, items rank-sorted, window bounds relayed", async () => {
    const res = await GET(req("http://localhost/api/google-trends?days=3"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { days: Array<{ dateKey: string; items: Array<{ rank: number; query: string }> }>; latestDateKey: string | null; firstDateKey: string | null; note: string };
    expect(body.days).toHaveLength(3);
    expect(body.days[0] as Record<string, unknown>).toEqual({ dateKey: "2026-12-03", items: [{ rank: 1, query: "election results", score: 100 }, { rank: 2, query: "gold rate", score: 75 }] });
    expect(body.days[2].items as Array<Record<string, unknown>>).toEqual([{ rank: 1, query: "sensex", score: 90 }]);
    expect(body.latestDateKey).toBe("2026-12-03");
    expect(body.firstDateKey).toBe("2026-12-01");
    expect(body.note).toContain("free daily India trending-searches RSS");
  });

  test("?days clamps into 1..14", async () => {
    const res = await GET(req("http://localhost/api/google-trends?days=99"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { days: Array<Record<string, unknown>> };
    expect(body.days).toHaveLength(3);
  });

  test("empty table → honest null bounds, no fabricated days", async () => {
    const emptyDb = { googleTrendRow: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/google-trends/route?iso=${("empty" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/google-trends"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { days: Array<unknown>; latestDateKey: string | null; firstDateKey: string | null };
    expect(body.days).toEqual([]);
    expect(body.latestDateKey).toBeNull();
    expect(body.firstDateKey).toBeNull();
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("POST /api/google-trends", () => {
  test("sync result relayed verbatim", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(syncFixture);
    expect(syncCalls).toBe(1);
  });

  test("sync failure → honest 500 with the failure note", async () => {
    syncThrows = true;
    const res = await POST();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toContain("sync failed: rss unreachable");
  });
});

