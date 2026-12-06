import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const LEAGUE_EXCLUDED_METHOD = "league-excluded";
const BENCHMARK_TICKER = "NIFTYBEES";

interface SnapRow extends Row {
  ticker: string;
  dateKey: string;
  method: string;
  basePct: number | null;
  createdAt: Date;
}

function snap(ticker: string, dateKey: string, method: string, createdAtIso: string): SnapRow {
  return { ticker, dateKey, method, basePct: 10, createdAt: new Date(createdAtIso) };
}

function maturedLedger(n: number): { snapRows: SnapRow[]; accuracyRows: Row[] } {
  const snapRows: SnapRow[] = [];
  const accuracyRows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const ticker = `T${i}`;
    const dateKey = `2025-0${(i % 9) + 1}-1${i % 9}`;
    snapRows.push(snap(ticker, dateKey, "forward-prediction", "2025-01-15T00:00:00Z"));
    accuracyRows.push({
      ticker,
      dateKey,
      method: "forward-prediction",
      realizedPct12m: 20,
      benchmarkPct12m: 10,
    });
  }
  return { snapRows, accuracyRows };
}

let ledger = maturedLedger(25);
let goalProfile: Row | null = { isActive: true, createdAt: new Date("2026-01-01T00:00:00Z"), startCapital: 500000, monthlySip: 25000, stepUpPct: 5, assumedCagrPct: 12, horizonYears: 15 };
let fvResult: { assumed: number; measured: number } = { assumed: 0, measured: 0 };
let contextThrows = false;

const db = {
  goalProfile: fakeTable([]),
};

const realAccuracyEngine = await import("../../src/lib/engine/prediction-accuracy");
const realAccuracyEngineSnapshot = { ...realAccuracyEngine };
const accuracyEngine = () => ({
  ...realAccuracyEngine,
  LEAGUE_EXCLUDED_METHOD,
  checkpointDate: (createdAt: Date, months: number) => new Date(createdAt.getTime() + months * 30 * 86_400_000),
});

const realLearnService = await import("../../src/lib/market-data/prediction-learn-service");
const realLearnServiceSnapshot = { ...realLearnService };
const learnService = () => ({
  ...realLearnService,
  BENCHMARK_TICKER,
  loadAccuracyContext: async () => {
    if (contextThrows) throw new Error("ledger unreadable");
    return { snapRows: [...ledger.snapRows], accuracyRows: [...ledger.accuracyRows] };
  },
});

const realGoalMathEngine = await import("../../src/lib/engine/goal-math");
const realGoalMathEngineSnapshot = { ...realGoalMathEngine };
const goalMathEngine = () => ({
  ...realGoalMathEngine,
  programFv: (program: Record<string, unknown>, cagrPct: number, years: number) => {
    fvResult = { assumed: fvResult.assumed, measured: fvResult.measured };
    const base = Number(program.startCapital) + Number(program.monthlySip) * 12 * years;
    return base * Math.pow(1 + cagrPct / 100, years);
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/engine/prediction-accuracy", accuracyEngine);
mock.module(require.resolve("@/lib/engine/prediction-accuracy"), accuracyEngine);
mock.module("@/lib/market-data/prediction-learn-service", learnService);
mock.module(require.resolve("@/lib/market-data/prediction-learn-service"), learnService);
mock.module("@/lib/engine/goal-math", goalMathEngine);
mock.module(require.resolve("@/lib/engine/goal-math"), goalMathEngine);

afterAll(() => {
  mock.module("@/lib/engine/prediction-accuracy", () => ({ ...realAccuracyEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/prediction-accuracy"), () => ({ ...realAccuracyEngineSnapshot }));
  mock.module("@/lib/market-data/prediction-learn-service", () => ({ ...realLearnServiceSnapshot }));
  mock.module(require.resolve("@/lib/market-data/prediction-learn-service"), () => ({ ...realLearnServiceSnapshot }));
  mock.module("@/lib/engine/goal-math", () => ({ ...realGoalMathEngineSnapshot }));
  mock.module(require.resolve("@/lib/engine/goal-math"), () => ({ ...realGoalMathEngineSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const resetRoute = async (): Promise<typeof import("../../src/app/api/meta-edge/route")> => {
  return await import(`../../src/app/api/meta-edge/route?iso=${Math.random()}`);
};

beforeEach(() => {
  ledger = maturedLedger(25);
  goalProfile = { isActive: true, createdAt: new Date("2026-01-01T00:00:00Z"), startCapital: 500000, monthlySip: 25000, stepUpPct: 5, assumedCagrPct: 12, horizonYears: 15 };
  contextThrows = false;
});

describe("GET /api/meta-edge — the measured edge panel", () => {
  test("thin ledger (< 20 matured calls) → the abstention envelope", async () => {
    ledger = maturedLedger(12);
    const fresh = await resetRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; edge: null; pwin: null; goal: null; note: string };
    expect(body.ok).toBe(false);
    expect(body.edge).toBeNull();
    expect(body.pwin).toBeNull();
    expect(body.goal).toBeNull();
    expect(body.note).toContain("needs ≥ 20 matured predictions");
  });

  test("matured ledger → edge + wilson pwin + goal sensitivity in crores", async () => {
    const mockDb = { goalProfile: fakeTable(goalProfile ? [goalProfile] : []) };
    mock.module("@/lib/db", () => ({ db: mockDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: mockDb }));
    const fresh = await import(`../../src/app/api/meta-edge/route?iso=${("goal" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      edge: { n: number; meanRealizedPct: number; meanBenchmarkPct: number; edgePct: number; window: string };
      pwin: { hitRatePct: number; wilsonLowPct: number; wilsonHighPct: number; n: number };
      goal: { assumedCagrPct: number; measuredInformedPct: number; corpusAtAssumedCr: number; corpusAtMeasuredCr: number; deltaCr: number; note: string } | null;
      note: string;
    };
    expect(body.ok).toBe(true);
    expect(body.edge.n).toBe(25);
    expect(body.edge.meanRealizedPct).toBe(20);
    expect(body.edge.meanBenchmarkPct).toBe(10);
    expect(body.edge.edgePct).toBe(10);
    expect(body.edge.window).toBe(`12m vs ${BENCHMARK_TICKER}`);
    expect(body.pwin.hitRatePct).toBe(100);
    expect(body.pwin.wilsonLowPct).toBeGreaterThan(83);
    expect(body.pwin.wilsonLowPct).toBeLessThanOrEqual(100);
    expect(body.goal).not.toBeNull();
    expect(body.goal!.assumedCagrPct).toBe(12);
    expect(body.goal!.measuredInformedPct).toBe(17);
    expect(body.goal!.note).toContain("clamped to [5, 30]%/yr");
    expect(body.note).toContain("Pure local read");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("no active goal profile → the goal line stays unsaid", async () => {
    const emptyDb = { goalProfile: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/meta-edge/route?iso=${("nogoal" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; goal: null; note: string };
    expect(body.ok).toBe(true);
    expect(body.goal).toBeNull();
    expect(body.note).toContain("no active goal profile is stored");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("ledger read failure → the honest ok:false abstention", async () => {
    contextThrows = true;
    const fresh = await resetRoute();
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; edge: null; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toContain("the prediction ledger could not be read");
  });
});

