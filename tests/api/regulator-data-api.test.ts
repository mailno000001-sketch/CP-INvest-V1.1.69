import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const REGULATOR_METRICS = [
  { regulator: "RBI", metricKey: "REPO_RATE", label: "Repo rate", unit: "%" },
];

const points: Row[] = [
  { regulator: "RBI", metricKey: "REPO_RATE", periodLabel: "2026-11", value: 6.5, updatedAt: new Date("2026-12-01T10:00:00Z"), sourceName: "rbi.org.in", note: null },
  { regulator: "NPCI", metricKey: "UPI_VOLUME_MN", periodLabel: "2026-11", value: 16200, updatedAt: new Date("2026-12-02T10:00:00Z"), sourceName: "npci.org.in", note: null },
];

let scheduleFixture: Record<string, unknown> = {};
let sweepOpts: Array<{ regulators?: string[] }> = [];
let findThrows = false;

const db = {
  regulatorDataPoint: fakeTable(points),
};

const realRegulatorModule = await import("../../src/lib/market-data/regulator-data");
const realRegulatorModuleSnapshot = { ...realRegulatorModule };
const regulatorModule = () => ({
  ...realRegulatorModule,
  REGULATOR_METRICS,
  getRegulatorSchedule: () => ({ ...scheduleFixture }),
  sweepRegulatorData: async (opts: { regulators?: string[] }) => {
    sweepOpts.push(opts);
    return { ok: true };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/regulator-data", regulatorModule);
mock.module(require.resolve("@/lib/market-data/regulator-data"), regulatorModule);

const { GET, POST } = await import("../../src/app/api/regulator-data/route");
afterAll(() => {
  mock.module("@/lib/market-data/regulator-data", () => ({ ...realRegulatorModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/regulator-data"), () => ({ ...realRegulatorModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/regulator-data", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  scheduleFixture = { nextRunAt: "2026-12-05T04:30:00Z" };
  sweepOpts = [];
  findThrows = false;
});

describe("GET /api/regulator-data", () => {
  test("points + per-metric coverage panels + schedule", async () => {
    const res = await GET(req("http://localhost/api/regulator-data"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      metrics: Array<{ regulator: string; metricKey: string; pointsStored: number; latest: Record<string, unknown> | null }>;
      points: Array<Row>;
      schedule: Record<string, unknown>;
    };
    expect(body.points).toHaveLength(2);
    expect(body.schedule).toEqual(scheduleFixture);
    const repo = body.metrics.find((m) => m.metricKey === "REPO_RATE")!;
    expect(repo.regulator).toBe("RBI");
    expect(repo.pointsStored).toBe(1);
    expect(repo.latest).toMatchObject({ periodLabel: "2026-11", value: 6.5 });
    const upi = body.metrics.find((m) => m.metricKey === "UPI_VOLUME_MN")!;
    expect(upi.pointsStored).toBe(1);
    const unequipped = body.metrics.find((m) => m.metricKey === "MONSOON_ALLINDIA_RAIN_MM")!;
    expect(unequipped.pointsStored).toBe(0);
    expect(unequipped.latest).toBeNull();
  });

  test("?regulator filters the points list", async () => {
    const res = await GET(req("http://localhost/api/regulator-data?regulator=rbi"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { points: Array<Row> };
    expect(body.points).toHaveLength(1);
    expect(body.points[0].regulator).toBe("RBI");
  });

  test("db failure → honest 500", async () => {
    findThrows = true;
    const throwingDb = {
      regulatorDataPoint: {
        findMany: async () => {
          if (findThrows) throw new Error("points table locked");
          return [];
        },
      },
    };
    mock.module("@/lib/db", () => ({ db: throwingDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: throwingDb }));
    const fresh = await import(`../../src/app/api/regulator-data/route?iso=${("throw" as string)}`);
    const res = await fresh.GET(req("http://localhost/api/regulator-data"));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Regulator data tracker failed");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("POST /api/regulator-data", () => {
  test("regulators list normalized (uppercased, capped at 10) and the sweep starts in background", async () => {
    const res = await POST(post({ regulators: ["rbi", 5, "  ", "npci"] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; started: boolean; schedule: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.schedule).toEqual(scheduleFixture);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepOpts).toEqual([{ regulators: ["RBI", "NPCI"] }]);
  });

  test("empty body → sweep started with no regulator filter", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepOpts).toEqual([{ regulators: undefined }]);
  });
});

