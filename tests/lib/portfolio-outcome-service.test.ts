import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

interface HoldingFixture {
  id: string;
  portfolioId: string;
  companyId: string;
  allocationPct: number;

  quantity?: number | null;
}

interface PortfolioFixture {
  id: string;
  name: string;
  createdAt: Date;
}

interface CompanyFixture {
  id: string;
  ticker: string;

  price?: number | null;
}

interface PriceFixture {
  id: string;
  ticker: string;
  dateKey: string;
  close: number;
  adjustedClose: number | null;
}

interface SnapshotFixture {
  id: string;
  portfolioId: string;
  asOfKey: string;
  horizonYears: number;
  p10CagrPct: number | null;
  p50CagrPct: number | null;
  p90CagrPct: number | null;
  goalProbPct: number | null;
  goalProbWithSipPct: number | null;
  goalTargetCr: number | null;
  method: string;
}

let portfolioRows: PortfolioFixture[] = [];
let holdingRows: HoldingFixture[] = [];
let companyRows: CompanyFixture[] = [];
let priceRows: PriceFixture[] = [];
let snapshotRows: SnapshotFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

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
  createdAt: Date;
  updatedAt: Date;
} | null = null;

const fakeDb = {

  goalProfile: {
    findFirst: async () => goalProfileRow,
  },

  holding: {
    findMany: async (args: { where?: { portfolioId?: string } }) =>
      holdingRows
        .filter((h) => !args?.where?.portfolioId || h.portfolioId === args.where.portfolioId)
        .map((h) => {
          const company = companyRows.find((c) => c.id === h.companyId) ?? null;
          return { quantity: h.quantity ?? null, company: company ? { price: company.price ?? null } : null };
        }),
  },
  portfolio: {
    findMany: async (args: {
      include?: { holdings?: { include?: { company?: { select?: { ticker?: boolean } } } } };
      orderBy?: { createdAt?: string };
    }) => {
      const rows = portfolioRows.slice();
      if (args?.orderBy?.createdAt === "desc") {
        rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }

      return rows.map((p) => ({
        ...p,
        holdings: holdingRows
          .filter((h) => h.portfolioId === p.id)
          .map((h) => ({
            ...h,
            company: companyRows.find((c) => c.id === h.companyId) ?? null,
          })),
      }));
    },
  },
  stockPricePoint: {
    findMany: async (args: { where: { ticker: string }; orderBy?: { dateKey?: string } }) => {
      const rows = priceRows
        .filter((r) => r.ticker === args.where.ticker)
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return rows.map((r) => ({ ...r }));
    },
  },
  portfolioOutcomeSnapshot: {
    upsert: async (args: {
      where: { portfolioId_asOfKey_horizonYears: { portfolioId: string; asOfKey: string; horizonYears: number } };
      create: Omit<SnapshotFixture, "id">;
      update: Partial<Omit<SnapshotFixture, "id">>;
    }) => {
      const { portfolioId, asOfKey, horizonYears } = args.where.portfolioId_asOfKey_horizonYears;
      const existing = snapshotRows.find(
        (r) => r.portfolioId === portfolioId && r.asOfKey === asOfKey && r.horizonYears === horizonYears,
      );
      if (existing) {
        Object.assign(existing, args.update);
        return { ...existing };
      }
      const row: SnapshotFixture = { id: `s${snapshotRows.length}`, ...args.create };
      snapshotRows.push(row);
      return { ...row };
    },
    findMany: async (args: {
      where: { portfolioId: string };
      orderBy?: Array<{ asOfKey?: string; horizonYears?: string }>;
      select?: Record<string, boolean>;
    }) => {
      let rows = snapshotRows.filter((r) => r.portfolioId === args.where.portfolioId);
      if (args.orderBy?.[0]?.asOfKey === "desc") {
        rows = rows
          .slice()
          .sort((a, b) => (a.asOfKey < b.asOfKey ? 1 : a.asOfKey > b.asOfKey ? -1 : a.horizonYears - b.horizonYears));
      }
      if (args.orderBy?.[1]?.horizonYears === "asc") {
        rows = rows
          .slice()
          .sort((a, b) => (a.asOfKey === b.asOfKey ? a.horizonYears - b.horizonYears : a.asOfKey < b.asOfKey ? 1 : -1));
      }
      return rows.map((r) => {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(args.select ?? {})) out[k] = (r as unknown as Record<string, unknown>)[k];
        return out as unknown as SnapshotFixture;
      });
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string }; update: { value: string } }) => {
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
const goalServiceFresh = (await import(GOAL_SERVICE_PATH + "?iso=portfolio-outcome-goal-rebind")) as typeof import("../../src/lib/goal-service");
mock.module("@/lib/goal-service", () => goalServiceFresh);
mock.module(GOAL_SERVICE_PATH, () => goalServiceFresh);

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

const SUT_PATH = require.resolve("../../src/lib/market-data/portfolio-outcome-service");
const SUT_FRESH = SUT_PATH + "?iso=portfolio-outcome-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/portfolio-outcome-service");
const {
  runPortfolioOutcomePass,
  getPortfolioOutcomeSnapshots,
  portfolioOutcomeSchedTick,
  isPortfolioOutcomeDue,
  istMinutesSinceMidnightPortfolio,
  getPortfolioOutcomeCompletedDate,
  isPortfolioOutcomeRunning,
  ensurePortfolioOutcomeScheduler,
  PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING,
  PORTFOLIO_OUTCOME_HORIZON_YEARS,
  PORTFOLIO_OUTCOME_METHOD,
} = svc;

