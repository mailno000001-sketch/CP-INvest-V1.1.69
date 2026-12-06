import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ForwardPredictionInput } from "../../src/lib/engine/forward-prediction";

import { requiredCagrLumpsum } from "../../src/lib/engine/goal-math";

interface WatchFixture {
  id: string;
  ticker: string;
  kind: string;
  addedAt: Date;
}

interface HoldingFixture {
  id: string;
  company: { ticker: string | null };
}

interface ResearchFixture {
  id: string;
  ticker: string;
}

interface McRowFixture {
  id: string;
  ticker: string;
  asOfKey: string;
  horizonMonths: number;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProbPct: number | null;
  prob15Pct: number | null;
  prob25Pct: number | null;
  prob43Pct: number | null;
  paths: number;
  method: string;
  createdAt: Date;
}

let mcRows: McRowFixture[] = [];
let watchRows: WatchFixture[] = [];
let holdingRows: HoldingFixture[] = [];
let researchRows: ResearchFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

let inputFixtures = new Map<string, ForwardPredictionInput>();

let throwingTickers = new Set<string>();

let failScopeQueries = false;

let goalProfileRow: {
  id: string;
  label: string;
  startCapital: number;
  startYearKey: string | null;
  monthlySip: number;
  stepUpPct: number;
  horizonYears: number;
  targetCorpus: number;
  assumedCagrPct: number;
  volPct: number;
  sleeveCorePct: number;
  sleeveSatellitePct: number;
  constitutionJson: string;
  note: string | null;
  cashNow: number;
  taxSlabPct: number;
  createdAt: Date;
  updatedAt: Date;
} | null = null;
let upsertCreates = 0;
let upsertUpdates = 0;
let settingUpserts = 0;

