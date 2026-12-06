import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const shortRows: Row[] = [
  { symbol: "AAA", dateKey: "2026-12-03", shortQty: BigInt(5000), shortValueCr: 2.5, pctOfEquity: 1.1 },
  { symbol: "BBB", dateKey: "2026-12-03", shortQty: BigInt(3000), shortValueCr: 1.2, pctOfEquity: 0.7 },
  { symbol: "AAA", dateKey: "2026-12-02", shortQty: BigInt(1000), shortValueCr: 0.5, pctOfEquity: 0.2 },
];

let syncFixture: Record<string, unknown> = {};
let syncCalls: Array<number> = [];
let syncThrows = false;

const db = {
  shortInterestRow: fakeTable(shortRows),
};

const realNseModule = await import("../../src/lib/market-data/nse-short-selling");
const realNseModuleSnapshot = { ...realNseModule };
const nseModule = () => ({
  ...realNseModule,
  syncNseShortSelling: async (days: number) => {
    syncCalls.push(days);
    if (syncThrows) throw new Error("nse endpoint refused");
    return { ...syncFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/nse-short-selling", nseModule);
mock.module(require.resolve("@/lib/market-data/nse-short-selling"), nseModule);

const { GET, POST } = await import("../../src/app/api/short-interest/route");
afterAll(() => {
  mock.module("@/lib/market-data/nse-short-selling", () => ({ ...realNseModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/nse-short-selling"), () => ({ ...realNseModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  syncFixture = { ok: true, rowsWritten: 6 };
  syncCalls = [];
  syncThrows = false;
});

describe("GET /api/short-interest", () => {
  test("empty table → the honest no-rows-stored note, null latest key", async () => {
    const emptyDb = { shortInterestRow: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/short-interest/route?iso=${("empty" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/short-interest"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { latestDateKey: string | null; latestRows: Array<unknown>; accumulated: Array<unknown>; note: string };
    expect(body.latestDateKey).toBeNull();
    expect(body.latestRows).toEqual([]);
    expect(body.accumulated).toEqual([]);
    expect(body.note).toContain("No short-selling rows stored yet");
    expect(body.note).toContain("datacenter-blocked");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("latest day rows + the accumulated window aggregation", async () => {
    const res = await GET(req("http://localhost/api/short-interest?days=5"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      latestDateKey: string;
      latestRows: Array<{ symbol: string; shortQty: string; shortValueCr: number; pctOfEquity: number }>;
      accumulated: Array<{ symbol: string; daysSeen: number; totalQty: string; avgDailyQty: string; lastValueCr: number | null }>;
      daysCovered: number;
      note: string;
    };
    expect(body.latestDateKey).toBe("2026-12-03");
    expect(body.latestRows).toHaveLength(2);
    expect(body.latestRows[0]).toEqual({ symbol: "AAA", shortQty: "5000", shortValueCr: 2.5, pctOfEquity: 1.1 });
    expect(body.daysCovered).toBe(2);
    const aaa = body.accumulated.find((a) => a.symbol === "AAA");
    expect(aaa).toMatchObject({ daysSeen: 2, totalQty: "6000", avgDailyQty: "3000", lastValueCr: 2.5 });
    expect(body.note).toContain("bearish-positioning READING only");
  });

  test("sync result relayed verbatim (default 3 days)", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual(syncFixture);
    expect(syncCalls).toEqual([3]);
  });

  test("sync failure → ok:false 500 with the failure note", async () => {
    syncThrows = true;
    const res = await POST();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toContain("sync failed: nse endpoint refused");
  });
});

