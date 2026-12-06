import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINES, ENGINE_CATEGORIES, ENGINE_REGISTRY_VERSION } from "../../src/lib/engine/registry";

const DAY_MS = 86_400_000;

function istKey(d: Date): string {
  return new Date(d.getTime() + (5 * 60 + 30) * 60 * 1000).toISOString().slice(0, 10);
}

function todayKey(): string {
  return istKey(new Date());
}
function keyIn(days: number): string {
  return istKey(new Date(Date.now() + days * DAY_MS));
}

interface CompanyRow {
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  marketCapCr: number | null;
}
interface HoldingRow {
  quantity: number | null;
  purchasePrice: number;
  purchaseDate: Date;
  archivedAt: Date | null;
  company: CompanyRow;
}
interface EarningsRow {
  ticker: string;
  expectedDate: Date;
  quarterLabel: string | null;
  confirmed: boolean;
}
interface CorpActionRow {
  ticker: string | null;
  companyName: string;
  kind: string;
  ratio: string | null;
  valueCr: number | null;
  dateKey: string;
  exDateKey: string | null;
  recordDateKey: string | null;
  occurredAt: Date;
}
interface PriceRow {
  ticker: string;
  dateKey: string;
  close: number;
  adjustedClose: number | null;
  volume: number | null;
}
interface MarketRow {
  name: string;
  dateKey: string;
  value: number;
}
interface DividendRow {
  ticker: string;
  exDateKey: string;
  amount: number;
}
interface FinancialYearRow {
  company: { ticker: string };
  year: number;
  shares: number;
}

const T = {
  companies: [] as CompanyRow[],
  holdings: [] as HoldingRow[],
  goalProfiles: [] as Array<{ isActive: boolean; cashNow: number }>,
  earnings: [] as EarningsRow[],
  corpActions: [] as CorpActionRow[],
  announcements: [] as Array<{ dateKey: string }>,
  prices: [] as PriceRow[],
  marketIndicatorPoints: [] as MarketRow[],
  dividends: [] as DividendRow[],
  financialYears: [] as FinancialYearRow[],
};

let fpState: {
  openPositions: number;
  valueRs: number | null;
  investedRs: number;
  unvaluedPositions: number;
  navAsOfKey: string | null;
};

const slState = {
  lastLimit: null as number | null,
  stats: {} as Record<string, unknown>,
  statsError: false,
  gradeResult: { graded: 0, pending: 0, signalsSeen: 0, contractsGraded: 0 },
  gradeError: false,
};