const fakeDb = {
  watchlistItem: {
    findMany: async (args?: { where?: { kind?: string }; orderBy?: { addedAt?: string } }) => {
      if (failScopeQueries) throw new Error("db blip: watchlistItem unavailable");
      const rows = watchRows.filter((w) => !args?.where?.kind || w.kind === args.where.kind);
      if (args?.orderBy?.addedAt === "asc") {
        rows.sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime());
      }
      return rows.map((w) => ({ ticker: w.ticker }));
    },
  },
  holding: {
    findMany: async () => {
      if (failScopeQueries) throw new Error("db blip: holding unavailable");
      return holdingRows.map((h) => ({ company: { ticker: h.company.ticker } }));
    },
  },
  researchResult: {
    findMany: async (args?: { orderBy?: { ticker?: string } }) => {
      if (failScopeQueries) throw new Error("db blip: researchResult unavailable");
      const rows = researchRows.slice();
      if (args?.orderBy?.ticker === "asc") {
        rows.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
      }
      return rows.map((r) => ({ ticker: r.ticker }));
    },
  },

  monteCarloOutcome: {
    upsert: async (args: {
      where: { ticker_asOfKey_horizonMonths: { ticker: string; asOfKey: string; horizonMonths: number } };
      create: Omit<McRowFixture, "id">;
      update: Partial<Omit<McRowFixture, "id">>;
    }) => {
      const { ticker, asOfKey, horizonMonths } = args.where.ticker_asOfKey_horizonMonths;
      const existing = mcRows.find(
        (r) => r.ticker === ticker && r.asOfKey === asOfKey && r.horizonMonths === horizonMonths,
      );
      if (existing) {
        upsertUpdates++;
        Object.assign(existing, args.update);
        return { ...existing };
      }
      upsertCreates++;
      const row: McRowFixture = { id: `m${mcRows.length}`, ...args.create };
      mcRows.push(row);
      return { ...row };
    },
    findFirst: async (args: {
      where: { ticker: string; horizonMonths: number };
      orderBy: Array<{ asOfKey?: string; createdAt?: string }>;
    }) => {
      const rows = mcRows.filter(
        (r) => r.ticker === args.where.ticker && r.horizonMonths === args.where.horizonMonths,
      );
      const desc = (key: "asOfKey" | "createdAt") => (a: McRowFixture, b: McRowFixture) =>
        a[key] > b[key] ? -1 : a[key] < b[key] ? 1 : 0;
      rows.sort((a, b) => {
        for (const order of args.orderBy) {
          if (order.asOfKey) {
            const c = desc("asOfKey")(a, b);
            if (c !== 0) return c;
          } else if (order.createdAt) {
            const c = desc("createdAt")(a, b);
            if (c !== 0) return c;
          }
        }
        return 0;
      });
      return rows[0] ? { ...rows[0] } : null;
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: {
      where: { key: string };
      create: { key: string; value: string };
      update: { value: string };
    }) => {
      settingUpserts++;
      const row = appSettingRows.find((r) => r.key === args.where.key);
      if (row) row.value = args.update.value;
      else appSettingRows.push({ key: args.create.key, value: args.create.value });
      return row ?? { ...args.create };
    },
  },

  goalProfile: {
    findFirst: async () => (goalProfileRow ? { ...goalProfileRow } : null),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const GS_PATH = require.resolve("../../src/lib/goal-service");
const freshGoalService = (await import(GS_PATH + "?iso=mc-outcome-test-goal")) as typeof import("../../src/lib/goal-service");
mock.module("@/lib/goal-service", () => ({ ...freshGoalService }));
mock.module(GS_PATH, () => ({ ...freshGoalService }));

const fakeBuildStockInput = async (ticker: string): Promise<ForwardPredictionInput> => {
  if (throwingTickers.has(ticker)) throw new Error(`no company row for ${ticker}`);
  const fixture = inputFixtures.get(ticker);
  if (!fixture) throw new Error(`no company row for ${ticker}`);
  return { ...fixture };
};

mock.module("@/lib/prediction-inputs", () => ({ buildStockInput: fakeBuildStockInput }));
mock.module(require.resolve("@/lib/prediction-inputs"), () => ({ buildStockInput: fakeBuildStockInput }));

const realBootGrace = await import("../../src/lib/boot-grace");

const realGraceRemainingMs = realBootGrace.bootGraceRemainingMs.bind(realBootGrace);
const bootGraceNoDefer = () => ({
  ...realBootGrace,
  bootGraceRemainingMs: (minGraceMs: number, nowMs?: number) =>
    nowMs == null && process.env.CC_TEST_RUNNER === "1"
      ? 0
      : realGraceRemainingMs(minGraceMs, nowMs),
});
mock.module("@/lib/boot-grace", bootGraceNoDefer);
mock.module(require.resolve("@/lib/boot-grace"), bootGraceNoDefer);

const { predictForward } = await import("../../src/lib/engine/forward-prediction");
const { simulateForwardPaths } = await import("../../src/lib/engine/monte-carlo-bands");

const { istDateKey } = await import("../../src/lib/market-data/market-indicators");

const SUT_PATH = require.resolve("../../src/lib/market-data/monte-carlo-outcome-service");
const SUT_FRESH = SUT_PATH + "?iso=mc-outcome-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/monte-carlo-outcome-service");
const {
  runMonteCarloOutcomePass,
  getLatestMonteCarloOutcome,
  probTotalReturnAtOrAbove,
  collectMonteCarloOutcomeScope,
  monteCarloOutcomeSchedTick,
  isMonteCarloOutcomeDue,
  istMinutesSinceMidnightIST,
  getMcOutcomeCompletedDate,
  isMonteCarloOutcomeRunning,
  ensureMonteCarloOutcomeScheduler,
  MC_OUTCOME_COMPLETED_DATE_SETTING,
  MONTE_CARLO_METHOD,
} = svc;

const AS_OF = "2026-03-10";
const DAY_BEFORE = "2026-03-09";

function usableInput(ticker: string, over: Partial<ForwardPredictionInput> = {}): ForwardPredictionInput {
  return {
    ticker,
    name: `${ticker} Ltd`,
    price: 100,
    earningsCagrPct: 14,
    revenueCagrPct: 11,
    rocePct: 21,
    pe: 24,
    sectorMedianPe: 28,
    iiScore: 66,
    qualityScore: 71,
    orderMomentumPct: null,
    orderWins12m: null,
    scoreTrendPct: null,
    ...over,
  };
}

const poorInput = (ticker: string): ForwardPredictionInput =>
  usableInput(ticker, { price: null, earningsCagrPct: null, revenueCagrPct: null });

function seedWatch(ticker: string): void {
  watchRows.push({ id: `w${watchRows.length}`, ticker, kind: "STOCK", addedAt: new Date(Date.now() + watchRows.length) });
}

