import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

function snapshotRows(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 20; i++) {
    const drivers: Record<string, unknown> = { iiScore: 50 + i, momentumScore: null };
    if (i === 0) drivers.pe = 12;
    rows.push({
      method: "forward-prediction",
      createdAt: new Date(Date.parse("2026-10-01T00:00:00Z") + i * 86_400_000),
      driversJson: JSON.stringify(drivers),
    });
  }
  rows.push({
    method: "forward-prediction",
    createdAt: new Date("2026-09-05T00:00:00Z"),
    driversJson: "not json {{",
  });
  return rows;
}

let driftFixture: Record<string, unknown> = {};
let driftCalls: Array<{ key: string; length: number }> = [];
let dbThrows = false;

const db = {
  predictionSnapshot: fakeTable(snapshotRows()),
};

const realDriftEngine = await import("../../src/lib/engine/feature-drift");
const realDriftEngineSnapshot = { ...realDriftEngine };
const driftEngine = () => ({
  ...realDriftEngine,
  assessFeatureDrift: (series: Array<{ atMs: number; value: number | null }>, key: string) => {
    driftCalls.push({ key, length: series.length });
    return { feature: key, psi: 0.05, verdict: "STABLE", ...driftFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/feature-drift", driftEngine);
mock.module(require.resolve("@/lib/engine/feature-drift"), driftEngine);

const { GET } = await import("../../src/app/api/feature-drift/route");
afterAll(() => {
  mock.module("@/lib/engine/feature-drift", () => ({ ...realDriftEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/feature-drift"), () => ({ ...realDriftEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  driftFixture = { cusumChangePoint: null };
  driftCalls = [];
  dbThrows = false;
});

describe("GET /api/feature-drift — the PSI + CUSUM input monitor", () => {
  test("feature with >= 16 values assessed, short series skipped and named, corrupt rows dropped", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { features: Array<Record<string, unknown>>; rowsRead: number; skipped: string[]; note: string };
    expect(body.rowsRead).toBe(21);
    expect(body.features).toHaveLength(1);
    expect(body.features[0]).toMatchObject({ feature: "iiScore", psi: 0.05, verdict: "STABLE", cusumChangePoint: null });
    expect(body.skipped).toEqual(["pe (1 value(s))"]);
    expect(body.note).toContain("PSI (population stability index)");
    expect(body.note).toContain("CUSUM change detector");
    expect(body.note).toContain("watches whether the INPUTS moved first");
  });

  test("the iiScore series reaches the engine chronologically with all 20 values", async () => {
    await GET();
    const ii = driftCalls.find((c) => c.key === "iiScore");
    expect(ii).not.toBeUndefined();
    expect(ii!.length).toBe(20);
  });

  test("empty ledger → no features, no skipped noise, still 200", async () => {
    const emptyDb = { predictionSnapshot: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/feature-drift/route?iso=${("empty" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { features: Array<unknown>; rowsRead: number; skipped: Array<string> };
    expect(body.features).toEqual([]);
    expect(body.rowsRead).toBe(0);
    expect(body.skipped).toEqual([]);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("db failure → honest 500", async () => {
    dbThrows = true;
    const throwingDb = {
      predictionSnapshot: {
        findMany: async () => {
          if (dbThrows) throw new Error("snapshot read failed");
          return [];
        },
      },
    };
    mock.module("@/lib/db", () => ({ db: throwingDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: throwingDb }));
    const fresh = await import(`../../src/app/api/feature-drift/route?iso=${("throw" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("The feature-drift monitors failed");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