const db = {
  company: {
    findUnique: async ({ where, select }: { where: { ticker: string }; select?: Record<string, unknown> }) => {
      const row = T.companies.find((c) => c.ticker === where.ticker) ?? null;
      if (!row || !select) return row;
      const keys = Object.keys(select);
      return Object.fromEntries(keys.map((k) => [k, (row as unknown as Record<string, unknown>)[k]]));
    },
  },
  holding: {
    findMany: async ({ where }: { where: { archivedAt: null } }) =>
      T.holdings.filter((h) => (where.archivedAt === null ? h.archivedAt === null : true)),
  },
  goalProfile: {
    findFirst: async ({ where }: { where: { isActive: boolean } }) =>
      T.goalProfiles.find((g) => g.isActive === where.isActive) ?? null,
  },
  earningsDate: {
    findMany: async (args: { where: { expectedDate: { gte: Date; lte: Date } }; orderBy?: { expectedDate: "asc" } }) => {
      let rows = T.earnings.filter(
        (e) => e.expectedDate >= args.where.expectedDate.gte && e.expectedDate <= args.where.expectedDate.lte,
      );
      if (args.orderBy?.expectedDate === "asc") rows = [...rows].sort((a, b) => a.expectedDate.getTime() - b.expectedDate.getTime());
      return rows;
    },
  },
  corporateActionRow: {

    findMany: async (args: {
      where: {
        OR?: Array<{ exDateKey?: { gte: string }; recordDateKey?: { gte: string } }>;
        ticker?: string;
        kind?: string;
        occurredAt?: { gte: Date };
      };
      orderBy?: { dateKey: "desc" };
      take?: number;
    }) => {
      const w = args.where;
      let rows: CorpActionRow[] = [];
      if (w.OR) {
        rows = T.corpActions.filter(
          (a) =>
            (a.exDateKey != null && w.OR!.some((o) => o.exDateKey?.gte != null && a.exDateKey! >= o.exDateKey.gte)) ||
            (a.recordDateKey != null && w.OR!.some((o) => o.recordDateKey?.gte != null && a.recordDateKey! >= o.recordDateKey.gte)),
        );
      } else {
        rows = T.corpActions.filter(
          (a) =>
            a.ticker === w.ticker &&
            a.kind === w.kind &&
            (w.occurredAt?.gte == null || a.occurredAt >= w.occurredAt.gte),
        );
      }
      if (args.orderBy?.dateKey === "desc") rows = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
      return args.take != null ? rows.slice(0, args.take) : rows;
    },
  },
  announcement: {
    count: async ({ where }: { where: { dateKey: string } }) =>
      T.announcements.filter((a) => a.dateKey === where.dateKey).length,
  },
  stockPricePoint: {
    findMany: async (args: { where: { ticker: string }; orderBy: { dateKey: "desc" }; take: number }) => {
      const rows = T.prices
        .filter((p) => p.ticker === args.where.ticker)
        .sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
      return rows.slice(0, args.take);
    },
  },
  marketIndicatorPoint: {
    findMany: async (args: { where: { name: string }; orderBy: { dateKey: "asc" | "desc" }; take?: number }) => {
      let rows = T.marketIndicatorPoints.filter((m) => m.name === args.where.name);
      rows = [...rows].sort((a, b) =>
        args.orderBy.dateKey === "asc" ? (a.dateKey < b.dateKey ? -1 : 1) : a.dateKey < b.dateKey ? 1 : -1,
      );
      return args.take != null ? rows.slice(0, args.take) : rows;
    },
  },
  dividendEvent: {
    findMany: async (args: { where: { ticker: string; exDateKey: { gte: string } } }) =>
      T.dividends.filter((d) => d.ticker === args.where.ticker && d.exDateKey >= args.where.exDateKey.gte),
  },
  financialYear: {
    findMany: async (args: { where: { company: { ticker: string } }; orderBy: { year: "asc" }; take?: number }) => {
      const rows = T.financialYears
        .filter((f) => f.company.ticker === args.where.company.ticker)
        .sort((a, b) => a.year - b.year);
      return args.take != null ? rows.slice(0, args.take) : rows;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

mock.module("@/lib/fund-position-service", () => ({
  getFundPositions: async () => fpState,
}));
mock.module(require.resolve("@/lib/fund-position-service"), () => ({
  getFundPositions: async () => fpState,
}));

mock.module("@/lib/signal-ledger-service", () => ({
  signalLedgerStats: async (limit: number) => {
    slState.lastLimit = limit;
    if (slState.statsError) throw new Error("boom");
    return slState.stats;
  },
  gradeDueSignalOutcomes: async () => {
    if (slState.gradeError) throw new Error("boom");
    return slState.gradeResult;
  },
}));
mock.module(require.resolve("@/lib/signal-ledger-service"), () => ({
  signalLedgerStats: async (limit: number) => {
    slState.lastLimit = limit;
    if (slState.statsError) throw new Error("boom");
    return slState.stats;
  },
  gradeDueSignalOutcomes: async () => {
    if (slState.gradeError) throw new Error("boom");
    return slState.gradeResult;
  },
}));

import { GET as getEngines } from "../../src/app/api/engines/route";
import { GET as getMathAudit } from "../../src/app/api/math-audit/route";
import { GET as getSystemLogs } from "../../src/app/api/system-logs/route";
import { GET as getOverview } from "../../src/app/api/overview/route";
import { GET as getMomentum } from "../../src/app/api/momentum/route";
import { GET as getRegime3 } from "../../src/app/api/regime-3state/route";
import { GET as getShareholderYield } from "../../src/app/api/shareholder-yield/route";
import { GET as getLedger, POST as postLedger } from "../../src/app/api/signals/ledger/route";

function req(url: string): Request {
  return new Request(url);
}

beforeEach(() => {
  T.companies = [];
  T.holdings = [];
  T.goalProfiles = [];
  T.earnings = [];
  T.corpActions = [];
  T.announcements = [];
  T.prices = [];
  T.marketIndicatorPoints = [];
  T.dividends = [];
  T.financialYears = [];
  fpState = { openPositions: 0, valueRs: null, investedRs: 0, unvaluedPositions: 0, navAsOfKey: null };
  slState.lastLimit = null;
  slState.stats = {
    totals: { records: 5, byKind: {}, gradedOutcomes: 1, firstRecordKey: null, lastRecordKey: "2026-11-10" },
    performance: [],
    contract: { graded: 0, targetRatePct: null, stopRatePct: null, timeoutRatePct: null, avgRMultiple: null, expectancyR: null, effectiveN: 0, clusterExpectancyR: null, clusterNoiseR: null, bootstrapLowR: null, bootstrapHighR: null, note: "no resolved contracts yet — the block grades as signals mature" },
    byRegime: [],
  };
  slState.statsError = false;
  slState.gradeResult = { graded: 4, pending: 7, signalsSeen: 11, contractsGraded: 9 };
  slState.gradeError = false;
});

describe("GET /api/engines — the pure registry read", () => {
  test("version, count and categories are the registry's own live constants", async () => {
    const res = await getEngines();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { version: string; count: number; categories: unknown[]; engines: Array<{ id: string; category: string }> };
    expect(body.version).toBe(ENGINE_REGISTRY_VERSION);
    expect(body.count).toBe(ENGINES.length);
    expect(body.categories).toEqual([...ENGINE_CATEGORIES]);
    expect(body.engines.length).toBe(ENGINES.length);

    const catKeys = new Set(ENGINE_CATEGORIES.map((c) => c.key as string));
    for (const e of body.engines) {
      expect(typeof e.id).toBe("string");
      expect(e.id.length).toBeGreaterThan(0);
      expect(catKeys.has(e.category)).toBe(true);
    }
  });
});

describe("GET /api/math-audit — the app-wide formula self-test (real engines, no mocks)", () => {
  test("every formula-bearing engine passes its known-answer checks", async () => {
    const res = await getMathAudit();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      allPass: boolean;
      passed: number;
      failed: number;
      enginesAudited: number;
      kernel: { formulas: number; passed: number; failed: number };
      engines: Array<{ engine: string; checks: number; failed: number }>;
      verdict: string;
      version: string;
    };
    expect(body.allPass).toBe(true);
    expect(body.failed).toBe(0);
    expect(body.passed).toBeGreaterThan(0);
    expect(body.enginesAudited).toBeGreaterThan(0);
    expect(body.kernel.failed).toBe(0);
    expect(body.kernel.passed).toBeGreaterThan(0);
    expect(typeof body.verdict).toBe("string");
    expect(body.verdict.length).toBeGreaterThan(0);

    expect(body.version).toBe(ENGINE_REGISTRY_VERSION);
    for (const e of body.engines) expect(e.failed).toBe(0);
  });
});

describe("GET /api/system-logs — the dev.log tail (read against a hermetic fixture)", () => {

  let fixturePath = "";
  const prevEnv = process.env.CC_DEV_LOG_FILE;
  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), "cc-syslogs-"));
    fixturePath = join(dir, "dev.log");
    writeFileSync(fixturePath, Array.from({ length: 600 }, (_, i) => `log line ${i + 1}`).join("\n") + "\n");
    process.env.CC_DEV_LOG_FILE = fixturePath;
  });
  afterAll(() => {
    if (prevEnv === undefined) delete process.env.CC_DEV_LOG_FILE;
    else process.env.CC_DEV_LOG_FILE = prevEnv;
  });
  const allLines = (): string[] => {
    const text = readFileSync(fixturePath, "utf-8");
    const all = text.split("\n");
    if (all.length > 0 && all[all.length - 1] === "") all.pop();
    return all;
  };

  test("?lines=3 → exactly the last 3 real lines", async () => {
    const expected = allLines().slice(-3);
    const res = await getSystemLogs(req("http://localhost/api/system-logs?lines=3"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lines: string[]; note: string };
    expect(body.lines).toEqual(expected);
    expect(body.note).toContain("read-only tail");
  });

  test("?lines=9999 → clamped to the 500 max", async () => {
    const expected = allLines().slice(-500);
    const res = await getSystemLogs(req("http://localhost/api/system-logs?lines=9999"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lines: string[]; note: string };
    expect(body.lines).toEqual(expected);
  });

  test("unparseable / 0 / negative ?lines → the 200-line default", async () => {
    for (const bad of ["abc", "0", "-5"]) {
      const expected = allLines().slice(-200);
      const res = await getSystemLogs(req(`http://localhost/api/system-logs?lines=${bad}`));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { lines: string[] };
      expect(body.lines).toEqual(expected);
    }
  });

  test("no ?lines → the 200-line default, note names the file", async () => {
    const expected = allLines().slice(-200);
    const res = await getSystemLogs(req("http://localhost/api/system-logs"));
    const body = (await res.json()) as { lines: string[]; note: string };
    expect(body.lines).toEqual(expected);
    expect(body.note).toContain("dev.log");
  });
});