const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => {
    throw new Error("portfolio-outcome pass must be 100% local compute — a network call happened");
  }) as unknown as typeof globalThis.fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const AS_OF = "2026-03-10";
const N_PATHS = 600;

const WIGGLE = [0.004, -0.002, 0.006, -0.005, 0.003, -0.004, 0.005, -0.003, 0.002, -0.001];

function seedPriceHistory(ticker: string, nPoints: number, trendPct: number, startKey = "2024-01-01"): void {
  const startMs = Date.parse(`${startKey}T00:00:00Z`);
  let level = 100;
  for (let i = 0; i < nPoints; i++) {
    if (i > 0) level *= 1 + trendPct + WIGGLE[i % WIGGLE.length]!;
    const d = new Date(startMs + i * 86_400_000);
    const dateKey = d.toISOString().slice(0, 10);
    priceRows.push({ id: `p${ticker}-${i}`, ticker, dateKey, close: level, adjustedClose: level });
  }
}

function seedPortfolio(id: string, name: string): PortfolioFixture {
  const p: PortfolioFixture = { id, name, createdAt: new Date(Date.UTC(2026, 2, 1, 10, 0, 0)) };
  portfolioRows.push(p);
  return p;
}

function seedHolding(portfolioId: string, ticker: string, allocationPct: number, quantity?: number): void {
  let company = companyRows.find((c) => c.ticker === ticker);
  if (!company) {
    company = { id: `c-${ticker}`, ticker };
    companyRows.push(company);
  }
  holdingRows.push({ id: `h${holdingRows.length}`, portfolioId, companyId: company.id, allocationPct, quantity: quantity ?? null });
}

function seedHealthyPortfolio(id = "port-aaa"): void {
  seedPortfolio(id, `${id} Saurabh Mukherjea`);
  seedHolding(id, "AAA", 60);
  seedHolding(id, "BBB", 40);
  seedPriceHistory("AAA", 120, 0.0009);
  seedPriceHistory("BBB", 120, 0.0005);
}

function utcDateAt(h: number, m: number): Date {
  return new Date(Date.UTC(2026, 2, 10, h, m, 0));
}

beforeEach(() => {
  portfolioRows = [];
  holdingRows = [];
  companyRows = [];
  priceRows = [];
  snapshotRows = [];
  appSettingRows = [];
  goalProfileRow = null;
});