function seedHolding(ticker: string): void {
  holdingRows.push({ id: `h${holdingRows.length}`, company: { ticker } });
}

function seedResearch(ticker: string): void {
  researchRows.push({ id: `r${researchRows.length}`, ticker });
}

function expectedOutcome(input: ForwardPredictionInput) {
  const prediction = predictForward({ ...input, monteCarloEnabled: true });
  if (!prediction.usable || !prediction.monteCarlo) throw new Error("fixture must yield a usable MC prediction");
  return prediction;
}

function mcRow(ticker: string, asOfKey: string = AS_OF): McRowFixture {
  const row = mcRows.find((r) => r.ticker === ticker && r.asOfKey === asOfKey);
  if (!row) throw new Error(`no MonteCarloOutcome row for ${ticker}@${asOfKey}`);
  return row;
}

beforeEach(() => {
  mcRows = [];
  watchRows = [];
  holdingRows = [];
  researchRows = [];
  appSettingRows = [];
  inputFixtures = new Map();
  throwingTickers = new Set();
  failScopeQueries = false;
  goalProfileRow = null;
  upsertCreates = 0;
  upsertUpdates = 0;
  settingUpserts = 0;

  const g = globalThis as unknown as {
    __mcOutcome?: { running: boolean; inFlight: Promise<unknown> | null; timerArmed: boolean };
  };
  if (g.__mcOutcome) {
    g.__mcOutcome.running = false;
    g.__mcOutcome.inFlight = null;
    g.__mcOutcome.timerArmed = false;
  }
});

describe("probTotalReturnAtOrAbove — the drift-shift arithmetic (exact, seeded)", () => {
  test("near-zero vol: every path lands ≈ the drift — exact 100/0 pins", () => {

    const base = { volAnnualPct: 0.01, seed: 42, paths: 10000 };
    expect(probTotalReturnAtOrAbove({ ...base, driftAnnualPct: 20, thresholdPct: 15 })).toBe(100);
    expect(probTotalReturnAtOrAbove({ ...base, driftAnnualPct: 20, thresholdPct: 25 })).toBe(0);
    expect(probTotalReturnAtOrAbove({ ...base, driftAnnualPct: 20, thresholdPct: 43 })).toBe(0);

    expect(probTotalReturnAtOrAbove({ ...base, driftAnnualPct: 20, thresholdPct: 19 })).toBe(100);

    expect(probTotalReturnAtOrAbove({ ...base, driftAnnualPct: -12, thresholdPct: 15 })).toBe(0);
  });

  test("threshold 0 is the identity: prob(0) + pLoss of the SAME run = 100", () => {

    const head = simulateForwardPaths({ driftAnnualPct: 12, volAnnualPct: 30, months: 12, paths: 10000, dof: 5, jumps: null, seed: 42 });
    expect(head).not.toBeNull();
    const prob0 = probTotalReturnAtOrAbove({ driftAnnualPct: 12, volAnnualPct: 30, seed: 42, paths: 10000, thresholdPct: 0 });
    expect(prob0).not.toBeNull();
    expect(prob0!).toBe((1 - head!.pLoss) * 100);
  });

  test("a threshold AT the engine's own percentile reads back that percentile's complement — exactly", () => {

    const head = simulateForwardPaths({ driftAnnualPct: 12, volAnnualPct: 30, months: 12, paths: 10000, dof: 5, jumps: null, seed: 42 });
    expect(head).not.toBeNull();
    const atP25 = probTotalReturnAtOrAbove({
      driftAnnualPct: 12, volAnnualPct: 30, seed: 42, paths: 10000, thresholdPct: head!.p25Pct,
    });
    const atP50 = probTotalReturnAtOrAbove({
      driftAnnualPct: 12, volAnnualPct: 30, seed: 42, paths: 10000, thresholdPct: head!.p50Pct,
    });
    expect(atP25).not.toBeNull();
    expect(atP50).not.toBeNull();
    expect(atP25!).toBeCloseTo(75, 1);
    expect(atP50!).toBeCloseTo(50, 1);
  });

  test("an extreme-bear drift whose shifted twin leaves the engine's guard band → honest null (never a clamped fake)", () => {

    const out = probTotalReturnAtOrAbove({ driftAnnualPct: -94, volAnnualPct: 30, seed: 42, paths: 10000, thresholdPct: 43 });
    expect(out).toBeNull();

    const inBand = probTotalReturnAtOrAbove({ driftAnnualPct: -94, volAnnualPct: 30, seed: 42, paths: 10000, thresholdPct: 15 });
    expect(inBand).not.toBeNull();
    expect(inBand!).toBeGreaterThanOrEqual(0);
    expect(inBand!).toBeLessThanOrEqual(100);
  });

  test("deterministic: the same call always reproduces the same probability", () => {
    const a = probTotalReturnAtOrAbove({ driftAnnualPct: 18, volAnnualPct: 25, seed: 42, paths: 10000, thresholdPct: 25 });
    const b = probTotalReturnAtOrAbove({ driftAnnualPct: 18, volAnnualPct: 25, seed: 42, paths: 10000, thresholdPct: 25 });
    expect(a).toBe(b);
  });
});