describe("GET /api/overview — the Sankalp U1 aggregation", () => {
  function seedBook() {
    T.companies.push(
      { ticker: "AAA", name: "A Ltd", sector: "Banking", price: 50, marketCapCr: 1000 },
      { ticker: "BBB", name: "B Ltd", sector: "Energy", price: 200, marketCapCr: 2000 },
      { ticker: "CCC", name: "C Ltd", sector: "Banking", price: null, marketCapCr: null },
      { ticker: "DDD", name: "D Ltd", sector: "IT", price: 10, marketCapCr: 5 },
    );
    T.holdings.push(

      { quantity: 10, purchasePrice: 100, purchaseDate: new Date("2026-01-05"), archivedAt: null, company: T.companies[0]! },

      { quantity: 5, purchasePrice: 200, purchaseDate: new Date("2026-02-05"), archivedAt: null, company: T.companies[1]! },

      { quantity: 3, purchasePrice: 30, purchaseDate: new Date("2026-03-05"), archivedAt: null, company: T.companies[2]! },

      { quantity: 7, purchasePrice: 8, purchaseDate: new Date("2025-01-05"), archivedAt: new Date("2026-10-01"), company: T.companies[3]! },
    );
    T.goalProfiles.push({ isActive: true, cashNow: 250 });
  }

  test("allocation: sector ₹/weights, top holdings, unvalued counted, archived excluded, cash sleeve", async () => {
    seedBook();
    const res = await getOverview();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      allocation: {
        stocksValueRs: number | null;
        investedRs: number | null;
        cashNow: number;
        corpusWithCash: number | null;
        valuedHoldings: number;
        unvaluedHoldings: number;
        holdingsTotal: number;
        sectors: Array<{ sector: string; valueRs: number; investedRs: number; weightPct: number; holdings: number }>;
        topHoldings: Array<{ ticker: string; valueRs: number; weightPct: number; costRs: number; changePct: number | null }>;
      };
    };
    const a = body.allocation;
    expect(a.stocksValueRs).toBe(1500);
    expect(a.investedRs).toBe(2000);
    expect(a.cashNow).toBe(250);
    expect(a.corpusWithCash).toBe(1750);
    expect(a.valuedHoldings).toBe(2);
    expect(a.unvaluedHoldings).toBe(1);
    expect(a.holdingsTotal).toBe(3);

    expect(a.sectors.map((s) => s.sector)).toEqual(["Energy", "Banking"]);
    expect(a.sectors[0]).toMatchObject({ sector: "Energy", valueRs: 1000, investedRs: 1000, weightPct: 66.67, holdings: 1 });
    expect(a.sectors[1]).toMatchObject({ sector: "Banking", valueRs: 500, investedRs: 1000, weightPct: 33.33, holdings: 1 });
    expect(a.topHoldings.map((t) => t.ticker)).toEqual(["BBB", "AAA"]);
    expect(a.topHoldings[0]).toMatchObject({ ticker: "BBB", valueRs: 1000, costRs: 1000, changePct: 0 });
    expect(a.topHoldings[1]).toMatchObject({ ticker: "AAA", valueRs: 500, costRs: 1000, changePct: -50 });
  });

  test("funds leg: the honest no-units degrade and the fed shape", async () => {
    seedBook();

    let res = await getOverview();
    let body = (await res.json()) as { funds: { valueRs: number | null; investedRs: number | null; openPositions: number; note: string }; allocation: { stocksValueRs: number | null } };
    expect(body.funds.valueRs).toBe(null);
    expect(body.funds.openPositions).toBe(0);
    expect(body.funds.note).toContain("No fund units");

    fpState = { openPositions: 2, valueRs: 8000, investedRs: 5000, unvaluedPositions: 1, navAsOfKey: "2026-11-10" };
    res = await getOverview();
    body = (await res.json()) as typeof body;
    expect(body.funds.valueRs).toBe(8000);
    expect(body.funds.investedRs).toBe(5000);
    expect(body.funds.openPositions).toBe(2);
    expect(body.funds.note).toContain("tracked NAVs");

    expect(body.allocation.stocksValueRs).toBe(1500);
  });

  test("events: the 14-day window over earnings + ex/record-date actions, out-of-window never rendered", async () => {
    T.earnings.push(
      { ticker: "AAA", expectedDate: new Date(Date.now() + 2 * DAY_MS), quarterLabel: "Q2 FY27", confirmed: false },
      { ticker: "BBB", expectedDate: new Date(Date.now() + 25 * DAY_MS), quarterLabel: "Q4 FY27", confirmed: true },
    );
    T.corpActions.push(
      { ticker: "BBB", companyName: "B Ltd", kind: "Dividend", ratio: "5:1", valueCr: null, dateKey: keyIn(5), exDateKey: keyIn(5), recordDateKey: null, occurredAt: new Date() },
      { ticker: "AAA", companyName: "A Ltd", kind: "Buyback", ratio: null, valueCr: 120, dateKey: keyIn(7), exDateKey: null, recordDateKey: keyIn(7), occurredAt: new Date() },
      { ticker: "CCC", companyName: "C Ltd", kind: "Split", ratio: "1:2", valueCr: null, dateKey: keyIn(22), exDateKey: keyIn(22), recordDateKey: null, occurredAt: new Date() },
    );
    T.announcements.push({ dateKey: todayKey() }, { dateKey: todayKey() }, { dateKey: keyIn(-1) });

    const res = await getOverview();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ dateKey: string; kind: string; ticker: string; detail: string }>; announcementsToday: number };

    expect(body.events.length).toBe(3);
    expect(body.events[0]!.kind).toBe("EARNINGS");
    expect(body.events[0]!.ticker).toBe("AAA");
    expect(body.events[0]!.detail).toContain("Q2 FY27");
    expect(body.events[0]!.detail).toContain("estimated");
    expect(body.events[1]!.kind).toBe("CORP_ACTION");
    expect(body.events[1]!.ticker).toBe("BBB");
    expect(body.events[1]!.detail).toContain("ex-date");
    expect(body.events[2]!.kind).toBe("CORP_ACTION");
    expect(body.events[2]!.ticker).toBe("AAA");
    expect(body.events[2]!.detail).toContain("record date");
    expect(body.events[2]!.detail).toContain("₹120 cr");

    expect(body.events.some((e) => e.ticker === "CCC")).toBe(false);
    expect(body.events.some((e) => e.ticker === "BBB" && e.kind === "EARNINGS")).toBe(false);
    expect(body.announcementsToday).toBe(2);
  });

  test("empty book: nulls and empty arrays, never fabricated numbers", async () => {
    const res = await getOverview();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { allocation: { stocksValueRs: number | null; investedRs: number | null; sectors: unknown[]; topHoldings: unknown[] }; events: unknown[] };
    expect(body.allocation.stocksValueRs).toBe(null);
    expect(body.allocation.investedRs).toBe(null);
    expect(body.allocation.sectors).toEqual([]);
    expect(body.allocation.topHoldings).toEqual([]);
    expect(body.events).toEqual([]);
  });
});