describe("runPortfolioOutcomePass — compute + persist", () => {
  test("a healthy 2-holding portfolio → 7 horizon rows, p10 ≤ p50 ≤ p90, honest null goals, copula-mc label", async () => {
    seedHealthyPortfolio();
    const report = await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.portfolios).toBe(1);
    expect(report.abstained).toBe(0);
    expect(report.errors).toEqual([]);
    expect(report.rowsWritten).toBe(PORTFOLIO_OUTCOME_HORIZON_YEARS.length);
    expect(snapshotRows).toHaveLength(7);

    const horizons = snapshotRows.map((r) => r.horizonYears).sort((a, b) => a - b);
    expect(horizons).toEqual([...PORTFOLIO_OUTCOME_HORIZON_YEARS]);

    for (const r of snapshotRows) {
      expect(r.p10CagrPct).not.toBeNull();
      expect(r.p50CagrPct).not.toBeNull();
      expect(r.p90CagrPct).not.toBeNull();
      expect(r.p10CagrPct!).toBeLessThanOrEqual(r.p50CagrPct! + 1e-9);
      expect(r.p50CagrPct!).toBeLessThanOrEqual(r.p90CagrPct! + 1e-9);

      expect(r.goalProbPct).toBeNull();
      expect(r.goalProbWithSipPct).toBeNull();
      expect(r.goalTargetCr).toBeNull();
      expect(r.method).toBe(PORTFOLIO_OUTCOME_METHOD);
      expect(r.asOfKey).toBe(AS_OF);
    }

    for (const r of snapshotRows) {
      for (const v of [r.p10CagrPct, r.p50CagrPct, r.p90CagrPct]) {
        expect(v!).toBeCloseTo(Math.round(v! * 100) / 100, 10);
      }
    }
  });

  test("plan B2 (5.2): a goal profile + valued corpus → goalProbWithSipPct ≥ goalProbPct on EVERY horizon (SIP only adds money — same sample, no extra draws)", async () => {
    seedHealthyPortfolio("port-sip");

    seedHolding("port-sip", "AAA", 60, 10);
    seedHolding("port-sip", "BBB", 40, 20);
    const aaa = companyRows.find((c) => c.ticker === "AAA")!;
    const bbb = companyRows.find((c) => c.ticker === "BBB")!;
    aaa.price = 200;
    bbb.price = 50;
    goalProfileRow = {
      id: "goal-1",
      label: "Sankalp",
      startCapital: 100000,
      startYearKey: null,
      monthlySip: 1000,
      stepUpPct: 10,
      horizonYears: 30,
      targetCorpus: 50000,
      assumedCagrPct: 22,
      volPct: 20,
      sleeveCorePct: 50,
      sleeveSatellitePct: 50,
      constitutionJson: "{}",
      note: null,
      createdAt: new Date(Date.UTC(2026, 2, 1)),
      updatedAt: new Date(Date.UTC(2026, 2, 1)),
    };

    const report = await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.rowsWritten).toBe(PORTFOLIO_OUTCOME_HORIZON_YEARS.length);
    expect(snapshotRows.length).toBeGreaterThan(0);
    for (const r of snapshotRows) {
      expect(r.goalTargetCr).not.toBeNull();
      expect(r.goalProbPct).not.toBeNull();
      expect(r.goalProbWithSipPct).not.toBeNull();

      expect(r.goalProbWithSipPct!).toBeGreaterThanOrEqual(r.goalProbPct! - 1e-9);
    }

    const first = snapshotRows.map((r) => r.goalProbWithSipPct);
    await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(snapshotRows.map((r) => r.goalProbWithSipPct)).toEqual(first);
  });

  test("seeded determinism: the SAME portfolio + data + nPaths under a DIFFERENT asOfKey draws a byte-identical distribution", async () => {
    seedHealthyPortfolio();
    await runPortfolioOutcomePass({ asOfKey: "2026-03-10", nPaths: N_PATHS });
    await runPortfolioOutcomePass({ asOfKey: "2026-03-11", nPaths: N_PATHS });

    const day1 = snapshotRows.filter((r) => r.asOfKey === "2026-03-10").sort((a, b) => a.horizonYears - b.horizonYears);
    const day2 = snapshotRows.filter((r) => r.asOfKey === "2026-03-11").sort((a, b) => a.horizonYears - b.horizonYears);
    expect(day1.length).toBe(7);
    expect(day2.length).toBe(7);
    for (let i = 0; i < 7; i++) {
      expect(day2[i]!.p10CagrPct).toBe(day1[i]!.p10CagrPct);
      expect(day2[i]!.p50CagrPct).toBe(day1[i]!.p50CagrPct);
      expect(day2[i]!.p90CagrPct).toBe(day1[i]!.p90CagrPct);
    }
  });

  test("idempotent: re-running the SAME asOfKey UPDATES in place — 7 rows, never a duplicate", async () => {
    seedHealthyPortfolio();
    await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });
    const afterFirst = snapshotRows.length;
    const firstP50 = snapshotRows
      .slice()
      .sort((a, b) => a.horizonYears - b.horizonYears)
      .map((r) => r.p50CagrPct);

    const report2 = await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report2.rowsWritten).toBe(7);
    expect(snapshotRows).toHaveLength(afterFirst);

    const secondP50 = snapshotRows
      .slice()
      .sort((a, b) => a.horizonYears - b.horizonYears)
      .map((r) => r.p50CagrPct);
    expect(secondP50).toEqual(firstP50);
  });

  test("two holdings of the SAME company are ONE exposure (weights summed, not a synthetic 1.0 pair)", async () => {
    seedPortfolio("port-dup", "Duplicate Holdings");
    seedHolding("port-dup", "AAA", 30);
    seedHolding("port-dup", "AAA", 30);
    seedHolding("port-dup", "BBB", 40);
    seedPriceHistory("AAA", 120, 0.0009);
    seedPriceHistory("BBB", 120, 0.0005);

    const report = await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });
    expect(report.abstained).toBe(0);
    expect(report.rowsWritten).toBe(7);
    expect(report.defaultCorrelationPairs).toBe(0);
  });

  test("honest abstentions: zero-weight, lone holding, uncovered weight — NO rows, named reasons, pass survives", async () => {

    seedPortfolio("port-zero", "Zero Weight");
    seedHolding("port-zero", "AAA", 0);

    seedPortfolio("port-lone", "Lone Holding");
    seedHolding("port-lone", "AAA", 100);
    seedPriceHistory("AAA", 120, 0.0009);

    seedPortfolio("port-uncovered", "Uncovered");
    seedHolding("port-uncovered", "AAA", 20);
    seedHolding("port-uncovered", "BBB", 20);
    seedHolding("port-uncovered", "CCC", 60);
    seedPriceHistory("AAA", 120, 0.0009);
    seedPriceHistory("BBB", 120, 0.0005);
    seedPriceHistory("CCC", 10, 0.0009);

    const report = await runPortfolioOutcomePass({ asOfKey: AS_OF, nPaths: N_PATHS });

    expect(report.portfolios).toBe(3);
    expect(report.rowsWritten).toBe(0);
    expect(report.abstained).toBe(3);
    expect(snapshotRows).toHaveLength(0);
    const reasons = report.abstentions.map((a) => a.reason).join(" | ");
    expect(reasons).toContain("no holding carries a positive allocation weight");
    expect(reasons).toContain("no correlation structure to simulate");
    expect(reasons).toContain("would describe half a portfolio");

    expect(report.abstentions.map((a) => a.name).sort()).toEqual(["Lone Holding", "Uncovered", "Zero Weight"]);
  });

  test("a malformed asOfKey rejects BEFORE the latch: nothing written, single-flight released", async () => {
    seedHealthyPortfolio();
    await expect(runPortfolioOutcomePass({ asOfKey: "10-03-2026" })).rejects.toThrow(/asOfKey must be an IST dateKey/);
    expect(snapshotRows).toHaveLength(0);
    expect(isPortfolioOutcomeRunning()).toBe(false);
  });
});