describe("runMonteCarloOutcomePass — compute + persist", () => {
  test("persists ONE row per in-scope ticker with the engines' own deterministic numbers", async () => {
    seedWatch("AAA");
    seedWatch("BBB");
    inputFixtures.set("AAA", usableInput("AAA"));

    inputFixtures.set("BBB", usableInput("BBB", { earningsCagrPct: -8, revenueCagrPct: -5, iiScore: 25 }));

    goalProfileRow = {
      id: "gp1",
      label: "Sankalp",
      startCapital: 5e6,
      startYearKey: null,
      monthlySip: 10000,
      stepUpPct: 10,
      horizonYears: 30,
      targetCorpus: 5e9,
      assumedCagrPct: 22,
      volPct: 20,
      sleeveCorePct: 50,
      sleeveSatellitePct: 50,
      constitutionJson: "{}",
      note: null,
      cashNow: 0,
      taxSlabPct: 30,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const report = await runMonteCarloOutcomePass(AS_OF);

    expect(report).toEqual({
      asOfKey: AS_OF,
      scopeTickers: 2,
      rowsWritten: 2,
      abstained: 0,
      errors: 0,
      capped: false,
    });
    expect(mcRows).toHaveLength(2);
    expect(upsertCreates).toBe(2);
    expect(upsertUpdates).toBe(0);

    for (const ticker of ["AAA", "BBB"]) {
      const row = mcRow(ticker);
      const expected = expectedOutcome(inputFixtures.get(ticker)!);
      const mc = expected.monteCarlo!;

      expect(row).toMatchObject({
        ticker,
        asOfKey: AS_OF,
        horizonMonths: 12,
        baseAnnualPct: mc.driftAnnualPct,
        p10AnnualPct: mc.p10Pct,
        p50AnnualPct: mc.p50Pct,
        p90AnnualPct: mc.p90Pct,
        lossProbPct: mc.pLoss * 100,
        paths: 10000,
        method: MONTE_CARLO_METHOD,
      });

      const requiredPace = requiredCagrLumpsum(5e9, 5e6, 30)!;
      expect(requiredPace).toBeGreaterThan(25.8);
      for (const [threshold, column] of [
        [15, "prob15Pct"],
        [25, "prob25Pct"],
        [requiredPace, "prob43Pct"],
      ] as const) {
        const shifted = (100 + mc.driftAnnualPct) / (1 + threshold / 100) - 100;
        const shiftedRun = simulateForwardPaths({
          driftAnnualPct: shifted,
          volAnnualPct: mc.volPct,
          months: 12,
          paths: 10000,
          dof: 5,
          jumps: null,
          seed: mc.seed,
        });
        expect(shiftedRun).not.toBeNull();
        expect(row[column]).toBe((1 - shiftedRun!.pLoss) * 100);
      }

      expect(row.p10AnnualPct!).toBeLessThanOrEqual(row.p50AnnualPct!);
      expect(row.p50AnnualPct!).toBeLessThanOrEqual(row.p90AnnualPct!);
      expect(row.prob15Pct!).toBeGreaterThanOrEqual(row.prob25Pct!);
      expect(row.prob25Pct!).toBeGreaterThanOrEqual(row.prob43Pct!);

      expect(row.prob43Pct!).toBeLessThanOrEqual(100 - row.lossProbPct!);
    }

    expect("halfKellyPct" in mcRow("AAA")).toBe(false);
    expect("halfKellyPct" in mcRow("BBB")).toBe(false);
  });

  test("idempotent: re-running the SAME day UPDATES in place — never a duplicate", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));

    const first = await runMonteCarloOutcomePass(AS_OF);
    expect(first.rowsWritten).toBe(1);
    const firstP50 = mcRow("AAA").p50AnnualPct;

    inputFixtures.set("AAA", usableInput("AAA", { earningsCagrPct: 4, iiScore: 38 }));
    const second = await runMonteCarloOutcomePass(AS_OF);

    expect(second.rowsWritten).toBe(1);
    expect(mcRows).toHaveLength(1);
    expect(upsertCreates).toBe(1);
    expect(upsertUpdates).toBe(1);
    const expected = expectedOutcome(inputFixtures.get("AAA")!).monteCarlo!;
    expect(mcRow("AAA").p50AnnualPct).toBe(expected.p50Pct);
    expect(mcRow("AAA").p50AnnualPct).not.toBe(firstP50);
  });

  test("a data-poor ticker ABSTAINS honestly — NO row, counted, never a guessed distribution", async () => {
    seedWatch("POOR");
    inputFixtures.set("POOR", poorInput("POOR"));

    const report = await runMonteCarloOutcomePass(AS_OF);

    expect(report).toEqual({
      asOfKey: AS_OF,
      scopeTickers: 1,
      rowsWritten: 0,
      abstained: 1,
      errors: 0,
      capped: false,
    });
    expect(mcRows).toHaveLength(0);
  });

  test("a throwing input is an ERROR (logged, counted) — still no row", async () => {
    seedWatch("BOOM");
    throwingTickers.add("BOOM");

    const report = await runMonteCarloOutcomePass(AS_OF);

    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(0);
    expect(report.errors).toBe(1);
    expect(mcRows).toHaveLength(0);
  });

  test("scope: watchlist + holdings + researched names, de-duplicated, the user's own list first", async () => {
    seedWatch("AAA");
    seedHolding("AAA");
    seedHolding("HHH");
    seedResearch("RRR");
    inputFixtures.set("AAA", usableInput("AAA"));
    inputFixtures.set("HHH", usableInput("HHH"));
    inputFixtures.set("RRR", usableInput("RRR"));

    const scope = await collectMonteCarloOutcomeScope();
    expect(scope).toEqual({
      watchTickers: ["AAA"],
      holdingTickers: ["AAA", "HHH"],
      researchedTickers: ["RRR"],
    });

    const report = await runMonteCarloOutcomePass(AS_OF);
    expect(report.scopeTickers).toBe(3);
    expect(report.rowsWritten).toBe(3);
  });

  test("the runaway pacing guard caps the pass at 300 tickers (engine-refresh pacing)", async () => {

    for (let i = 0; i < 5; i++) {
      seedWatch(`W${String(i).padStart(3, "0")}`);
      inputFixtures.set(`W${String(i).padStart(3, "0")}`, usableInput(`W${String(i).padStart(3, "0")}`));
    }
    for (let i = 0; i < 300; i++) {
      const ticker = `R${String(i).padStart(3, "0")}`;
      seedResearch(ticker);
      inputFixtures.set(ticker, poorInput(ticker));
    }

    const report = await runMonteCarloOutcomePass(AS_OF);

    expect(report.capped).toBe(true);
    expect(report.scopeTickers).toBe(300);
    expect(report.rowsWritten).toBe(5);
    expect(report.abstained).toBe(295);
    expect(mcRows).toHaveLength(5);
    expect(mcRows.every((r) => r.ticker.startsWith("W"))).toBe(true);
  });

  test("every scope list empty while a query errored → the pass FAILS (DB-blip detector, engine-refresh)", async () => {
    seedWatch("AAA");
    failScopeQueries = true;
    await expect(runMonteCarloOutcomePass(AS_OF)).rejects.toThrow(/database unavailable/);
    expect(mcRows).toHaveLength(0);
    expect(isMonteCarloOutcomeRunning()).toBe(false);

    failScopeQueries = false;
    inputFixtures.set("AAA", usableInput("AAA"));
    const report = await runMonteCarloOutcomePass(AS_OF);
    expect(report.rowsWritten).toBe(1);
  });

  test("single-flight: a concurrent second call joins the SAME pass", async () => {
    seedWatch("AAA");
    seedWatch("BBB");
    inputFixtures.set("AAA", usableInput("AAA"));
    inputFixtures.set("BBB", usableInput("BBB"));
    const p1 = runMonteCarloOutcomePass(AS_OF);
    const p2 = runMonteCarloOutcomePass(AS_OF);
    expect(p1).toBe(p2);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(r1.rowsWritten).toBe(2);
    expect(mcRows).toHaveLength(2);
    expect(isMonteCarloOutcomeRunning()).toBe(false);
  });

  test("a malformed asOfKey fails honestly: rejected, nothing written, single-flight released", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    await expect(runMonteCarloOutcomePass("2026-3-9")).rejects.toThrow(/YYYY-MM-DD/);
    expect(mcRows).toHaveLength(0);
    expect(isMonteCarloOutcomeRunning()).toBe(false);

    const report = await runMonteCarloOutcomePass(AS_OF);
    expect(report.rowsWritten).toBe(1);
  });

  test("no asOfKey → defaults to TODAY's IST dateKey (the shared istDateKey helper)", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    const before = istDateKey(new Date());
    const report = await runMonteCarloOutcomePass();
    const after = istDateKey(new Date());

    expect([before, after]).toContain(report.asOfKey);
    expect(report.asOfKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(mcRow("AAA", report.asOfKey).ticker).toBe("AAA");
  });
});