describe("GET /api/momentum?ticker= — the stored-closes momentum read", () => {
  test("no ticker → 400", async () => {
    const res = await getMomentum(req("http://localhost/api/momentum"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("ticker required");
  });

  test("no stored closes → the honest 404, never a guess", async () => {
    T.companies.push({ ticker: "XYZ", name: "X", sector: "IT", price: 100, marketCapCr: 100 });
    const res = await getMomentum(req("http://localhost/api/momentum?ticker=XYZ"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("never guesses");
  });

  test("30 closes → the partial-data contract: 200 with the engine's honest nulls", async () => {
    T.companies.push({ ticker: "AAA", name: "A", sector: "IT", price: 100, marketCapCr: 100 });
    for (let i = 0; i < 30; i++) {
      T.prices.push({ ticker: "AAA", dateKey: `2026-09-${String(i + 1).padStart(2, "0")}`, close: 100 + i, adjustedClose: null, volume: 1000 });
    }
    const res = await getMomentum(req("http://localhost/api/momentum?ticker=AAA"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticker: string; points: number; result: { mom12_1Pct: number | null; mom6mPct: number | null; mom3mPct: number | null; score: number | null; verdict: unknown } };
    expect(body.ticker).toBe("AAA");
    expect(body.points).toBe(30);
    expect(body.result.mom12_1Pct).toBe(null);
    expect(body.result.mom6mPct).toBe(null);
    expect(body.result.score).toBe(null);
    expect(body.result.verdict).toBe(null);
  });

  test("300 closes + a 260-row benchmark → the fed composite (finite legs, score in 0–100)", async () => {
    T.companies.push({ ticker: "TREND", name: "Trend", sector: "IT", price: 130, marketCapCr: 500 });
    for (let i = 0; i < 300; i++) {

      const d = new Date(2025, 0, 1 + i);
      T.prices.push({ ticker: "TREND", dateKey: d.toISOString().slice(0, 10), close: 100 + i * 0.1, adjustedClose: null, volume: 1000 });
    }
    for (let i = 0; i < 260; i++) {
      const d = new Date(2025, 0, 1 + i);
      T.marketIndicatorPoints.push({ name: "NIFTY_50", dateKey: d.toISOString().slice(0, 10), value: 24000 + Math.sin(i / 5) * 10 });
    }
    const res = await getMomentum(req("http://localhost/api/momentum?ticker=TREND"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { points: number; result: { mom12_1Pct: number | null; near52wHighPct: number | null; relStrengthPct: number | null; score: number | null } };
    expect(body.points).toBe(300);
    expect(Number.isFinite(body.result.mom12_1Pct)).toBe(true);
    expect(Number.isFinite(body.result.relStrengthPct)).toBe(true);
    expect(Number.isFinite(body.result.near52wHighPct)).toBe(true);
    expect(body.result.score).not.toBe(null);
    if (body.result.score != null) {
      expect(body.result.score).toBeGreaterThanOrEqual(0);
      expect(body.result.score).toBeLessThanOrEqual(100);
    }
  });
});

describe("GET /api/regime-3state — the stored-NIFTY 3-state fit (the tests run in order: abstain → fit → cache)", () => {
  test("10 stored closes → the honesty floor: HTTP 200 ok:false with the exact FETCH ALL note", async () => {
    for (let i = 0; i < 10; i++) {
      T.marketIndicatorPoints.push({ name: "NIFTY_50", dateKey: `2026-01-${String(i + 1).padStart(2, "0")}`, value: 24000 + i });
    }
    const res = await getRegime3();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; note?: string; meta: { nCloses: number; firstDateKey: string | null; lastDateKey: string | null }; routeNote?: string };
    expect(body.ok).toBe(false);
    expect(body.note).toContain("needs ≥ 400 stored NIFTY 50 closes");
    expect(body.note).toContain("FETCH ALL DATA");
    expect(body.meta.nCloses).toBe(10);
    expect(body.meta.firstDateKey).toBe("2026-01-01");
    expect(body.meta.lastDateKey).toBe("2026-01-10");
  });

  test("420 stored closes → the fitted 3-state contract", async () => {
    for (let i = 0; i < 420; i++) {
      const d = new Date(2025, 0, 1 + i);
      T.marketIndicatorPoints.push({
        name: "NIFTY_50",
        dateKey: d.toISOString().slice(0, 10),
        value: 1000 * (1 + 0.0004 * i + 0.01 * Math.sin(i * 1.7)),
      });
    }
    const res = await getRegime3();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      states: Array<{ label: string; meanAnnualizedPct: number | null; volAnnualizedPct: number | null; sharePct: number | null }>;
      transition: Array<[number, number, number]> | null;
      currentStateProbs: [number, number, number] | null;
      currentState: string | null;
      path: string[] | null;
      n?: number;
      meta: { nCloses: number };
    };
    expect(body.ok).toBe(true);
    expect(body.states.length).toBe(3);
    expect(body.states.map((s) => s.label)).toEqual(["bull", "sideways", "bear"]);
    expect(body.meta.nCloses).toBe(420);
    expect(body.transition).not.toBe(null);
    for (const row of body.transition ?? []) {
      const sum = row[0] + row[1] + row[2];
      expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
    }
    expect(body.currentStateProbs).not.toBe(null);
    const probs = body.currentStateProbs!;
    expect(probs[0] + probs[1] + probs[2]).toBeCloseTo(1, 6);
    for (const p of probs) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
    expect(body.currentState).not.toBe(null);
    expect(["bull", "sideways", "bear"]).toContain(body.currentState as string);
    expect(body.path?.length).toBe(419);
  });

  test("the 30-minute deterministic cache: a later call with an EMPTIED table still returns the cached fit", async () => {
    T.marketIndicatorPoints = [];
    const res = await getRegime3();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; meta: { nCloses: number } };

    expect(body.ok).toBe(true);
    expect(body.meta.nCloses).toBe(420);
  });
});

describe("GET /api/shareholder-yield?ticker= — dividends + buybacks − dilution", () => {
  test("no ticker → 400", async () => {
    const res = await getShareholderYield(req("http://localhost/api/shareholder-yield"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("ticker required");
  });

  test("unknown company, no rows → the honest-null result", async () => {
    const res = await getShareholderYield(req("http://localhost/api/shareholder-yield?ticker=NOPE"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticker: string; result: { dividendYieldPct: number | null; buybackYieldPct: number | null; netShareholderYieldPct: number | null; notes: string[] } };
    expect(body.ticker).toBe("NOPE");
    expect(body.result.dividendYieldPct).toBe(null);
    expect(body.result.buybackYieldPct).toBe(null);
    expect(body.result.netShareholderYieldPct).toBe(null);
    expect(Array.isArray(body.result.notes)).toBe(true);
  });

  test("fed: the 12-month window law + exact dividend yield + honest unknown-buyback count + dilution", async () => {
    T.companies.push({ ticker: "SY", name: "SY Ltd", sector: "IT", price: 100, marketCapCr: 1000 });

    T.dividends.push(
      { ticker: "SY", exDateKey: todayKey(), amount: 3 },
      { ticker: "SY", exDateKey: keyIn(-30), amount: 2 },
      { ticker: "SY", exDateKey: "2024-06-01", amount: 7 },
    );

    T.corpActions.push(
      { ticker: "SY", companyName: "SY Ltd", kind: "BUYBACK", ratio: null, valueCr: 500, dateKey: keyIn(-10), exDateKey: null, recordDateKey: null, occurredAt: new Date(Date.now() - 10 * DAY_MS) },
      { ticker: "SY", companyName: "SY Ltd", kind: "BUYBACK", ratio: null, valueCr: null, dateKey: keyIn(-5), exDateKey: null, recordDateKey: null, occurredAt: new Date(Date.now() - 5 * DAY_MS) },
      { ticker: "SY", companyName: "SY Ltd", kind: "BUYBACK", ratio: null, valueCr: 999, dateKey: "2025-01-01", exDateKey: null, recordDateKey: null, occurredAt: new Date("2025-01-01") },
    );
    T.financialYears.push(
      { company: { ticker: "SY" }, year: 2024, shares: 100 },
      { company: { ticker: "SY" }, year: 2025, shares: 105 },
    );
    const res = await getShareholderYield(req("http://localhost/api/shareholder-yield?ticker=SY"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticker: string; result: { dividendYieldPct: number | null; buybackYieldPct: number | null; dilutionPct: number | null; netShareholderYieldPct: number | null; components: Array<{ key: string }>; notes: string[] } };
    expect(body.ticker).toBe("SY");
    expect(body.result.dividendYieldPct).toBe(5);
    expect(body.result.buybackYieldPct).toBe(50);
    expect(body.result.dilutionPct).not.toBe(null);
    expect(body.result.dilutionPct!).toBeGreaterThan(0);
    expect(Number.isFinite(body.result.netShareholderYieldPct)).toBe(true);
    expect(Array.isArray(body.result.components)).toBe(true);
    expect(Array.isArray(body.result.notes)).toBe(true);
  });
});

describe("GET/POST /api/signals/ledger — the append-only signal ledger surface", () => {
  test("GET: limit clamping 1–200, unparseable → 50; the stats echo + the Rule 9 note", async () => {
    let res = await getLedger(req("http://localhost/api/signals/ledger?limit=999"));
    expect(res.status).toBe(200);
    let body = (await res.json()) as { ok: boolean; stats: unknown; note: string };
    expect(body.ok).toBe(true);
    expect(slState.lastLimit).toBe(200);
    expect(body.stats).toEqual(slState.stats);
    expect(body.note).toContain("never advice");

    res = await getLedger(req("http://localhost/api/signals/ledger?limit=3"));
    body = (await res.json()) as typeof body;
    expect(slState.lastLimit).toBe(3);

    res = await getLedger(req("http://localhost/api/signals/ledger?limit=abc"));
    body = (await res.json()) as typeof body;
    expect(slState.lastLimit).toBe(50);

    res = await getLedger(req("http://localhost/api/signals/ledger"));
    body = (await res.json()) as typeof body;
    expect(slState.lastLimit).toBe(50);
  });

  test("POST: the due-outcome grader echo", async () => {
    const res = await postLedger();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; graded: number; pending: number; signalsSeen: number; contractsGraded: number };
    expect(body.ok).toBe(true);
    expect(body.graded).toBe(4);
    expect(body.pending).toBe(7);
    expect(body.signalsSeen).toBe(11);
    expect(body.contractsGraded).toBe(9);
  });

  test("GET failure → ok:false 500, nothing fabricated", async () => {
    slState.statsError = true;
    const res = await getLedger(req("http://localhost/api/signals/ledger"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("nothing is fabricated");
  });

  test("POST failure → ok:false 500, windows stay pending", async () => {
    slState.gradeError = true;
    const res = await postLedger();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("nothing is guessed");
  });
});
