import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { FundScenarioNavPoint } from "../../src/lib/engine/fund-scenario-mc";

interface WatchFixture {
  id: string;
  ticker: string;
  name: string;
  kind: string;
  addedAt: Date;
}

interface FundFixture {
  id: string;
  schemeName: string;

  category?: string | null;

  amfiCode?: string | null;
}

interface ProjectionFixture {
  id: string;
  fundId: string;
  schemeName: string;
  json: string;
  computedAt: Date;
}

interface NavFixture {
  id: string;
  fundId: string;
  dateKey: string;
  nav: number;
}

interface ScenarioRowFixture {
  id: string;
  fundKey: string;
  asOfKey: string;
  horizonYears: number;
  mode: string;
  p10FinalPct: number | null;
  p50FinalPct: number | null;
  p90FinalPct: number | null;
  successProbPct: number | null;
  method: string;
  createdAt: Date;
}

let watchRows: WatchFixture[] = [];
let fundRows: FundFixture[] = [];
let projectionRows: ProjectionFixture[] = [];
let navRows: NavFixture[] = [];

let scenarioRows: ScenarioRowFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

let goalProfileRows: Array<Record<string, unknown> & { id: string; isActive: boolean; createdAt: Date; updatedAt: Date }> = [];
let goalProfileLogRows: Array<Record<string, unknown>> = [];

let mfDividendRows: Array<{ amfiCode: string; exDateKey: string; dividendPerUnit: number }> = [];

let failGoalRead = false;

let failFundReads = new Set<string>();

let failScenarioRead = false;
let upsertCreates = 0;
let upsertUpdates = 0;
let settingUpserts = 0;