describe("getLatestMonteCarloOutcome — the reader", () => {
  test("returns the LATEST asOfKey row, horizon-filtered, ticker-normalised; null-honest", async () => {
    const day = (k: string) => new Date(Date.parse(`${k}T18:00:00Z`));
    mcRows.push(
      {
        id: "m0", ticker: "AAA", asOfKey: DAY_BEFORE, horizonMonths: 12,
        baseAnnualPct: 12, p10AnnualPct: -8, p50AnnualPct: 12, p90AnnualPct: 34,
        lossProbPct: 27.6, prob15Pct: 41, prob25Pct: 28, prob43Pct: 12,
        paths: 10000, method: "student-t", createdAt: day(DAY_BEFORE),
      },
      {
        id: "m1", ticker: "AAA", asOfKey: AS_OF, horizonMonths: 12,
        baseAnnualPct: 13, p10AnnualPct: -7, p50AnnualPct: 13, p90AnnualPct: 35,
        lossProbPct: 25.1, prob15Pct: 43, prob25Pct: 29, prob43Pct: 13,
        paths: 10000, method: "student-t", createdAt: day(AS_OF),
      },
      {
        id: "m2", ticker: "AAA", asOfKey: "2026-03-11", horizonMonths: 24,
        baseAnnualPct: 9, p10AnnualPct: -20, p50AnnualPct: 9, p90AnnualPct: 44,
        lossProbPct: 31, prob15Pct: 38, prob25Pct: 25, prob43Pct: 10,
        paths: 10000, method: "student-t", createdAt: day("2026-03-11"),
      },
    );

    const latest = await getLatestMonteCarloOutcome("AAA");
    expect(latest).not.toBeNull();
    expect(latest!.asOfKey).toBe(AS_OF);
    expect(latest!.p50AnnualPct).toBe(13);

    expect("halfKellyPct" in latest!).toBe(false);
    expect(latest!.method).toBe("student-t");
    expect(latest!.createdAt).toBe(day(AS_OF).toISOString());

    const h24 = await getLatestMonteCarloOutcome("AAA", 24);
    expect(h24!.asOfKey).toBe("2026-03-11");

    const lower = await getLatestMonteCarloOutcome("aaa");
    expect(lower!.ticker).toBe("AAA");

    expect(await getLatestMonteCarloOutcome("ZZZ")).toBeNull();
    expect(await getLatestMonteCarloOutcome("  ")).toBeNull();

    mcRows = [];
    expect(await getLatestMonteCarloOutcome("AAA")).toBeNull();
  });

  test("the reader the pass feeds: after a pass, the latest row is the pass's row", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    await runMonteCarloOutcomePass(DAY_BEFORE);
    await runMonteCarloOutcomePass(AS_OF);
    const latest = await getLatestMonteCarloOutcome("AAA");
    expect(latest!.asOfKey).toBe(AS_OF);
    const expected = expectedOutcome(inputFixtures.get("AAA")!).monteCarlo!;
    expect(latest!.p90AnnualPct).toBe(expected.p90Pct);
    expect(latest!.lossProbPct).toBe(expected.pLoss * 100);
  });
});

