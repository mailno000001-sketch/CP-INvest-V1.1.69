import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const flowDays: Row[] = [
  { dateKey: "2026-12-03", sector: "Financials", equityNetCr: 1200, aucEquityCr: 500, updatedAt: new Date("2026-12-03T18:00:00Z") },
  { dateKey: "2026-12-03", sector: "IT", equityNetCr: -400, aucEquityCr: 200, updatedAt: new Date("2026-12-03T18:00:00Z") },
  { dateKey: "2026-12-02", sector: "Financials", equityNetCr: 900, aucEquityCr: null, updatedAt: new Date("2026-12-02T18:00:00Z") },
  { dateKey: "2026-12-01", sector: "Financials", equityNetCr: 700, aucEquityCr: null, updatedAt: new Date("2026-12-01T18:00:00Z") },
];

let sweepFixture: Record<string, unknown> = {};
let sweepCalls = 0;
let readThrows = false;
let sweepThrows = false;

const db = {
  fpiSectorFlowDay: fakeTable(flowDays),
};

const realFlowsModule = await import("../../src/lib/market-data/fpi-sector-flows");
const realFlowsModuleSnapshot = { ...realFlowsModule };
const flowsModule = () => ({
  ...realFlowsModule,
  sweepFpiSectorFlows: async () => {
    sweepCalls++;
    if (sweepThrows) throw new Error("nse blocked");
    return { ...sweepFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/fpi-sector-flows", flowsModule);
mock.module(require.resolve("@/lib/market-data/fpi-sector-flows"), flowsModule);

const { GET, POST } = await import("../../src/app/api/fpi-sector-flows/route");
afterAll(() => {
  mock.module("@/lib/market-data/fpi-sector-flows", () => ({ ...realFlowsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/fpi-sector-flows"), () => ({ ...realFlowsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  sweepFixture = { ok: true, rowsWritten: 12 };
  sweepCalls = 0;
  readThrows = false;
  sweepThrows = false;
});

describe("GET /api/fpi-sector-flows", () => {
  test("latest day sectors with the two prior days, sorted by net magnitude", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      coverage: { rowsStored: number; latestDateKey: string | null; prevDateKeys: string[] };
      sectors: Array<{ sector: string; netCr: number | null; aucCr: number | null; prevNetCr: number | null; prev2NetCr: number | null }>;
    };
    expect(body.ok).toBe(true);
    expect(body.coverage).toEqual({ rowsStored: 4, latestDateKey: "2026-12-03", prevDateKeys: ["2026-12-02", "2026-12-01"] });
    expect(body.sectors).toHaveLength(2);
    expect(body.sectors[0]).toMatchObject({ sector: "Financials", netCr: 1200, aucCr: 500, prevNetCr: 900, prev2NetCr: 700 });
    expect(body.sectors[1]).toMatchObject({ sector: "IT", netCr: -400, prevNetCr: null, prev2NetCr: null });
  });

  test("empty table → ok:true with null latest key and no sectors (no data yet, not zeros)", async () => {
    const emptyDb = { fpiSectorFlowDay: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/fpi-sector-flows/route?iso=${("empty" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; coverage: { rowsStored: number; latestDateKey: string | null }; sectors: Array<unknown> };
    expect(body.coverage.rowsStored).toBe(0);
    expect(body.coverage.latestDateKey).toBeNull();
    expect(body.sectors).toEqual([]);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("read failure → ok:false 500 with the honest coverage shape", async () => {
    readThrows = true;
    const throwingDb = {
      fpiSectorFlowDay: {
        count: async () => {
          if (readThrows) throw new Error("table locked");
          return 0;
        },
        findFirst: async () => null,
        findMany: async () => [],
      },
    };
    mock.module("@/lib/db", () => ({ db: throwingDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: throwingDb }));
    const fresh = await import(`../../src/app/api/fpi-sector-flows/route?iso=${("throw" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; sectors: Array<unknown>; coverage: { rowsStored: number }; note: string };
    expect(body.ok).toBe(false);
    expect(body.sectors).toEqual([]);
    expect(body.coverage.rowsStored).toBe(0);
    expect(body.note).toBe("table locked");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("POST /api/fpi-sector-flows", () => {
  test("sweep result relayed under { ok, result }", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual(sweepFixture);
    expect(sweepCalls).toBe(1);
  });

  test("sweep failure → ok:false 500 with the failure note", async () => {
    sweepThrows = true;
    const res = await POST();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toBe("nse blocked");
  });
});