describe("getPortfolioOutcomeSnapshots — the reader", () => {
  test("returns the LATEST computed day only (never mixes days), horizons ascending", async () => {
    seedHealthyPortfolio("port-read");
    await runPortfolioOutcomePass({ asOfKey: "2026-03-09", nPaths: N_PATHS });
    await runPortfolioOutcomePass({ asOfKey: "2026-03-10", nPaths: N_PATHS });

    const out = await getPortfolioOutcomeSnapshots("port-read");
    expect(out.asOfKey).toBe("2026-03-10");
    expect(out.method).toBe(PORTFOLIO_OUTCOME_METHOD);
    expect(out.outcomes).toHaveLength(7);
    const horizons = out.outcomes.map((r) => r.horizonYears);
    expect(horizons).toEqual([...horizons].sort((a, b) => a - b));
    for (const r of out.outcomes) {
      expect(r.p10CagrPct).not.toBeNull();
      expect(r.goalProbPct).toBeNull();
    }
  });

  test("honest empty shape when nothing was ever computed for the portfolio", async () => {
    const out = await getPortfolioOutcomeSnapshots("port-never");
    expect(out).toEqual({ portfolioId: "port-never", asOfKey: null, method: null, outcomes: [] });
  });
});

describe("the 21:45 IST due window", () => {
  test("minutes since midnight IST (the IST clock)", () => {

    expect(istMinutesSinceMidnightPortfolio(utcDateAt(16, 15))).toBe(21 * 60 + 45);

    expect(istMinutesSinceMidnightPortfolio(utcDateAt(15, 59))).toBe(21 * 60 + 29);
  });

  test("due only from 21:45 IST onward — the minute before is not due", () => {
    expect(isPortfolioOutcomeDue(utcDateAt(16, 14))).toBe(false);
    expect(isPortfolioOutcomeDue(utcDateAt(16, 15))).toBe(true);
    expect(isPortfolioOutcomeDue(utcDateAt(18, 0))).toBe(true);
  });
});