const fakeDb = {
  watchlistItem: {
    findMany: async (args?: { where?: { kind?: string }; orderBy?: { addedAt?: string } }) => {
      const rows = watchRows.filter((w) => !args?.where?.kind || w.kind === args.where.kind);
      if (args?.orderBy?.addedAt === "asc") {
        rows.sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime());
      }
      return rows.map((w) => ({ ticker: w.ticker }));
    },
  },
  mutualFund: {
    findUnique: async (args: { where: { id: string } }) => {
      if (failFundReads.has(args.where.id)) throw new Error("db blip: mutualFund unavailable");
      const f = fundRows.find((x) => x.id === args.where.id);
      return f ? { id: f.id, schemeName: f.schemeName, amfiCode: f.amfiCode ?? null, category: f.category ?? null } : null;
    },

    findMany: async (args: {
      where?: { category?: string; id?: { not?: string } };
      select?: unknown;
      take?: number;
      orderBy?: { id?: string };
    }) => {
      let rows = fundRows.filter(
        (f) =>
          (args.where?.category === undefined || (f.category ?? null) === args.where.category) &&
          (args.where?.id?.not === undefined ? true : f.id !== args.where.id.not),
      );
      if (args.orderBy?.id === "asc") {
        rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      }
      if (args.take !== undefined) rows = rows.slice(0, args.take);
      return rows.map((f) => ({ id: f.id, amfiCode: f.amfiCode ?? null }));
    },
  },

  mfDividendEvent: {
    findMany: async (args: { where: { amfiCode: string }; orderBy?: unknown; select?: unknown }) =>
      mfDividendRows
        .filter((r) => r.amfiCode === args.where.amfiCode)
        .map((r) => ({ exDateKey: r.exDateKey, dividendPerUnit: r.dividendPerUnit })),
  },
  fundProjection: {
    findUnique: async (args: { where: { fundId: string } }) => {
      const p = projectionRows.find((x) => x.fundId === args.where.fundId);
      return p ? { json: p.json } : null;
    },
  },
  fundNavPoint: {
    findMany: async (args: { where: { fundId: string }; orderBy?: { dateKey?: string }; take?: number }) => {
      let rows = navRows.filter((r) => r.fundId === args.where.fundId).map((r) => ({ dateKey: r.dateKey, nav: r.nav }));

      if (args.orderBy?.dateKey === "desc") {
        rows.sort((a, b) => (a.dateKey > b.dateKey ? -1 : a.dateKey < b.dateKey ? 1 : 0));
      } else if (args.orderBy?.dateKey === "asc") {
        rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      }
      if (args.take !== undefined) rows = rows.slice(0, args.take);
      return rows;
    },
  },

  fundScenarioOutcome: {
    upsert: async (args: {
      where: {
        fundKey_asOfKey_horizonYears_mode: { fundKey: string; asOfKey: string; horizonYears: number; mode: string };
      };
      create: Omit<ScenarioRowFixture, "id">;
      update: Partial<Omit<ScenarioRowFixture, "id">>;
    }) => {
      const { fundKey, asOfKey, horizonYears, mode } = args.where.fundKey_asOfKey_horizonYears_mode;
      const existing = scenarioRows.find(
        (r) => r.fundKey === fundKey && r.asOfKey === asOfKey && r.horizonYears === horizonYears && r.mode === mode,
      );
      if (existing) {
        upsertUpdates++;
        Object.assign(existing, args.update);
        return { ...existing };
      }
      upsertCreates++;
      const row: ScenarioRowFixture = { id: `s${scenarioRows.length}`, ...args.create };
      scenarioRows.push(row);
      return { ...row };
    },
    findMany: async (args: {
      where: { fundKey: string };
      orderBy?: Array<{ asOfKey?: string; horizonYears?: string; mode?: string }>;
    }) => {
      if (failScenarioRead) throw new Error("db blip: fundScenarioOutcome unavailable");
      const rows = scenarioRows.filter((r) => r.fundKey === args.where.fundKey);
      rows.sort((a, b) => {
        if (a.asOfKey !== b.asOfKey) return a.asOfKey > b.asOfKey ? -1 : 1;
        if (a.horizonYears !== b.horizonYears) return a.horizonYears - b.horizonYears;
        return a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0;
      });
      return rows.map((r) => ({
        asOfKey: r.asOfKey,
        horizonYears: r.horizonYears,
        mode: r.mode,
        p10FinalPct: r.p10FinalPct,
        p50FinalPct: r.p50FinalPct,
        p90FinalPct: r.p90FinalPct,
        successProbPct: r.successProbPct,
        method: r.method,
      }));
    },
  },

  goalProfile: {
    findFirst: async (args?: { where?: { isActive?: boolean }; orderBy?: { createdAt?: string } }) => {
      if (failGoalRead) throw new Error("db blip: goalProfile unavailable");
      const rows = goalProfileRows.filter((r) => (args?.where?.isActive === undefined ? true : r.isActive === args.where.isActive));
      rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return rows.length ? { ...rows[rows.length - 1] } : null;
    },
    create: async (args: { data: Record<string, unknown> }) => {
      const now = new Date();
      const row = { id: `gp${goalProfileRows.length}`, ...args.data, isActive: true, createdAt: now, updatedAt: now } as Record<string, unknown> & { id: string; isActive: boolean; createdAt: Date; updatedAt: Date };
      goalProfileRows.push(row);
      return { ...row };
    },
  },
  goalProfileLog: {
    create: async (args: { data: Record<string, unknown> }) => {
      goalProfileLogRows.push({ id: `gpl${goalProfileLogRows.length}`, ...args.data });
      return { id: `gpl${goalProfileLogRows.length - 1}`, ...args.data };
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
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

for (const poisoned of [
  require.resolve("@/lib/db"),
  require.resolve("../../src/lib/goal-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const GOAL_SERVICE_PATH = require.resolve("../../src/lib/goal-service");
const goalServiceFresh = (await import(GOAL_SERVICE_PATH + "?iso=fund-scenario-goal-rebind")) as typeof import("../../src/lib/goal-service");
mock.module("@/lib/goal-service", () => goalServiceFresh);
mock.module(GOAL_SERVICE_PATH, () => goalServiceFresh);

for (const poisoned of [require.resolve("@/lib/market-data/mf-dividend-history")]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const MF_DIVIDEND_PATH = require.resolve("../../src/lib/market-data/mf-dividend-history");
const mfDividendHistoryFresh = (await import(
  MF_DIVIDEND_PATH + "?iso=fund-scenario-mfdividend-rebind"
)) as typeof import("../../src/lib/market-data/mf-dividend-history");
mock.module("@/lib/market-data/mf-dividend-history", () => mfDividendHistoryFresh);
mock.module(MF_DIVIDEND_PATH, () => mfDividendHistoryFresh);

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

const { simulateFundScenarioOutcomes, FUND_SCENARIO_HORIZON_YEARS, FUND_SCENARIO_METHOD } = await import(
  "../../src/lib/engine/fund-scenario-mc"
);

const { requiredCagrWithProgram } = await import("../../src/lib/engine/goal-math");

const { istDateKey } = await import("../../src/lib/market-data/market-indicators");

const SUT_PATH = require.resolve("../../src/lib/market-data/fund-scenario-service");
const SUT_FRESH = SUT_PATH + "?iso=fund-scenario-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/fund-scenario-service");
const {
  runFundScenarioPass,
  getFundScenarioOutcomes,
  fundScenarioSchedTick,
  isFundScenarioDue,
  istMinutesSinceMidnight,
  getFundScenarioCompletedDate,
  isFundScenarioRunning,
  ensureFundScenarioScheduler,
  FUND_SCENARIO_COMPLETED_DATE_SETTING,
} = svc;

const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => {
    throw new Error("fund-scenario pass must be 100% local compute — a network call happened");
  }) as unknown as typeof globalThis.fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const AS_OF = "2026-03-10";
const DAY_BEFORE = "2026-03-09";
const FUND_ID = "fund-aaa";
const N_PATHS = 600;

function seedFromFundKey(fundKey: string): number {
  let h = 5381;
  for (let i = 0; i < fundKey.length; i++) {
    h = ((h << 5) + h + fundKey.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}

function monthEndKey(year: number, month1based: number): string {
  const lastDay = new Date(Date.UTC(year, month1based, 0)).getUTCDate();
  return `${year}-${String(month1based).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

const WIGGLE = [0.03, 0.005, -0.02, 0.012, -0.008, 0.018, -0.004, 0.022, -0.014, 0.002, -0.024, 0.009];

function seedNavHistory(fundId: string, nMonths = 120): void {
  let y = 2015;
  let m = 1;
  let nav = 100;
  for (let i = 0; i < nMonths; i++) {
    if (i > 0) nav *= 1.011 * (1 + WIGGLE[i % 12]);
    navRows.push({ id: `n${navRows.length}`, fundId, dateKey: monthEndKey(y, m), nav });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
}

function seedWatchFund(fundId: string): void {
  watchRows.push({
    id: `w${watchRows.length}`,
    ticker: fundId,
    name: `${fundId} scheme`,
    kind: "FUND",
    addedAt: new Date(Date.UTC(2026, 0, 1 + watchRows.length)),
  });
}

function seedFund(fundId: string, schemeName = `${fundId} Flexi Cap Fund`): void {
  fundRows.push({ id: fundId, schemeName });
}

function seedProjection(fundId: string, basePct: number | null): void {
  const existing = projectionRows.find((p) => p.fundId === fundId);
  const json = JSON.stringify({ basePct });
  if (existing) {
    existing.json = json;
    return;
  }
  projectionRows.push({
    id: `p${projectionRows.length}`,
    fundId,
    schemeName: `${fundId} Flexi Cap Fund`,
    json,
    computedAt: new Date(Date.UTC(2026, 2, 10, 15, 0, 0)),
  });
}

function seedHealthyFund(fundId = FUND_ID, basePct = 13.5): void {
  seedWatchFund(fundId);
  seedFund(fundId);
  seedProjection(fundId, basePct);
  seedNavHistory(fundId, 120);
}

function expectedOutcome(fundId: string, basePct: number, nPaths = N_PATHS, goalPaceAnnualPct: number | null = null) {
  const navPoints: FundScenarioNavPoint[] = navRows
    .filter((r) => r.fundId === fundId)
    .map((r) => ({ dateKey: r.dateKey, nav: r.nav }))
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  const result = simulateFundScenarioOutcomes({
    navPoints,
    basePct,
    horizons: FUND_SCENARIO_HORIZON_YEARS,
    nPaths,
    seed: seedFromFundKey(fundId),
    goalPaceAnnualPct,
  });
  if (!result.usable) throw new Error("fixture must yield a usable scenario result");
  return result;
}

function goalPaceOfProfile(): number | null {
  const p = goalProfileRows[0];
  if (!p) return null;
  return requiredCagrWithProgram({
    startCapital: p.startCapital as number,
    monthlySip: p.monthlySip as number,
    stepUpPct: p.stepUpPct as number,
    horizonYears: p.horizonYears as number,
    targetCorpus: p.targetCorpus as number,
    assumedCagrPct: p.assumedCagrPct as number,
    volPct: p.volPct as number,
  });
}

function scenarioRow(fundKey: string, horizonYears: number, mode: string, asOfKey = AS_OF): ScenarioRowFixture {
  const row = scenarioRows.find(
    (r) => r.fundKey === fundKey && r.asOfKey === asOfKey && r.horizonYears === horizonYears && r.mode === mode,
  );
  if (!row) throw new Error(`no FundScenarioOutcome row for ${fundKey}@${asOfKey} ${horizonYears}y ${mode}`);
  return row;
}

beforeEach(() => {
  watchRows = [];
  fundRows = [];
  projectionRows = [];
  navRows = [];
  scenarioRows = [];
  appSettingRows = [];
  goalProfileRows = [];
  goalProfileLogRows = [];
  mfDividendRows = [];
  failGoalRead = false;
  failFundReads = new Set();
  failScenarioRead = false;
  upsertCreates = 0;
  upsertUpdates = 0;
  settingUpserts = 0;

  const g = globalThis as unknown as {
    __fundScenario?: { running: boolean; inFlight: Promise<unknown> | null; timerArmed: boolean };
  };
  if (g.__fundScenario) {
    g.__fundScenario.running = false;
    g.__fundScenario.inFlight = null;
    g.__fundScenario.timerArmed = false;
  }
});

describe("runFundScenarioPass — compute + persist", () => {
  test("persists ONE row per Rule-8 horizon × mode with the engine's own seeded numbers", async () => {
    seedHealthyFund();

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.asOfKey).toBe(AS_OF);
    expect(report.funds).toBe(1);
    expect(report.rowsWritten).toBe(20);
    expect(report.abstained).toBe(0);
    expect(report.errors).toEqual([]);
    expect(report.abstentions).toEqual([]);
    expect(report.ranAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(scenarioRows).toHaveLength(20);
    expect(upsertCreates).toBe(20);
    expect(upsertUpdates).toBe(0);

    const sorted = [...scenarioRows].sort(
      (a, b) => a.horizonYears - b.horizonYears || (a.mode < b.mode ? -1 : 1),
    );
    const expectedPairs: Array<[number, string]> = [];
    for (const h of FUND_SCENARIO_HORIZON_YEARS) {
      expectedPairs.push([h, "LUMPSUM"], [h, "SIP"]);
    }
    expect(sorted.map((r) => [r.horizonYears, r.mode])).toEqual(expectedPairs);
    expect(sorted.every((r) => r.fundKey === FUND_ID && r.asOfKey === AS_OF)).toBe(true);

    const goalPace = goalPaceOfProfile();
    expect(goalPace).not.toBeNull();
    expect(goalProfileRows).toHaveLength(1);
    const expected = expectedOutcome(FUND_ID, 13.5, N_PATHS, goalPace);
    expect(expected.outcomes).toHaveLength(20);
    for (const o of expected.outcomes) {
      expect(scenarioRow(FUND_ID, o.horizonYears, o.mode)).toMatchObject({
        fundKey: FUND_ID,
        asOfKey: AS_OF,
        horizonYears: o.horizonYears,
        mode: o.mode,
        p10FinalPct: o.p10FinalPct,
        p50FinalPct: o.p50FinalPct,
        p90FinalPct: o.p90FinalPct,
        successProbPct: o.successProbPct,
        method: FUND_SCENARIO_METHOD,
      });

      const row = scenarioRow(FUND_ID, o.horizonYears, o.mode);
      expect(row.p10FinalPct!).toBeLessThanOrEqual(row.p50FinalPct!);
      expect(row.p50FinalPct!).toBeLessThanOrEqual(row.p90FinalPct!);
    }
  });

  test("W2.2 honest degrade: a goal-read failure leaves successProbPct NULL everywhere — never invented", async () => {
    watchRows = [{ id: "w1", ticker: FUND_ID, name: "Fixture Fund", kind: "FUND", addedAt: new Date("2026-01-01") }];
    fundRows = [{ id: FUND_ID, schemeName: "Fixture Flexi Cap Fund" }];
    projectionRows = [{ id: "p1", fundId: FUND_ID, schemeName: "Fixture Flexi Cap Fund", json: JSON.stringify({ basePct: 13.5 }), computedAt: new Date() }];
    seedNavHistory(FUND_ID, 120);
    failGoalRead = true;

    const res = await runFundScenarioPass({ asOfKey: AS_OF });
    expect(res.rowsWritten).toBe(20);
    expect(res.errors).toHaveLength(0);

    for (const row of scenarioRows) {
      expect(row.p10FinalPct).not.toBeNull();
      expect(row.successProbPct).toBeNull();
    }
    expect(goalProfileRows).toHaveLength(0);
  });

  test("idempotent: re-running the SAME day UPDATES in place — never a duplicate", async () => {
    seedHealthyFund(FUND_ID, 13.5);

    const first = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(first.rowsWritten).toBe(20);
    const firstP50 = scenarioRow(FUND_ID, 25, "SIP").p50FinalPct;

    seedProjection(FUND_ID, 9);
    const second = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(second.rowsWritten).toBe(20);
    expect(scenarioRows).toHaveLength(20);
    expect(upsertCreates).toBe(20);
    expect(upsertUpdates).toBe(20);

    const expected = expectedOutcome(FUND_ID, 9, N_PATHS, goalPaceOfProfile());
    for (const o of expected.outcomes) {
      const row = scenarioRow(FUND_ID, o.horizonYears, o.mode);
      expect(row.p10FinalPct).toBe(o.p10FinalPct);
      expect(row.p50FinalPct).toBe(o.p50FinalPct);
      expect(row.p90FinalPct).toBe(o.p90FinalPct);
    }
    expect(scenarioRow(FUND_ID, 25, "SIP").p50FinalPct).not.toBe(firstP50);
  });

  test("a thin-history fund ABSTAINS honestly — NO row, counted, with the engine's reason", async () => {
    seedWatchFund("fund-thin");
    seedFund("fund-thin");
    seedProjection("fund-thin", 12);
    seedNavHistory("fund-thin", 20);

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.funds).toBe(1);
    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(1);
    expect(report.errors).toEqual([]);
    expect(report.abstentions).toHaveLength(1);
    const a = report.abstentions[0]!;
    expect(a.fundKey).toBe("fund-thin");
    expect(a.schemeName).toBe("fund-thin Flexi Cap Fund");
    expect(a.reason).toContain("insufficient NAV history");
    expect(a.reason).toContain("only 20 month-end NAVs stored");
    expect(a.reason).toContain("needs 37");
    expect(scenarioRows).toHaveLength(0);
  });

  test("no stored base case → the service abstains BEFORE the engine (nothing to measure against)", async () => {

    seedWatchFund("fund-nobase");
    seedFund("fund-nobase");
    seedNavHistory("fund-nobase", 120);

    seedWatchFund("fund-nullbase");
    seedFund("fund-nullbase");
    seedProjection("fund-nullbase", null);
    seedNavHistory("fund-nullbase", 120);

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.funds).toBe(2);
    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(2);
    for (const a of report.abstentions) {
      expect(a.reason).toContain("no stored base-case projection yet");
    }
    expect(scenarioRows).toHaveLength(0);
  });

  test("a watchlist entry that resolves to no stored fund row abstains honestly", async () => {
    seedWatchFund("fund-ghost");

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.funds).toBe(1);
    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(1);
    const a = report.abstentions[0]!;
    expect(a.fundKey).toBe("fund-ghost");
    expect(a.schemeName).toBe("fund-ghost");
    expect(a.reason).toContain("does not resolve to a stored fund row");
    expect(scenarioRows).toHaveLength(0);
  });

  test("a throwing fund read is an ERROR (logged, counted) — the pass survives, still no row", async () => {
    seedWatchFund("fund-boom");
    failFundReads.add("fund-boom");
    seedHealthyFund();

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.funds).toBe(2);
    expect(report.rowsWritten).toBe(20);
    expect(report.abstained).toBe(0);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toContain("fund-boom");
    expect(isFundScenarioRunning()).toBe(false);
  });

  test("no asOfKey → defaults to TODAY's IST dateKey (the shared istDateKey helper)", async () => {
    seedHealthyFund();
    const before = istDateKey(new Date());
    const report = await runFundScenarioPass({ nPaths: N_PATHS });
    const after = istDateKey(new Date());

    expect([before, after]).toContain(report.asOfKey);
    expect(report.asOfKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(scenarioRow(FUND_ID, 5, "LUMPSUM", report.asOfKey).fundKey).toBe(FUND_ID);
  });

  test("a malformed asOfKey fails honestly: rejected BEFORE the latch, nothing written, single-flight released", async () => {
    seedHealthyFund();
    await expect(runFundScenarioPass({ asOfKey: "2026-3-9" })).rejects.toThrow(/YYYY-MM-DD/);
    expect(scenarioRows).toHaveLength(0);
    expect(isFundScenarioRunning()).toBe(false);

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(20);
  });
});

describe("getFundScenarioOutcomes — the reader", () => {
  test("returns the LATEST computed day only (never mixes days), with the engine's own numbers", async () => {
    seedHealthyFund();
    await runFundScenarioPass({ asOfKey: DAY_BEFORE, nPaths: N_PATHS });
    await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(scenarioRows).toHaveLength(40);

    const out = await getFundScenarioOutcomes(FUND_ID);
    expect(out.fundKey).toBe(FUND_ID);
    expect(out.asOfKey).toBe(AS_OF);
    expect(out.method).toBe(FUND_SCENARIO_METHOD);
    expect(out.outcomes).toHaveLength(20);

    const expected = expectedOutcome(FUND_ID, 13.5, N_PATHS, goalPaceOfProfile());
    const expectedPairs: Array<[number, string]> = [];
    for (const h of FUND_SCENARIO_HORIZON_YEARS) {
      expectedPairs.push([h, "LUMPSUM"], [h, "SIP"]);
    }
    expect(out.outcomes.map((o) => [o.horizonYears, o.mode])).toEqual(expectedPairs);
    for (const o of expected.outcomes) {
      const got = out.outcomes.find((x) => x.horizonYears === o.horizonYears && x.mode === o.mode)!;
      expect(got.p10FinalPct).toBe(o.p10FinalPct);
      expect(got.p50FinalPct).toBe(o.p50FinalPct);
      expect(got.p90FinalPct).toBe(o.p90FinalPct);
      expect(got.successProbPct).toBe(o.successProbPct);
    }
  });

  test("honest empty shape when nothing was ever computed for the fund", async () => {
    const out = await getFundScenarioOutcomes("fund-unknown");
    expect(out).toEqual({ fundKey: "fund-unknown", asOfKey: null, method: null, outcomes: [] });
  });

  test("a read failure returns the honest empty shape — never a fabricated outcome set", async () => {
    seedHealthyFund();
    await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(scenarioRows).toHaveLength(20);
    failScenarioRead = true;
    const out = await getFundScenarioOutcomes(FUND_ID);
    expect(out).toEqual({ fundKey: FUND_ID, asOfKey: null, method: null, outcomes: [] });
  });
});

describe("no network — the pass is 100% local compute", () => {
  test("the pass + the reader complete with global fetch POISONED (no fetch path exists to trip)", async () => {
    seedHealthyFund();
    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(20);
    const out = await getFundScenarioOutcomes(FUND_ID);
    expect(out.outcomes).toHaveLength(20);
  });
});

describe("the 21:30 IST due window", () => {
  test("minutes since midnight IST (the IST clock)", () => {

    expect(istMinutesSinceMidnight(new Date("2026-03-10T15:59:00Z"))).toBe(1289);

    expect(istMinutesSinceMidnight(new Date("2026-03-10T16:00:00Z"))).toBe(1290);

    expect(istMinutesSinceMidnight(new Date("2026-03-10T01:00:00Z"))).toBe(390);
  });

  test("due only from 21:30 IST onward — through the day, then the next day resets", () => {
    expect(isFundScenarioDue(new Date("2026-03-10T15:59:00Z"))).toBe(false);
    expect(isFundScenarioDue(new Date("2026-03-10T16:01:00Z"))).toBe(true);
    expect(isFundScenarioDue(new Date("2026-03-10T18:29:00Z"))).toBe(true);
    expect(isFundScenarioDue(new Date("2026-03-11T01:00:00Z"))).toBe(false);
  });
});

describe("fundScenarioSchedTick — the completion-marker logic (deliberately NOT auto-fetch-gated)", () => {

  const AFTER_DUE = new Date("2026-03-10T16:01:00Z");
  const LATER_SAME_DAY = new Date("2026-03-10T17:30:00Z");

  test("stale marker + due → the scheduled pass runs and the day is marked complete", async () => {
    seedHealthyFund();
    await fundScenarioSchedTick(AFTER_DUE);
    expect(scenarioRows).toHaveLength(20);
    expect(scenarioRows.every((r) => r.asOfKey === "2026-03-10")).toBe(true);
    expect(await getFundScenarioCompletedDate()).toBe("2026-03-10");
    expect(settingUpserts).toBe(1);
    expect(FUND_SCENARIO_COMPLETED_DATE_SETTING).toBe("fundScenarios.completedDate");
  });

  test("the day is ALREADY covered → no run (the marker is the idempotency gate)", async () => {
    seedHealthyFund();
    appSettingRows = [{ key: FUND_SCENARIO_COMPLETED_DATE_SETTING, value: "2026-03-10" }];
    await fundScenarioSchedTick(LATER_SAME_DAY);
    expect(scenarioRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
  });

  test("an all-abstained day → NO marker (the heartbeat honestly retries); data lands later the SAME evening → the retry persists it", async () => {

    seedWatchFund("fund-thin");
    seedFund("fund-thin");
    seedProjection("fund-thin", 12);
    seedNavHistory("fund-thin", 20);
    await fundScenarioSchedTick(AFTER_DUE);
    expect(scenarioRows).toHaveLength(0);
    expect(settingUpserts).toBe(0);
    expect(await getFundScenarioCompletedDate()).toBeNull();

    navRows = navRows.filter((r) => r.fundId !== "fund-thin");
    seedNavHistory("fund-thin", 120);
    await fundScenarioSchedTick(LATER_SAME_DAY);
    expect(scenarioRows).toHaveLength(20);
    expect(await getFundScenarioCompletedDate()).toBe("2026-03-10");
  });
});

describe("exports", () => {
  test("the scheduler arm symbol exists (the orchestrator arms it in instrumentation — never CALLED here, no stray timers)", () => {
    expect(typeof ensureFundScenarioScheduler).toBe("function");
    expect(typeof isFundScenarioRunning).toBe("function");
  });
});

describe("runFundScenarioPass — the Wave 4.3 pooled lane (a thin fund borrows its category's strength)", () => {

  function seedThinFund(fundId: string, category: string, nMonths = 24): void {
    seedWatchFund(fundId);
    fundRows.push({ id: fundId, schemeName: `${fundId} Mid Cap Fund`, category, amfiCode: null });
    seedProjection(fundId, 12);
    seedNavHistory(fundId, nMonths);
  }

  function seedPeer(peerId: string, category: string, nMonths = 48, amfiCode: string | null = null): void {
    fundRows.push({ id: peerId, schemeName: `${peerId} peer`, category, amfiCode });
    let y = 2021;
    let m = 1;
    let nav = 100;
    for (let i = 0; i < nMonths; i++) {
      if (i > 0) nav *= 1.012 * (1 + WIGGLE[i % 12] * 0.5);
      navRows.push({ id: `n${navRows.length}`, fundId: peerId, dateKey: monthEndKey(y, m), nav });
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
  }

  function expectedPooledOutcome(fundId: string, peerIds: string[], basePct = 12) {
    const navPoints: FundScenarioNavPoint[] = navRows
      .filter((r) => r.fundId === fundId)
      .map((r) => ({ dateKey: r.dateKey, nav: r.nav }))
      .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
    const pooledPeerNavPoints = peerIds.map((pid) =>
      navRows
        .filter((r) => r.fundId === pid)
        .map((r) => ({ dateKey: r.dateKey, nav: r.nav }))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
    );
    const result = simulateFundScenarioOutcomes({
      navPoints,
      basePct,
      horizons: FUND_SCENARIO_HORIZON_YEARS,
      nPaths: N_PATHS,
      seed: seedFromFundKey(fundId),
      goalPaceAnnualPct: goalPaceOfProfile(),
      pooledPeerNavPoints,
    });
    if (!result.usable) throw new Error("fixture must yield a usable pooled scenario result");
    return result;
  }

  test("a 24-month fund with 3 same-category peers → the POOLED run persists method 'regime-mc-pooled', numbers = the engine's own", async () => {
    const CATEGORY = "Equity: Mid Cap Fund";
    seedThinFund("fund-thin-pooled", CATEGORY);
    seedPeer("peer-a", CATEGORY);
    seedPeer("peer-b", CATEGORY);
    seedPeer("peer-c", CATEGORY);

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.funds).toBe(1);
    expect(report.rowsWritten).toBe(20);
    expect(report.abstained).toBe(0);
    expect(report.errors).toEqual([]);

    expect(scenarioRows).toHaveLength(20);
    expect(scenarioRows.every((r) => r.method === "regime-mc-pooled")).toBe(true);

    const expected = expectedPooledOutcome("fund-thin-pooled", ["peer-a", "peer-b", "peer-c"]);
    expect(expected.modelSource).toBe("category-pooled");
    for (const o of expected.outcomes) {
      expect(scenarioRow("fund-thin-pooled", o.horizonYears, o.mode)).toMatchObject({
        p10FinalPct: o.p10FinalPct,
        p50FinalPct: o.p50FinalPct,
        p90FinalPct: o.p90FinalPct,
        successProbPct: o.successProbPct,
        method: "regime-mc-pooled",
      });
    }
  });

  test("a SUFFICIENT fund never reads the peers (its own fit wins, method stays 'regime-mc')", async () => {
    const CATEGORY = "Equity: Flexi Cap Fund";
    seedHealthyFund(FUND_ID, 13.5);

    seedPeer("peer-x", CATEGORY);
    seedPeer("peer-y", CATEGORY);
    seedPeer("peer-z", CATEGORY);

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(20);
    expect(scenarioRows.every((r) => r.method === "regime-mc")).toBe(true);
    const goalPace = goalPaceOfProfile();
    const expected = expectedOutcome(FUND_ID, 13.5, N_PATHS, goalPace);
    for (const o of expected.outcomes) {
      expect(scenarioRow(FUND_ID, o.horizonYears, o.mode)).toMatchObject({
        p10FinalPct: o.p10FinalPct,
        p50FinalPct: o.p50FinalPct,
        p90FinalPct: o.p90FinalPct,
      });
    }
  });

  test("a thin fund whose category has NO stored peers abstains exactly as before (the pre-4.3 behaviour)", async () => {
    seedThinFund("fund-thin-lonely", "Equity: Small Cap Fund");
    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(1);
    const a = report.abstentions[0]!;
    expect(a.fundKey).toBe("fund-thin-lonely");
    expect(a.reason).toContain("insufficient NAV history");
    expect(a.reason).toContain("no qualifying same-category pool was supplied");
    expect(scenarioRows).toHaveLength(0);
  });

  test("a peer whose read THROWS is skipped — the pool shrinks honestly and the engine's own gate decides", async () => {
    const CATEGORY = "Equity: Mid Cap Fund";
    seedThinFund("fund-thin-degrade", CATEGORY);
    seedPeer("peer-ok-1", CATEGORY);
    seedPeer("peer-ok-2", CATEGORY);
    seedPeer("peer-broken", CATEGORY);

    const origFindMany = fakeDb.fundNavPoint.findMany;
    (fakeDb.fundNavPoint as { findMany: typeof origFindMany }).findMany = async (args: Parameters<typeof origFindMany>[0]) => {
      if (args.where.fundId === "peer-broken") throw new Error("db blip: peer NAV unavailable");
      return origFindMany(args);
    };
    try {
      const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });

      expect(report.rowsWritten).toBe(0);
      expect(report.abstained).toBe(1);
      expect(report.abstentions[0]!.reason).toContain("no qualifying same-category pool was supplied");
      expect(report.errors).toEqual([]);
    } finally {
      (fakeDb.fundNavPoint as { findMany: typeof origFindMany }).findMany = origFindMany;
    }
  });

  test("a payout peer's NAVs are TOTAL-RETURN adjusted before pooling (Wave 1.3b's convention on the pool side)", async () => {
    const CATEGORY = "Equity: Mid Cap Fund";
    seedThinFund("fund-thin-tr", CATEGORY);

    seedPeer("peer-tr-a", CATEGORY, 48, "777888");
    seedPeer("peer-tr-b", CATEGORY);
    seedPeer("peer-tr-c", CATEGORY);
    const peerANavs = navRows.filter((r) => r.fundId === "peer-tr-a").sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));

    const midRow = peerANavs[24]!;
    mfDividendRows.push({ amfiCode: "777888", exDateKey: midRow.dateKey, dividendPerUnit: 5 });

    const report = await runFundScenarioPass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(20);
    expect(scenarioRows.every((r) => r.method === "regime-mc-pooled")).toBe(true);

    const { totalReturnSeries } = await import("../../src/lib/engine/fund-rolling");
    const rawPeerA = peerANavs.map((r) => ({ dateKey: r.dateKey, nav: r.nav }));
    const tr = totalReturnSeries(rawPeerA, [{ dateKey: midRow.dateKey, amountPerUnit: 5 }]);
    expect(tr.reinvestedPayouts).toBe(1);
    const expected = simulateFundScenarioOutcomes({
      navPoints: navRows
        .filter((r) => r.fundId === "fund-thin-tr")
        .map((r) => ({ dateKey: r.dateKey, nav: r.nav }))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
      basePct: 12,
      horizons: FUND_SCENARIO_HORIZON_YEARS,
      nPaths: N_PATHS,
      seed: seedFromFundKey("fund-thin-tr"),
      goalPaceAnnualPct: goalPaceOfProfile(),
      pooledPeerNavPoints: [
        tr.series.map((p) => ({ dateKey: p.dateKey, nav: p.valuePerUnit })),
        navRows.filter((r) => r.fundId === "peer-tr-b").map((r) => ({ dateKey: r.dateKey, nav: r.nav })).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
        navRows.filter((r) => r.fundId === "peer-tr-c").map((r) => ({ dateKey: r.dateKey, nav: r.nav })).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
      ],
    });
    if (!expected.usable) throw new Error("fixture must yield a usable pooled scenario result");
    for (const o of expected.outcomes) {
      expect(scenarioRow("fund-thin-tr", o.horizonYears, o.mode)).toMatchObject({
        p10FinalPct: o.p10FinalPct,
        p50FinalPct: o.p50FinalPct,
        p90FinalPct: o.p90FinalPct,
        successProbPct: o.successProbPct,
      });
    }
  });
});