describe("the 21:30 IST due window", () => {
  test("minutes since midnight IST (the IST clock)", () => {

    expect(istMinutesSinceMidnightIST(new Date("2026-03-10T15:00:00Z"))).toBe(1230);

    expect(istMinutesSinceMidnightIST(new Date("2026-03-10T16:00:00Z"))).toBe(1290);

    expect(istMinutesSinceMidnightIST(new Date("2026-03-10T01:00:00Z"))).toBe(390);
  });

  test("due only from 21:30 IST onward — through the day, then the next day resets", () => {
    expect(isMonteCarloOutcomeDue(new Date("2026-03-10T15:59:00Z"))).toBe(false);
    expect(isMonteCarloOutcomeDue(new Date("2026-03-10T16:01:00Z"))).toBe(true);
    expect(isMonteCarloOutcomeDue(new Date("2026-03-10T18:29:00Z"))).toBe(true);
    expect(isMonteCarloOutcomeDue(new Date("2026-03-11T01:00:00Z"))).toBe(false);
  });
});

describe("monteCarloOutcomeSchedTick — the completion-marker logic (deliberately NOT auto-fetch-gated)", () => {

  const AFTER_DUE = new Date("2026-03-10T16:01:00Z");
  const BEFORE_DUE = new Date("2026-03-10T15:59:00Z");
  const LATER_SAME_DAY = new Date("2026-03-10T17:30:00Z");

  test("stale marker + due → the scheduled pass runs and the day is marked complete", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    await monteCarloOutcomeSchedTick(AFTER_DUE);
    expect(mcRows).toHaveLength(1);
    expect(mcRows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.asOfKey))).toBe(true);
    expect(await getMcOutcomeCompletedDate()).toBe("2026-03-10");
    expect(settingUpserts).toBe(1);
    expect(MC_OUTCOME_COMPLETED_DATE_SETTING).toBe("monteCarloOutcome.completedDate");
  });

  test("the day is ALREADY covered → no run (the marker is the idempotency gate)", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    appSettingRows = [{ key: MC_OUTCOME_COMPLETED_DATE_SETTING, value: "2026-03-10" }];
    await monteCarloOutcomeSchedTick(LATER_SAME_DAY);
    expect(mcRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
  });

  test("before the due window → no run even with a stale marker", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    await monteCarloOutcomeSchedTick(BEFORE_DUE);
    expect(mcRows).toHaveLength(0);
    expect(await getMcOutcomeCompletedDate()).toBeNull();
  });

  test("an all-abstain day → NO marker (the heartbeat honestly retries, pit-freeze's rule)", async () => {
    seedWatch("POOR");
    inputFixtures.set("POOR", poorInput("POOR"));
    await monteCarloOutcomeSchedTick(AFTER_DUE);
    expect(mcRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
    expect(await getMcOutcomeCompletedDate()).toBeNull();

    inputFixtures.set("POOR", usableInput("POOR"));
    await monteCarloOutcomeSchedTick(LATER_SAME_DAY);
    expect(mcRows).toHaveLength(1);
    expect(await getMcOutcomeCompletedDate()).toBe("2026-03-10");
  });

  test("EMPTY scope → no marker (the anomaly rule — the heartbeat honestly retries)", async () => {
    await monteCarloOutcomeSchedTick(AFTER_DUE);
    expect(mcRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
    expect(await getMcOutcomeCompletedDate()).toBeNull();
  });

  test("a later heartbeat the SAME day does not duplicate the pass (marker holds)", async () => {
    seedWatch("AAA");
    inputFixtures.set("AAA", usableInput("AAA"));
    await monteCarloOutcomeSchedTick(AFTER_DUE);
    expect(mcRows).toHaveLength(1);
    expect(upsertCreates).toBe(1);
    await monteCarloOutcomeSchedTick(LATER_SAME_DAY);
    expect(mcRows).toHaveLength(1);
    expect(upsertCreates).toBe(1);
    expect(settingUpserts).toBe(1);
  });
});

describe("exports", () => {
  test("the scheduler arm symbol exists (the orchestrator arms it in instrumentation — never CALLED here, no stray timers)", () => {
    expect(typeof ensureMonteCarloOutcomeScheduler).toBe("function");
    expect(MONTE_CARLO_METHOD).toBe("student-t");
  });
});