describe("portfolioOutcomeSchedTick — the completion-marker logic (deliberately NOT auto-fetch-gated)", () => {
  test("stale marker + due → the scheduled pass runs and the day is marked complete", async () => {
    seedHealthyPortfolio("port-tick");
    const now = utcDateAt(17, 0);
    await portfolioOutcomeSchedTick(now);

    const todayKey = "2026-03-10";
    expect(snapshotRows.filter((r) => r.asOfKey === todayKey)).toHaveLength(7);
    expect(await getPortfolioOutcomeCompletedDate()).toBe(todayKey);
  });

  test("the day is ALREADY covered → no run (the marker is the idempotency gate)", async () => {
    seedHealthyPortfolio("port-tick2");
    appSettingRows.push({ key: PORTFOLIO_OUTCOME_COMPLETED_DATE_SETTING, value: "2026-03-10" });
    await portfolioOutcomeSchedTick(utcDateAt(17, 0));
    expect(snapshotRows).toHaveLength(0);
  });

  test("before the due window → no run, no marker", async () => {
    seedHealthyPortfolio("port-tick3");
    await portfolioOutcomeSchedTick(utcDateAt(10, 0));
    expect(snapshotRows).toHaveLength(0);
    expect(await getPortfolioOutcomeCompletedDate()).toBeNull();
  });

  test("an all-abstained day → NO marker (the heartbeat honestly retries); data lands later the SAME evening → the retry persists it", async () => {

    seedPortfolio("port-retry", "Retry Me");
    seedHolding("port-retry", "AAA", 100);
    seedPriceHistory("AAA", 120, 0.0009);

    await portfolioOutcomeSchedTick(utcDateAt(17, 0));
    expect(snapshotRows).toHaveLength(0);
    expect(await getPortfolioOutcomeCompletedDate()).toBeNull();

    seedHolding("port-retry", "BBB", 0.0001 + 0);
    holdingRows[holdingRows.length - 1]!.allocationPct = 1;
    seedPriceHistory("BBB", 120, 0.0005);
    await portfolioOutcomeSchedTick(utcDateAt(17, 30));
    expect(snapshotRows).toHaveLength(7);
    expect(await getPortfolioOutcomeCompletedDate()).toBe("2026-03-10");
  });
});

describe("exports", () => {
  test("the scheduler arm symbol exists (the orchestrator arms it in instrumentation — never CALLED here, no stray timers)", () => {
    expect(typeof ensurePortfolioOutcomeScheduler).toBe("function");
  });
});
