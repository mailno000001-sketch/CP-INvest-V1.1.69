import { beforeEach, describe, expect, mock, test } from "bun:test";

import { ENGINE_REGISTRY_VERSION } from "@/lib/engine/registry";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let problemRows: Array<{ id: string; kind: string; where: string; detail: string | null; severity: string; status: string; fixedBy?: string; fixedAt?: Date; updatedAt?: Date }> = [];
let healActions: Array<Record<string, unknown>> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

let improvementSuggestionRows: Array<{ status: string; area: string }> = [
  { status: "open", area: "api-health" },
  { status: "open", area: "feature-gap" },
  { status: "dismissed", area: "feature-gap" },
];
let rawIntegrityOk = true;

let fullIntegrityCalls = 0;
let quickCheckCalls = 0;
let orphanFy = 0;
let orphanHold = 0;
let liveStockCount = 6000;
let fundCount = 14000;
let companyCount = 5000;
let withFyCount = 4900;
let researchTotal = 5000;
let researchDeep = 4900;
let parkedCount = 0;
let benchmarkPoints = 200;
let watchRows: Array<{ ticker: string; c: number }> = [];
let liveStockStale = 0;
let fundStale = 0;
let maxNavDateKey: string | null = null;

let priceDayKeys: string[] = [];
let bhavcopyDayKeys: string[] = [];
let ohlcDayKeys: string[] = [];
let updateManyCalls: Array<{ where: unknown; data: unknown }> = [];
let insiderTrackerRows = 8;
let caTrackerRows = 15;
let quoteVerifiedPartial = 300;
let quoteRejected = 0;
let quoteRejectedDerived = 0;
let orderVerifiedPartial = 3;
let orderRejected = 5;
const technicalReadyCompanies = 150;

let styleSnapshotRows: Array<{ fundId: string; asOfKey: string; styleJson: string; createdAt: Date }> = [
  { fundId: "fund-1", asOfKey: "2026-10-01", styleJson: JSON.stringify({ medianHoldingMcapCr: 82000, top10WeightPct: 55, resolvedWeightPct: 62, topSectors: [] }), createdAt: new Date("2026-10-01T00:00:00Z") },
  { fundId: "fund-1", asOfKey: "2026-10-11", styleJson: JSON.stringify({ medianHoldingMcapCr: 84000, top10WeightPct: 56, resolvedWeightPct: 63, topSectors: [] }), createdAt: new Date("2026-10-11T00:00:00Z") },
];
let styleSnapshotReadThrows = false;

let weightLearnLogRows: Array<{ changesJson: string; createdAt: Date }> = [];
let weightLearnLogReadThrows = false;

let journalRows: Array<Record<string, unknown>> = [];

let predictionSnapshotTotal = 200;
let predictionRefusedRows = 24;
let predictionSnapshotReadThrows = false;

const fakeDb = {
  problemLog: {
    findFirst: async (args: { where: { kind: string; where: string; status?: string } }) =>
      problemRows.find((p) => p.kind === args.where.kind && p.where === args.where.where && p.status === "open") ?? null,
    create: async (args: { data: Record<string, unknown> }) => {
      problemRows.push({ id: `p${problemRows.length}`, kind: String(args.data.kind), where: String(args.data.where), detail: (args.data.detail as string) ?? null, severity: String(args.data.severity ?? "warn"), status: "open", updatedAt: new Date() });
      return args.data;
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = problemRows.find((p) => p.id === args.where.id);
      if (row) Object.assign(row, { detail: args.data.detail ?? row.detail, severity: args.data.severity ?? row.severity, updatedAt: args.data.updatedAt ?? row.updatedAt });
      return args;
    },
    updateMany: async (args: { where: { status?: string; where?: { startsWith?: string }; kind?: { in?: string[] } | string; updatedAt?: { lt?: Date } }; data: Record<string, unknown> }) => {
      updateManyCalls.push(args);
      let count = 0;
      for (const p of problemRows) {
        const statusOk = !args.where.status || p.status === args.where.status;
        const prefix = args.where.where?.startsWith;
        const whereOk = !prefix || p.where.startsWith(prefix);

        const kinds = (args.where.kind as { in?: string[] } | undefined)?.in;
        const kindStr = typeof args.where.kind === "string" ? args.where.kind : null;
        const kindOk = kinds ? kinds.includes(p.kind) : kindStr ? p.kind === kindStr : true;
        const updBefore = args.where.updatedAt?.lt;
        const updOk = !updBefore || (p.updatedAt != null && p.updatedAt < updBefore);
        if (statusOk && whereOk && kindOk && updOk) {
          Object.assign(p, { status: (args.data.status as string) ?? p.status, fixedBy: args.data.fixedBy, fixedAt: args.data.fixedAt ?? p.fixedAt, updatedAt: args.data.updatedAt ?? p.updatedAt });
          count++;
        }
      }
      return { count };
    },
    count: async (args?: { where?: unknown }) => (args?.where && (args.where as { status?: string }).status === "open" ? problemRows.filter((p) => p.status === "open").length : problemRows.length),
    findMany: async () => problemRows.slice(0, 25),
    deleteMany: async () => ({ count: 0 }),
  },
  healAction: {
    create: async (args: { data: Record<string, unknown> }) => {
      healActions.push({ ...args.data, createdAt: new Date() });
      return args.data;
    },
    findMany: async (args: { where?: { category?: string }; take?: number; orderBy?: unknown }) =>
      healActions.filter((a) => !args.where?.category || a.category === args.where.category).slice(0, args.take ?? 25),
    count: async () => healActions.length,
    deleteMany: async () => ({ count: 0 }),
    findFirst: async () => null,
  },

  fundManagerEvent: { count: async () => 0 },
  indexRebalanceEvent: { count: async () => 0 },
  concallTranscript: { count: async () => 0 },
  regulatorDataPoint: {
    count: async () => 0,

    findMany: async () => [],
  },

  announcement: { count: async () => 0 },

  fpiSectorFlowDay: { count: async () => 0 },
  marketIndicatorPoint: { count: async () => 0 },

  mfDividendEvent: { count: async () => 0 },
  sebiOrderRow: { count: async () => 0 },

  bseBhavcopyRow: { count: async () => 0 },
  bseDeliveryRow: {
    count: async () => 0,
    groupBy: async () => [],
  },

  bhavcopyArchiveRow: {
    groupBy: async (args: { by: string[]; where?: { dateKey?: { in?: string[] } } }) => {
      const inList = args?.where?.dateKey?.in;
      const keys = inList ? bhavcopyDayKeys.filter((k) => inList.includes(k)) : bhavcopyDayKeys.slice();
      return keys.map((k) => ({ dateKey: k }));
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) => {
      if (args.where.key === "dataRebuildStatus") return null;
      return appSettingRows.find((r) => r.key === args.where.key) ?? null;
    },
    upsert: async (args: { where: { key: string }; create: { key: string; value: string } }) => {
      appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      appSettingRows.push({ key: args.create.key, value: args.create.value });
      return args.create;
    },
  },

  improvementSuggestion: {
    findMany: async () => improvementSuggestionRows.slice(),
  },

  fundStyleSnapshot: {
    findMany: async (args?: { take?: number; orderBy?: unknown; select?: unknown }) => {
      if (styleSnapshotReadThrows) throw new Error("simulated FundStyleSnapshot read failure");
      const sorted = [...styleSnapshotRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return sorted.slice(0, args?.take ?? sorted.length).map((r) => ({ ...r }));
    },
  },

  weightLearnLog: {
    findMany: async (args?: { take?: number; orderBy?: unknown; select?: unknown }) => {
      if (weightLearnLogReadThrows) throw new Error("simulated WeightLearnLog read failure");
      const sorted = [...weightLearnLogRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return sorted.slice(0, args?.take ?? sorted.length).map((r) => ({ ...r }));
    },
  },
  liveStock: {
    count: async (args?: { where?: unknown }) => {
      if (args?.where && (args.where as { price?: { not: null } }).price) return liveStockStale;
      return liveStockCount;
    },
    deleteMany: async () => ({ count: 0 }),
  },
  mutualFund: {
    count: async (args?: { where?: unknown }) => {
      if (args?.where && (args.where as { nav?: { not: null } }).nav) return fundStale;
      return fundCount;
    },
  },
  verificationLog: {

    count: async (args?: { where?: { entityKind?: string; verdict?: string | { in?: string[] }; field?: { contains?: string; not?: { contains?: string } } } }) => {
      const kind = args?.where?.entityKind;
      const verdict = args?.where?.verdict;
      const field = args?.where?.field;
      if (kind === "stock-quote") {
        if (verdict === "REJECTED") {

          if (field?.contains === "price") return Math.max(0, quoteRejected - quoteRejectedDerived);
          if (field?.not) return quoteRejectedDerived;
          return quoteRejected;
        }
        return quoteVerifiedPartial;
      }
      if (kind === "order") return verdict === "REJECTED" ? orderRejected : orderVerifiedPartial;
      return verdict === "REJECTED" ? quoteRejected + orderRejected : quoteVerifiedPartial + orderVerifiedPartial;
    },
  },
  researchResult: {
    count: async (args?: { where?: unknown }) => {
      const w = args?.where as { deepJson?: unknown; status?: string } | undefined;
      if (w?.deepJson !== undefined) return researchDeep;
      if (w?.status === "parked") return parkedCount;
      return researchTotal;
    },
    updateMany: async (args: { where: unknown; data: unknown }) => {
      updateManyCalls.push(args);
      return { count: parkedCount };
    },
  },
  stockPricePoint: {
    count: async (args?: { where?: { ticker?: string } }) => (args?.where?.ticker === "NIFTYBEES" ? benchmarkPoints : 0),

    findMany: async () => [],

    groupBy: async (args: { by: string[]; orderBy?: { dateKey?: string }; take?: number; where?: { dateKey?: { in?: string[] }; high?: { not?: null }; low?: { not?: null } } }) => {
      const isOhlcShape = args?.where?.high != null || args?.where?.low != null;
      if (isOhlcShape) {
        const inList = args?.where?.dateKey?.in;
        const keys = inList ? ohlcDayKeys.filter((k) => inList.includes(k)) : ohlcDayKeys.slice();
        return keys.map((k) => ({ dateKey: k }));
      }
      const desc = args?.orderBy?.dateKey === "desc";
      const keys = priceDayKeys.slice().sort((a, b) => (a < b ? (desc ? 1 : -1) : a > b ? (desc ? -1 : 1) : 0));
      return (typeof args?.take === "number" ? keys.slice(0, args.take) : keys).map((k) => ({ dateKey: k }));
    },
  },

  decisionJournalEntry: {
    findMany: async () => journalRows.slice(),
  },
  holding: { findMany: async () => [] },
  $executeRawUnsafe: async (sql: string) => {

    if (sql.startsWith("DELETE FROM FinancialYear")) {
      orphanFy = 0;
      return 1;
    }
    if (sql.startsWith("DELETE FROM FundHolding")) {
      orphanHold = 0;
      return 1;
    }
    return 0;
  },
  $queryRawUnsafe: async (sql: string) => {
    if (sql.includes("PRAGMA integrity_check")) {
      fullIntegrityCalls++;
      return [{ integrity_check: rawIntegrityOk ? "ok" : "bad page" }];
    }
    if (sql.includes("PRAGMA quick_check")) {
      quickCheckCalls++;
      return [{ quick_check: rawIntegrityOk ? "ok" : "bad page" }];
    }
    if (sql.includes("FROM SastTrade")) return [{ n: BigInt(insiderTrackerRows) }];
    if (sql.includes("FROM CorporateActionRow")) return [{ n: BigInt(caTrackerRows) }];
    if (sql.includes("FROM FinancialYear f LEFT JOIN Company")) return [{ n: BigInt(orphanFy) }];
    if (sql.includes("FROM FundHolding h LEFT JOIN MutualFund")) return [{ n: BigInt(orphanHold) }];
    if (sql.includes("COUNT(*) AS n FROM LiveStock")) return [{ n: BigInt(liveStockCount) }];
    if (sql.includes("COUNT(*) AS n FROM MutualFund")) return [{ n: BigInt(fundCount) }];
    if (sql.includes("COUNT(*) AS n FROM Company")) return [{ n: BigInt(companyCount) }];
    if (sql.includes("COUNT(DISTINCT companyId)")) return [{ n: BigInt(withFyCount) }];
    if (sql.includes("COUNT(*) AS n FROM ResearchResult")) return [{ n: BigInt(researchTotal) }];
    if (sql.includes("deepJson IS NOT NULL")) return [{ n: BigInt(researchDeep) }];
    if (sql.includes("MAX(navDate)")) return [{ maxKey: maxNavDateKey }];
    if (sql.includes("FROM WatchlistItem w WHERE w.kind = 'STOCK'")) return watchRows;
    if (sql.includes("FROM WatchlistItem w WHERE w.kind = 'FUND'")) return [];
    if (sql.includes("GROUP BY fundId HAVING")) return [{ n: BigInt(50) }];

    if (sql.includes("COUNT(*) AS n FROM FundStyleSnapshot")) return [{ n: BigInt(styleSnapshotRows.length) }];

    if (sql.includes("GROUP BY ticker HAVING COUNT(*) >= 20")) return [{ n: BigInt(technicalReadyCompanies) }];

    if (sql.includes("FROM PredictionSnapshot WHERE method")) return [{ n: BigInt(predictionRefusedRows) }];
    if (sql.includes("FROM PredictionSnapshot")) {
      if (predictionSnapshotReadThrows) throw new Error("simulated PredictionSnapshot read failure");
      return [{ n: BigInt(predictionSnapshotTotal) }];
    }
    return [{ n: BigInt(0) }];
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));

const realUniverse = await import("../../src/lib/market-data/universe");
const realPriceBackfill = await import("../../src/lib/market-data/price-backfill");
const realMfNavBackfill = await import("../../src/lib/market-data/mf-nav-backfill");
const realDeepHistory = await import("../../src/lib/market-data/deep-history");
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
const realInsiderTracker = await import("../../src/lib/market-data/insider-tracker");
const realCaTracker = await import("../../src/lib/market-data/corporate-actions-tracker");
const realMfTracker = await import("../../src/lib/market-data/mutual-fund-tracker");
const realOrderTracker = await import("../../src/lib/market-data/order-tracker");

const repairCalls: string[] = [];

const sweepOrderWinsCalls: Array<{ force?: boolean }> = [];
mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  warmLiveMarket: async () => {
    repairCalls.push("warmLiveMarket");
    liveStockCount = 6000;
  },
  ensureExtendedUniverse: async () => {
    repairCalls.push("ensureExtendedUniverse");
  },
  syncTickertapeQuotes: async () => {
    repairCalls.push("syncTickertapeQuotes");
  },
  syncYahooEnrichment: async () => {
    repairCalls.push("syncYahooEnrichment");
    return 5;
  },
}));
mock.module("@/lib/market-data/price-backfill", () => ({
  ...realPriceBackfill,
  backfillBenchmark: async () => ({ ticker: "NIFTYBEES", ok: true, pointsWritten: 10 }),
  backfillTickerPriceHistory: async (t: string) => ({ ticker: t, ok: true, pointsWritten: 30 }),
  backfillBatch: async () => ({ processed: 0, pointsWritten: 0, results: [] }),
  pickBackfillScope: async () => [],
}));
mock.module("@/lib/market-data/mf-nav-backfill", () => ({
  ...realMfNavBackfill,
  backfillNavBatch: async () => ({ scanned: 10, backfilled: 10, skipped: 0, pointsWritten: 400, errors: 0, remainingFunds: 1, totalPoints: 4000 }),
}));
mock.module("@/lib/market-data/deep-history", () => ({
  ...realDeepHistory,
  pickDeepHistoryScope: async () => ["A", "B"],
  extendBatch: async () => ({ processed: 2, rowsInserted: 11, results: [] }),
}));

mock.module("@/lib/market-data/insider-tracker", () => ({
  ...realInsiderTracker,
  sweepInsiderTrades: async () => {
    repairCalls.push("sweepInsiderTrades");
    return { ok: true, searches: 37, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, rejected: 0, llm: "used" };
  },
}));
mock.module("@/lib/market-data/corporate-actions-tracker", () => ({
  ...realCaTracker,
  sweepCorporateActions: async () => {
    repairCalls.push("sweepCorporateActions");
    return { ok: true, searches: 39, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, rejected: 0, exchangeFeed: null, llm: "used" };
  },
}));

mock.module("@/lib/market-data/order-tracker", () => ({
  ...realOrderTracker,
  sweepOrderWins: async (options?: { force?: boolean }) => {
    repairCalls.push("sweepOrderWins");
    sweepOrderWinsCalls.push({ force: options?.force });
    return { ok: true, searches: 19, hits: 0, candidates: 0, persisted: 0, announcements: 0, unresolved: 0, skippedKnown: 0, completions: 0, rejected: 0, llm: "used" };
  },
}));

mock.module("@/lib/market-data/mutual-fund-tracker", () => ({
  ...realMfTracker,
  importAmfiMasterList: async () => {
    repairCalls.push("importAmfiMasterList");
    return { fetched: true, parsed: 14_000, upserted: 14_000, created: 0, updated: 5_509, skippedDuplicates: 0, navPointsRecorded: 14_000 };
  },
}));
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => true,
}));

const problemLog = await import(
  require.resolve("../../src/lib/market-data/problem-log") + "?iso=self-heal-service-test"
);
mock.module(require.resolve("../../src/lib/market-data/problem-log"), () => problemLog);
const MFT_PATH = require.resolve("@/lib/market-data/mutual-fund-tracker");
mock.module(MFT_PATH, () => ({
  ...realMfTracker,
  importAmfiMasterList: async () => {
    repairCalls.push("importAmfiMasterList");
    return { fetched: true, parsed: 14_000, upserted: 14_000, created: 0, updated: 5_509, skippedDuplicates: 0, navPointsRecorded: 14_000 };
  },
}));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

for (const poisoned of [
  require.resolve("@/lib/db"),
  require.resolve("@/lib/market-data/problem-log"),
  require.resolve("@/lib/market-data/mutual-fund-tracker"),
  require.resolve("@/lib/market-data/universe"),
  require.resolve("@/lib/market-data/price-backfill"),
  require.resolve("@/lib/market-data/mf-nav-backfill"),
  require.resolve("@/lib/market-data/deep-history"),
  require.resolve("@/lib/market-data/insider-tracker"),
  require.resolve("@/lib/market-data/corporate-actions-tracker"),
  require.resolve("@/lib/auto-fetch-control"),

  require.resolve("@/lib/market-data/history-backfill"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const SH_PATH = require.resolve("../../src/lib/market-data/self-heal-service");
const SH_FRESH = SH_PATH + "?iso=self-heal-service-test";
if (require.cache[SH_PATH]) delete require.cache[SH_PATH];

const realDbBootstrap = await import("../../src/lib/db-bootstrap");
const bootProbeFile = path.join(os.tmpdir(), `db-bootstrap-probe-${process.pid}.db`);
fs.writeFileSync(bootProbeFile, "probe");
const dbBootstrapHealthy = { created: false, dbPath: bootProbeFile, note: "database file present" };
let dbBootstrapState: { created: boolean; dbPath: string | null; note: string } = { ...dbBootstrapHealthy };
mock.module("@/lib/db-bootstrap", () => ({
  ...realDbBootstrap,
  ensureDatabaseFile: () => dbBootstrapState,
}));

const HB_FRESH = await import(
  require.resolve("@/lib/market-data/history-backfill") + "?iso=self-heal-service-test-hb"
);
mock.module(require.resolve("@/lib/market-data/history-backfill"), () => HB_FRESH);
mock.module("@/lib/market-data/history-backfill", () => HB_FRESH);
const { detect, runHealPass } = (await import(SH_FRESH)) as typeof import("../../src/lib/market-data/self-heal-service");

beforeEach(() => {

  mock.module("@/lib/db", () => ({ db: fakeDb }));
  mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));
  problemRows = [];
  healActions = [];
  appSettingRows = [];
  dbBootstrapState = { ...dbBootstrapHealthy };
  fullIntegrityCalls = 0;
  quickCheckCalls = 0;
  improvementSuggestionRows = [
    { status: "open", area: "api-health" },
    { status: "open", area: "feature-gap" },
    { status: "dismissed", area: "feature-gap" },
  ];
  updateManyCalls = [];
  repairCalls.length = 0;
  rawIntegrityOk = true;
  orphanFy = 0;
  orphanHold = 0;
  liveStockCount = 6000;
  fundCount = 14000;
  companyCount = 5000;
  withFyCount = 4900;
  researchTotal = 5000;
  researchDeep = 4900;
  parkedCount = 0;
  benchmarkPoints = 200;
  watchRows = [];
  liveStockStale = 0;
  fundStale = 0;
  maxNavDateKey = new Date().toISOString().slice(0, 10);
  priceDayKeys = [];
  bhavcopyDayKeys = [];
  ohlcDayKeys = [];
  insiderTrackerRows = 8;
  caTrackerRows = 15;
  quoteVerifiedPartial = 300;
  quoteRejected = 0;
  quoteRejectedDerived = 0;
  orderVerifiedPartial = 3;
  orderRejected = 5;
  styleSnapshotRows = [
    { fundId: "fund-1", asOfKey: "2026-10-01", styleJson: JSON.stringify({ medianHoldingMcapCr: 82000, top10WeightPct: 55, resolvedWeightPct: 62, topSectors: [] }), createdAt: new Date("2026-10-01T00:00:00Z") },
    { fundId: "fund-1", asOfKey: "2026-10-11", styleJson: JSON.stringify({ medianHoldingMcapCr: 84000, top10WeightPct: 56, resolvedWeightPct: 63, topSectors: [] }), createdAt: new Date("2026-10-11T00:00:00Z") },
  ];
  styleSnapshotReadThrows = false;

  weightLearnLogRows = [];
  weightLearnLogReadThrows = false;

  journalRows = [];

  predictionSnapshotTotal = 200;
  predictionRefusedRows = 24;
  predictionSnapshotReadThrows = false;
});

describe("problem-log — the intake", () => {
  test("a new problem is created open", async () => {
    await problemLog.logProblem({ kind: "fetch-failure", where: "live-import/x", detail: "boom" });
    expect(problemRows.length).toBe(1);
    expect(problemRows[0].status).toBe("open");
    expect(problemRows[0].severity).toBe("warn");
  });

  test("the SAME open problem refreshes instead of duplicating", async () => {
    await problemLog.logProblem({ kind: "fetch-failure", where: "live-import/x", detail: "boom 1" });
    await problemLog.logProblem({ kind: "fetch-failure", where: "live-import/x", detail: "boom 2" });
    expect(problemRows.length).toBe(1);
    expect(problemRows[0].detail).toBe("boom 2");
  });

  test("detail is capped at 400 chars", async () => {
    await problemLog.logProblem({ kind: "engine-error", where: "w", detail: "x".repeat(600) });
    expect((problemRows[0].detail ?? "").length).toBeLessThanOrEqual(400);
  });

  test("logHealAction writes the change with category + routine", async () => {
    await problemLog.logHealAction({ category: "repair", routine: "nav-backfill", action: "fetched 400 points" });
    expect(healActions.length).toBe(1);
    expect(healActions[0].category).toBe("repair");
    expect(healActions[0].routine).toBe("nav-backfill");
  });

  test("markProblemsFixed closes by where-prefix", async () => {
    await problemLog.logProblem({ kind: "data-gap", where: "check:nav-history-coverage", detail: "thin" });
    const n = await problemLog.markProblemsFixed("check:nav-history-coverage", "nav-backfill");
    expect(n).toBe(1);
    expect(problemRows[0].status).toBe("fixed");
  });

  test("v1.7.2 retireStaleRateLimits — a quiet 6h+ throttle episode is retired, fresh/other rows stay open", async () => {

    await problemLog.logProblem({
      kind: "rate-limit",
      where: "live-import/importOneCompany:rate-limited",
      detail: "screener.in throttled an import (latest: ATHERENERG) — retryable after the cooldown ladder: HTTP 429",
      severity: "info",
    });

    await problemLog.logProblem({ kind: "rate-limit", where: "some-other-source:rate-limited", detail: "fresh 429 minutes ago", severity: "info" });

    await problemLog.logProblem({ kind: "fetch-failure", where: "live-import/importOneCompany:SOMEOTHER", detail: "old failure, also stale" });

    problemRows[0].updatedAt = new Date(Date.now() - 7 * 3_600_000);
    problemRows[2].updatedAt = new Date(Date.now() - 7 * 3_600_000);
    const n = await problemLog.retireStaleRateLimits();
    expect(n).toBe(1);
    expect(problemRows[0].status).toBe("fixed");
    expect(problemRows[0].fixedBy).toBe("stale-throttle-episode-ended");
    expect(problemRows[1].status).toBe("open");
    expect(problemRows[2].status).toBe("open");
  });
});

describe("detect — the health checks", () => {
  test("healthy DB → high score, zero problems", async () => {
    const d = await detect(false);
    expect(d.report.score).toBeGreaterThanOrEqual(95);
    expect(d.problems.length).toBe(0);
    const integrity = d.report.checks.find((c) => c.id === "db-integrity");
    expect(integrity?.status).toBe("PASS");
    const math = d.report.checks.find((c) => c.id === "math-kernel");
    expect(math?.status).toBe("PASS");
  });

  test("Wave 2.5: no stored daily prices yet → the coverage check PASSes with the honest fresh note (never a problem)", async () => {
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("no stored daily prices yet");
    expect(d.problems.find((p) => p.where === "check:bhavcopy-hl-coverage")).toBeUndefined();
  });

  test("Wave 2.5: full weekday coverage → PASS naming the real ranges; a hole majority → INFO with the lane's FETCH ALL pointer (status, not a defect)", async () => {

    priceDayKeys = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
    bhavcopyDayKeys = [...priceDayKeys];
    let d = await detect(false);
    let check = d.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("5/5");
    expect(check?.detail).toContain("real ranges");

    bhavcopyDayKeys = ["2026-11-02", "2026-11-03"];
    d = await detect(false);
    check = d.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check?.status).toBe("INFO");
    expect(check?.detail).toContain("2/5");
    expect(check?.detail).toContain("understate the stop distance");
    expect(check?.detail).toContain("status, not a defect");
    expect(d.problems.find((p) => p.where === "check:bhavcopy-hl-coverage")).toBeUndefined();
  });

  test("D1: the store's own Yahoo-sourced OHLC completes the union where the NSE archive is walled — the PASS branch names both sources", async () => {
    priceDayKeys = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
    bhavcopyDayKeys = ["2026-11-02", "2026-11-03"];
    ohlcDayKeys = ["2026-11-04", "2026-11-05", "2026-11-06"];
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("5/5");
    expect(check?.detail).toContain("Yahoo-sourced OHLC (D1)");
    expect(d.problems.find((p) => p.where === "check:bhavcopy-hl-coverage")).toBeUndefined();

    ohlcDayKeys = [...priceDayKeys];
    const d2 = await detect(false);
    const check2 = d2.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check2?.detail).toContain("5/5");
  });

  test("Wave 2.5: the calendar read itself fails (database error) → FAIL, the only true defect branch", async () => {
    priceDayKeys = ["2026-11-02"];

    const fakeDbAny = fakeDb as Record<string, unknown>;
    const model = fakeDbAny.bhavcopyArchiveRow as { groupBy: unknown };
    const realGroupBy = model.groupBy;
    model.groupBy = async () => {
      throw new Error("db blip");
    };
    const d = await detect(false);
    model.groupBy = realGroupBy;
    const check = d.report.checks.find((c) => c.id === "bhavcopy-hl-coverage");
    expect(check?.status).toBe("FAIL");
    expect(check?.detail).toContain("database error");
  });

  test("v1.9.2-review check 0: database file present → PASS, no problem opened", async () => {
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "db-file-present");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toBe("database file present");
    expect(d.problems.find((p) => p.where === "check:db-file-present")).toBeUndefined();
  });

  test("v1.9.2-review check 0: the bootstrap CREATED the file this boot → PASS with the honest fresh-database note", async () => {
    dbBootstrapState = {
      created: true,
      dbPath: bootProbeFile,
      note: "database file was missing — a fresh schema-only database was created from the template (no data yet; run FETCH ALL DATA to fill it)",
    };
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "db-file-present");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("FETCH ALL DATA");
    expect(d.problems.find((p) => p.where === "check:db-file-present")).toBeUndefined();
  });

  test("v1.9.2-review check 0: file STILL missing (no template could restore it) → FAIL opens the high-severity problem", async () => {
    dbBootstrapState = {
      created: false,
      dbPath: "/definitely/not/there/custom.db",
      note: "database file MISSING and no db/schema-template.db found — the app will report database errors until `bun run db:push` (or FETCH ALL DATA after a push) creates it",
    };
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "db-file-present");
    expect(check?.status).toBe("FAIL");
    expect(check?.detail).toContain("MISSING");
    const problem = d.problems.find((p) => p.where === "check:db-file-present");
    expect(problem?.kind).toBe("integrity");
    expect(problem?.severity).toBe("high");
    expect(problem?.routine).toBe("integrity-check");
  });

  test("v1.9.2-review check 0: a non-SQLite DATABASE_URL (external database) → skipped honestly, no FAIL", async () => {
    dbBootstrapState = {
      created: false,
      dbPath: null,
      note: "DATABASE_URL is not a SQLite file: URL — bootstrap skipped (external database)",
    };
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "db-file-present");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("skipped");
    expect(d.problems.find((p) => p.where === "check:db-file-present")).toBeUndefined();
  });

  test("v1.7.11 check 20: a valid suggestion store → PASS with the dismissed count quoted", async () => {
    const d = await detect(false);
    const store = d.report.checks.find((c) => c.id === "improvement-store");
    expect(store?.status).toBe("PASS");
    expect(store?.detail).toContain("3 suggestion(s) stored");
    expect(store?.detail).toContain("1 dismissed and restorable");
    expect(d.problems.find((p) => p.where === "check:improvement-store")).toBeUndefined();
  });

  test("v1.7.11 check 20: an unknown status or area → WARN (integrity) so the dismissed list cannot silently drop rows", async () => {
    improvementSuggestionRows = [
      { status: "open", area: "api-health" },
      { status: "archived", area: "feature-gap" },
      { status: "dismissed", area: "quantum-woo" },
    ];
    const d = await detect(true);
    const store = d.report.checks.find((c) => c.id === "improvement-store");
    expect(store?.status).toBe("WARN");
    expect(store?.detail).toContain("2 of 3 suggestion row(s)");
    expect(d.problems.some((p) => p.where === "check:improvement-store" && p.kind === "integrity")).toBe(true);
  });

  test("v1.7.11 check 20: an unreadable store → FAIL, never a crash", async () => {
    const original = fakeDb.improvementSuggestion.findMany;
    fakeDb.improvementSuggestion.findMany = async () => {
      throw new Error("table locked");
    };
    try {
      const d = await detect(false);
      const store = d.report.checks.find((c) => c.id === "improvement-store");
      expect(store?.status).toBe("FAIL");
      expect(store?.detail).toContain("unreadable");
    } finally {
      fakeDb.improvementSuggestion.findMany = original;
    }
  });

  test("v4.23.3 check 21: all books engines registered + honest probe + full cite coverage → PASS", async () => {
    const d = await detect(false);
    const books = d.report.checks.find((c) => c.id === "books-layer");
    expect(books?.status).toBe("PASS");

    expect(books?.detail).toContain("all 5 books engines registered");
    expect(books?.detail).toContain("R&F rule codes linked");
    expect(books?.detail).toContain("Mukherjea 15/15");
    expect(books?.detail).toContain("Lynch 34/34");
    expect(books?.detail).toContain("Greenblatt 4/4 (the Magic Formula rows");
    expect(d.problems.find((p) => p.where === "check:books-layer")).toBeUndefined();
  });

  test("v4.23.3 check 21: the probe runs the REAL book engines in-process (the live probe, not a static claim)", async () => {

    const d = await detect(false);
    const books = d.report.checks.find((c) => c.id === "books-layer");
    expect(books?.detail).toContain("probe on an empty record");
    expect(books?.detail).toContain("abstain honestly");
  });

  test("v4.24.0 check 22: all 3 Part-A engines registered + honest empty-record probe + cap boundary → PASS", async () => {
    const d = await detect(false);
    const honesty = d.report.checks.find((c) => c.id === "scoring-honesty");
    expect(honesty?.status).toBe("PASS");
    expect(honesty?.detail).toContain("all 3 Part-A engines registered");
    expect(honesty?.detail).toContain("overlay abstains honestly");
    expect(honesty?.detail).toContain("90→70");
    expect(d.problems.find((p) => p.where === "check:scoring-honesty")).toBeUndefined();
  });

  test("v4.24.0 check 22: the probe runs the REAL Part-A engines in-process (empty inputs + the A1 cap boundary)", async () => {
    const d = await detect(false);
    const honesty = d.report.checks.find((c) => c.id === "scoring-honesty");

    expect(honesty?.detail).toContain("no cap, grade C, UNKNOWN disagreement");
    expect(honesty?.detail).toContain("caps");
  });

  test("v4.24.0 check 23: all 3 Part-B engines registered + the four live probes → PASS", async () => {
    const d = await detect(false);
    const upgrades = d.report.checks.find((c) => c.id === "prediction-upgrades");
    expect(upgrades?.status).toBe("PASS");
    expect(upgrades?.detail).toContain("all 3 Part-B engines registered");
    expect(upgrades?.detail).toContain("WHAT-IF override replaces the growth base");
    expect(upgrades?.detail).toContain("99 → clamped 35");
    expect(upgrades?.detail).toContain("long-horizon empty input refuses honestly");
    expect(upgrades?.detail).toContain("analogue no-candidates honest empty");
    expect(upgrades?.detail).toContain("diff without a previous snapshot returns null");
    expect(d.problems.find((p) => p.where === "check:prediction-upgrades")).toBeUndefined();
  });

  test("v4.24.0 check 23: the probe runs the REAL Part-B engines in-process (every wording is a live probe output)", async () => {
    const d = await detect(false);
    const upgrades = d.report.checks.find((c) => c.id === "prediction-upgrades");

    expect(upgrades?.detail).toContain("ok · long-horizon");
    expect(upgrades?.detail).toContain("ok · analogue");
    expect(upgrades?.detail).toContain("ok · diff");
  });

  test("v4.24.0 check 24: clean snapshot store → PASS with the count + sample reported", async () => {
    const d = await detect(false);
    const styleHistory = d.report.checks.find((c) => c.id === "fund-style-history");
    expect(styleHistory?.status).toBe("PASS");
    expect(styleHistory?.detail).toContain("2 snapshot row(s) stored");
    expect(styleHistory?.detail).toContain("every styleJson parses");
    expect(styleHistory?.detail).toContain("keys are unique");
    expect(d.problems.find((p) => p.where === "check:fund-style-history")).toBeUndefined();
  });

  test("v4.24.0 check 24: ZERO snapshots → INFO (status, not a defect — the next fund sweep writes them)", async () => {
    styleSnapshotRows = [];
    const d = await detect(false);
    const styleHistory = d.report.checks.find((c) => c.id === "fund-style-history");
    expect(styleHistory?.status).toBe("INFO");
    expect(styleHistory?.detail).toContain("0 snapshots yet");
    expect(styleHistory?.detail).toContain("status, not a defect");
    expect(styleHistory?.detail).toContain("second snapshot");
    expect(d.problems.find((p) => p.where === "check:fund-style-history")).toBeUndefined();
  });

  test("v4.24.0 check 24: a corrupt styleJson → WARN (damaged evidence, degraded honestly — never a crash)", async () => {
    styleSnapshotRows = [
      { fundId: "fund-1", asOfKey: "2026-10-11", styleJson: "{not-json", createdAt: new Date() },
    ];
    const d = await detect(true);
    const styleHistory = d.report.checks.find((c) => c.id === "fund-style-history");
    expect(styleHistory?.status).toBe("WARN");
    expect(styleHistory?.detail).toContain("1 corrupt styleJson blob");
    expect(d.problems.find((p) => p.where === "check:fund-style-history")).toBeDefined();
  });

  test("v4.24.0 check 24: an unreadable store → FAIL (the watch cannot assess any fund)", async () => {
    styleSnapshotReadThrows = true;
    const d = await detect(true);
    const styleHistory = d.report.checks.find((c) => c.id === "fund-style-history");
    expect(styleHistory?.status).toBe("FAIL");
    expect(styleHistory?.detail).toContain("unreadable");
    expect(d.problems.find((p) => p.where === "check:fund-style-history")).toBeDefined();
  });

  test("v4.24.0 check 25: unlearned + empty log → PASS with the honest ledger-empty detail", async () => {
    const d = await detect(false);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");
    expect(feedback?.status).toBe("PASS");
    expect(feedback?.detail).toContain("self-learning-weights registered");
    expect(feedback?.detail).toContain("no learned weights stored yet");
    expect(feedback?.detail).toContain("0 row(s)");
    expect(feedback?.detail).toContain("ledger empty: starts filling with the first stored prediction");
    expect(d.problems.find((p) => p.where === "check:veteran-feedback-layer")).toBeUndefined();
  });

  test("v4.24.0 check 25: the probe runs the REAL Part-D engines in-process (league, curve, learning delta)", async () => {
    const d = await detect(false);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");

    expect(feedback?.detail).toContain("league computes on a synthetic row set");
    expect(feedback?.detail).toContain("calibration curve pools 6 pairs into 10 deciles");
    expect(feedback?.detail).toContain("80% agreement over 10 samples → ×1.30");
    expect(feedback?.detail).toContain("ok · calibration");
    expect(feedback?.detail).toContain("×1.30 (the OD4 ±50% rails) ok");
  });

  test("v4.24.0 check 25: a valid learned weight set → PASS naming the version + adjusted count", async () => {
    appSettingRows = [
      {
        key: "prediction-weights",
        value: JSON.stringify({
          version: 3,
          weights: { "Momentum — 12-1 + relative strength + 52w-high + volume": 1.12, "Insiders — promoter net buying": 0.9 },
          updatedAt: "2026-10-11T00:00:00.000Z",
          stats: { evaluatedSnapshots: 84, factorsAdjusted: 2 },
        }),
      },
    ];
    weightLearnLogRows = [
      { changesJson: JSON.stringify([{ factor: "Momentum", samples: 84, agreementRatePct: 61, oldWeight: 1.1, newWeight: 1.12, capped: false }]), createdAt: new Date() },
    ];
    const d = await detect(false);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");
    expect(feedback?.status).toBe("PASS");
    expect(feedback?.detail).toContain("weight store v3 valid");
    expect(feedback?.detail).toContain("2 factor(s) adjusted");
    expect(feedback?.detail).toContain("learn log: 1 row(s)");
    expect(d.problems.find((p) => p.where === "check:veteran-feedback-layer")).toBeUndefined();
  });

  test("v4.24.0 check 25: a DAMAGED weight store (weight outside [0.5, 1.5] — the OD4 band) → FAIL (the app runs unlearned, the defect is named)", async () => {
    appSettingRows = [
      { key: "prediction-weights", value: JSON.stringify({ version: 2, weights: { X: 1.75 }, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }) },
    ];
    const d = await detect(true);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");
    expect(feedback?.status).toBe("FAIL");
    expect(feedback?.detail).toContain("failed strict validation");
    expect(feedback?.detail).toContain("unlearned");
    expect(d.problems.find((p) => p.where === "check:veteran-feedback-layer")).toBeDefined();
  });

  test("v4.24.0 check 25: a corrupt learn-log changesJson → WARN (damaged evidence — the weights still apply)", async () => {
    appSettingRows = [
      {
        key: "prediction-weights",
        value: JSON.stringify({ version: 1, weights: {}, updatedAt: "", stats: { evaluatedSnapshots: 0, factorsAdjusted: 0 } }),
      },
    ];
    weightLearnLogRows = [{ changesJson: "{not-json", createdAt: new Date() }];
    const d = await detect(true);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");
    expect(feedback?.status).toBe("WARN");
    expect(feedback?.detail).toContain("1 corrupt changesJson blob(s)");
    expect(d.problems.find((p) => p.where === "check:veteran-feedback-layer")).toBeDefined();
  });

  test("v4.24.0 check 25: an unreadable learn log → WARN (never a crash)", async () => {
    weightLearnLogReadThrows = true;
    const d = await detect(true);
    const feedback = d.report.checks.find((c) => c.id === "veteran-feedback-layer");
    expect(feedback?.status).toBe("WARN");
    expect(d.problems.find((p) => p.where === "check:veteran-feedback-layer")).toBeDefined();
  });

  test("v4.25.0 check 26: engine registered + all four live probes → PASS with the honest backfill status", async () => {
    const d = await detect(false);
    const hist = d.report.checks.find((c) => c.id === "history-backfill-layer");
    expect(hist?.status).toBe("PASS");
    expect(hist?.detail).toContain("event-price-impact registered");
    expect(hist?.detail).toContain("36-month window with the current month excluded ok");
    expect(hist?.detail).toContain("event-impact known answer (+10% at +7d, future null) ok");
    expect(hist?.detail).toContain("aggregation honest empty ok");
    expect(hist?.detail).toContain("3-year tracker windows ok");
    expect(hist?.detail).toContain("backfill months (orders/insider/CA)");
    expect(hist?.detail).toContain("one SWEEP NOW click per tracker drains them");
    expect(d.problems.find((p) => p.where === "check:history-backfill-layer")).toBeUndefined();
  });

  test("v4.25.0 check 26: pending backfill months are STATUS inside the PASS detail (Rule 24 — never a defect)", async () => {
    const d = await detect(false);
    const hist = d.report.checks.find((c) => c.id === "history-backfill-layer");

    expect(hist?.status).toBe("PASS");
    expect(hist?.detail).toMatch(/backfill months \(orders\/insider\/CA\): 0\/0\/0 done, 36\/36\/36 pending/);
  });

  test("v4.26.0 check 27: engine registered + all six live probes → PASS (the protections bite and the legacy path stays byte-identical)", async () => {
    const d = await detect(false);
    const prot = d.report.checks.find((c) => c.id === "prediction-protection-layer");
    expect(prot?.status).toBe("PASS");
    expect(prot?.detail).toContain(`band-calibration registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(prot?.detail).toContain("band composition 18 ×1.25 ×1.3 ×1.3 = 38.0 with the tier downgrade ok");
    expect(prot?.detail).toContain("empty fallback ±18 with 0 multipliers ok");
    expect(prot?.detail).toContain("everything-stack hard-capped at 60 with the cap note ok");
    expect(prot?.detail).toContain("tripwire lock caps a +12.8%/yr drift at 0 (LOW, locked detail, capital-protection note) ok");
    expect(prot?.detail).toContain("unified band 15 ×1.3 → 19.5 + liquidity note + detail echo ok");
    expect(prot?.detail).toContain("no-input legacy call byte-identical (detail fields only with inputs) ok");
    expect(d.problems.find((p) => p.where === "check:prediction-protection-layer")).toBeUndefined();
  });

  test("v4.26.0 check 27: the probes are REAL engine calls, not static claims (the numbers only exist if the code ran)", async () => {
    const d = await detect(false);
    const prot = d.report.checks.find((c) => c.id === "prediction-protection-layer");

    expect(prot?.category).toBe("engines");
    expect(prot?.weight).toBe(3);
    expect(prot?.detail).toMatch(/probe: /);
    expect(prot?.detail).not.toContain("probe failed");
  });

  test("v4.26.0 check 28: engines registered + all six live probes → PASS (the loops bite and the legacy path stays byte-identical)", async () => {
    const d = await detect(false);
    const loop = d.report.checks.find((c) => c.id === "event-expectations-loop");
    expect(loop?.status).toBe("PASS");
    expect(loop?.detail).toContain(`event-tilt-calibration + expectations-gap + pead-event-risk registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(loop?.detail).toContain("shrinkage +4.0 → +2.7 (18 events, weight 0.47) with the verbatim note ok");
    expect(loop?.detail).toContain("gap +8pp → −2.0%/yr headwind ok");
    expect(loop?.detail).toContain("PEAD days 12 + SUE +1.8σ → ×1.3 bands +0.9%/yr drift with both notes ok");
    expect(loop?.detail).toContain("live engine path exposes all three detail fields (insider 10% capped at the calibrated 2.67, gap −2, PEAD +0.9) ok");
    expect(loop?.detail).toContain("band composition single ×1.3 (15 → 19.5, never doubled) ok");
    expect(loop?.detail).toContain("no-input legacy call byte-identical (hand-set ±4 stands, detail fields only with inputs) ok");
    expect(d.problems.find((p) => p.where === "check:event-expectations-loop")).toBeUndefined();
  });

  test("v4.26.0 check 28: the probe is the REAL prediction path — /api/prediction's exact engine call, probed in-process", async () => {
    const d = await detect(false);
    const loop = d.report.checks.find((c) => c.id === "event-expectations-loop");
    expect(loop?.category).toBe("engines");
    expect(loop?.weight).toBe(3);
    expect(loop?.detail).toMatch(/probe: /);
    expect(loop?.detail).not.toContain("probe failed");
    expect(loop?.label).toContain("calibrated event tilts");
  });

  test("v4.26.0 check 29: engines registered + all four live probes → PASS (the layer bites and the legacy drift stays identical)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "prediction-decomposition");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`decomposition + cycle-normalization registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("decomposition 14 / +20 / 1.5 / remainder 4.5 summing to 40 ok");
    expect(layer?.detail).toContain("cycle 87.5th percentile → 50/50 pull 20 → 16 with the verbatim warning ok");
    expect(layer?.detail).toContain("live engine path (base pulled 12.8 → 12.4, bias +2 line, consensus 72/100 suppressed to 0, legs sum back to the drift) ok");
    expect(layer?.detail).toContain("no-input legacy call drift-identical (−0.4 pull + 2 bias − 2.2 suppression, detail fields only with inputs) ok");
    expect(d.problems.find((p) => p.where === "check:prediction-decomposition")).toBeUndefined();
  });

  test("v4.26.0 check 29: the probe is the REAL prediction path — the numbers only exist if the engine ran", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "prediction-decomposition");
    expect(layer?.category).toBe("engines");
    expect(layer?.weight).toBe(3);
    expect(layer?.detail).toMatch(/probe: /);
    expect(layer?.detail).not.toContain("probe failed");
    expect(layer?.label).toContain("three-leg split");
  });

  test("v4.26.0 check 30: engine registered + all six live probes → PASS (the trinity caps, the grades bite, the weights stay honest)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "scoring-v2");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`insider-signal-quality registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("insider grades (STRONG ×1.5 / ROUTINE ×0.3, net positive) ok");

    expect(layer?.detail).toContain("forensic promoter trigger (flag trips, echo names it) ok");
    expect(layer?.detail).toContain("cap 78 → 45 with the flag named ok");
    expect(layer?.detail).toContain("clean case never caps ok");
    expect(layer?.detail).toContain("consensus weights (equal-rules regression + 6-vs-12 base 0.75/1.0) ok");
    expect(d.problems.find((p) => p.where === "check:scoring-v2")).toBeUndefined();
  });

  test("v4.26.0 check 30: the probes are REAL engine calls, not static claims", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "scoring-v2");
    expect(layer?.category).toBe("engines");
    expect(layer?.weight).toBe(3);
    expect(layer?.detail).not.toContain("probe failed");
    expect(layer?.label).toContain("forensic-flag cap");
    expect(layer?.label).toContain("insider quality");
  });

  test("v4.26.0 check 31: all 5 engines registered + all five live probes → PASS (the day-one proof layer bites)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "feedback-engine-v2");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`5 engines registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("taxonomy (on-target / wrong-direction / multiple-derate echo split) ok");
    expect(layer?.detail).toContain("skill (worked fixture Brier 0.0111619 → composite 94, Φ(1.25)) ok");
    expect(layer?.detail).toContain("walk-forward planner (pinned month-ends + the leap-year boundary) ok");
    expect(layer?.detail).toContain("IC spreads (monotone +1 / inverted −1) ok");
    expect(layer?.detail).toContain("cross-section (+15pp optimistic flag + the calibrated crowd) ok");
    expect(d.problems.find((p) => p.where === "check:feedback-engine-v2")).toBeUndefined();
  });

  test("v4.26.0 check 31: the probes are REAL engine calls, not static claims", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "feedback-engine-v2");
    expect(layer?.category).toBe("engines");
    expect(layer?.weight).toBe(3);
    expect(layer?.detail).not.toContain("probe failed");
    expect(layer?.label).toContain("walk-forward backfill");
    expect(layer?.label).toContain("cross-sectional audit");
  });

  test("v4.26.0 check 33: engine registered + all six probes → PASS (the habits layer is live, an empty journal is the honest state)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "decision-journal-layer");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`decision-journal registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("link window (same-day links · after-the-decision never) ok");
    expect(layer?.detail).toContain("grades (ADD inside ±5% MIXED · BUY against a falling tape WRONG) ok");
    expect(layer?.detail).toContain("maturity (365-day boundary) ok");
    expect(layer?.detail).toContain("assumption break (14 vs 4.1 → 29% URGENT · 60%+ holding null) ok");
    expect(layer?.detail).toContain("live route GET (the honest read model) ok");
    expect(layer?.detail).toContain("the journal is honestly empty (fills with the first logged decision)");
    expect(layer?.detail).toContain("assumption-break lane live in the alert pass ok");
    expect(d.problems.find((p) => p.where === "check:decision-journal-layer")).toBeUndefined();
  });

  test("v4.26.0 check 33: the live route probe answers over the REAL read model — a decision on record is quoted, never hidden", async () => {
    journalRows = [
      {
        id: "j1", ticker: "TCS", action: "BUY", dateKey: new Date().toISOString().slice(0, 10),
        qty: 10, price: 3900, conviction: 4, thesisNote: "probe row",
        predictionMethod: null, predictionDateKey: null, predictionBasePct: null, predictionConfidence: null,
        outcomeGrade: "PENDING", outcomeNote: null, reviewedAt: null, createdAt: new Date(),
      },
    ];
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "decision-journal-layer");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain("1 decision(s) on record");
    expect(layer?.weight).toBe(3);
    expect(layer?.label).toContain("assumption-break");
    journalRows = [];
  });

  test("integrity failure → FAIL + high-severity problem", async () => {
    rawIntegrityOk = false;
    const d = await detect(true);
    const integrity = d.report.checks.find((c) => c.id === "db-integrity");
    expect(integrity?.status).toBe("FAIL");
    expect(d.problems.some((p) => p.kind === "integrity")).toBe(true);
    expect(problemRows.length).toBeGreaterThan(0);
  });

  test("orphans → WARN owned by the orphan-sweep routine", async () => {
    orphanFy = 7;
    const d = await detect(false);
    const orphans = d.report.checks.find((c) => c.id === "orphan-rows");
    expect(orphans?.status).toBe("WARN");
    expect(orphans?.healRoutine).toBe("orphan-sweep");
    expect(orphans?.detail).toContain("7 orphaned");
  });

  test("v1.7.2: a stale rate-limit problem row is retired during detect — the open-problems WARN converges to PASS", async () => {

    await problemLog.logProblem({
      kind: "rate-limit",
      where: "live-import/importOneCompany:rate-limited",
      detail: "screener.in throttled an import — retryable after the cooldown ladder",
      severity: "info",
    });
    problemRows[0].updatedAt = new Date(Date.now() - 7 * 3_600_000);
    const d = await detect(false);
    expect(problemRows[0].status).toBe("fixed");
    expect(problemRows[0].fixedBy).toBe("stale-throttle-episode-ended");
    const open = d.report.checks.find((c) => c.id === "open-problems");
    expect(open?.status).toBe("PASS");
    expect(healActions.some((a) => a.routine === "rate-limit-sweeper")).toBe(true);
  });

  test("v4.12: a thin watchlist history is INFO status — never a problem (owner rule)", async () => {
    watchRows = [{ ticker: "RELIANCE", c: 3 }];
    const d = await detect(false);
    const wl = d.report.checks.find((c) => c.id === "watchlist-price-history");
    expect(wl?.status).toBe("INFO");
    expect(wl?.detail).toContain("status, not a defect");
    expect(d.problems.find((x) => x.where === "check:watchlist-price-history")).toBeUndefined();
  });

  test("v4.12: an INFO check never writes a ProblemLog row (incompleteness is not a problem)", async () => {
    watchRows = [{ ticker: "RELIANCE", c: 3 }];
    const d = await detect(true);
    expect(d.problems.length).toBe(0);
    expect(problemRows.length).toBe(0);
    expect(d.foundNew).toBe(0);
  });

  test("v4.12: legacy data-gap rows are auto-closed as reclassified when the check is INFO", async () => {

    await problemLog.logProblem({ kind: "data-gap", where: "check:watchlist-price-history", detail: "thin history (legacy row)" });
    watchRows = [{ ticker: "RELIANCE", c: 3 }];
    const d = await detect(true);
    expect(d.closedLegacy).toBe(1);
    const row = problemRows.find((p) => p.where === "check:watchlist-price-history");
    expect(row?.status).toBe("fixed");
    expect(row?.fixedBy).toBe("reclassified-as-status");
  });

  test("task 25-a: healthy trackers → insider-corporate-actions-coverage PASS with the counts quoted", async () => {
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "insider-corporate-actions-coverage");
    expect(check?.status).toBe("PASS");

    expect(check?.healRoutine).toBe("integrity-check");
    expect(check?.detail).toContain("8 insider trade(s)");
    expect(check?.detail).toContain("15 corporate action(s)");
    expect(d.problems.some((p) => p.where === "check:insider-corporate-actions-coverage")).toBe(false);
  });

  test("v4.12: zero tracker rows → INFO status, never a problem (sweeps run on their own schedules)", async () => {
    insiderTrackerRows = 0;
    caTrackerRows = 0;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "insider-corporate-actions-coverage");
    expect(check?.status).toBe("INFO");
    expect(check?.detail).toContain("no rows from the last 30 days");
    expect(check?.detail).toContain("status, not a defect");
    expect(d.problems.find((x) => x.where === "check:insider-corporate-actions-coverage")).toBeUndefined();
  });

  test("v4.13: blocked order extractions with implemented sweeps → PASS (the engine working, never a problem)", async () => {

    quoteVerifiedPartial = 1000;
    quoteRejected = 0;
    orderVerifiedPartial = 3;
    orderRejected = 28;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "verification-health");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("28 order record(s) blocked");
    expect(check?.detail).toContain("3 sweep(s) produced implemented records");
    expect(d.problems.find((x) => x.where === "check:verification-health")).toBeUndefined();
  });

  test("v4.13: a genuine quote-feed conflict burst (>50% of checked quotes) → WARN + problem", async () => {
    quoteVerifiedPartial = 8;
    quoteRejected = 12;
    quoteRejectedDerived = 0;
    orderVerifiedPartial = 3;
    orderRejected = 5;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "verification-health");
    expect(check?.status).toBe("WARN");
    expect(check?.detail).toContain("12 real price conflicts");
    expect(d.problems.some((p) => p.where === "check:verification-health")).toBe(true);

    expect(d.problems.find((p) => p.where === "check:verification-health")?.routine).toBe("quote-refresh");
  });

  test("v4.14: derived-field-only quote conflicts (price unverifiable) do NOT count as a price-conflict burst", async () => {

    quoteVerifiedPartial = 8;
    quoteRejected = 12;
    quoteRejectedDerived = 12;
    orderVerifiedPartial = 3;
    orderRejected = 5;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "verification-health");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("0 real price conflicts");
    expect(check?.detail).toContain("12 derived-field conflicts");
    expect(d.problems.find((x) => x.where === "check:verification-health")).toBeUndefined();
  });

  test("v4.13: an order-extraction collapse (blocks with ZERO implemented sweeps) → WARN + problem", async () => {
    quoteVerifiedPartial = 300;
    quoteRejected = 0;
    orderVerifiedPartial = 0;
    orderRejected = 25;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "verification-health");
    expect(check?.status).toBe("WARN");
    expect(check?.detail).toContain("collapse");
    expect(d.problems.some((p) => p.where === "check:verification-health")).toBe(true);

    expect(d.problems.find((p) => p.where === "check:verification-health")?.routine).toBe("order-sweep");
  });

  test("v4.13: a few genuine quote conflicts among many verified → PASS (no burst)", async () => {
    quoteVerifiedPartial = 40;
    quoteRejected = 5;
    orderVerifiedPartial = 3;
    orderRejected = 28;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "verification-health");
    expect(check?.status).toBe("PASS");
    expect(d.problems.find((x) => x.where === "check:verification-health")).toBeUndefined();
  });
});

describe("check 34 — prediction-refusal-rate (the honest-refusal KPI, plan item 27)", () => {
  test("the default ledger: 24 refusals of 200 stored calls → 12.0% PASS, the KPI line, NO problem", async () => {
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("PASS");
    expect(check?.label).toContain("refusal rate");

    expect(check?.detail).toContain("refusal rate 12.0% of 200 stored calls");
    expect(check?.detail).toContain("24 refused calls");
    expect(check?.detail).toContain("counted and never scored");
    expect(check?.detail).toContain("a calibrated system refuses honestly (no defensible growth base)");
    expect(d.problems.find((p) => p.where === "check:prediction-refusal-rate")).toBeUndefined();
  });

  test("the rate math: 12 refused of 100 stored calls → exactly 12.0% (hand-derived)", async () => {
    predictionSnapshotTotal = 100;
    predictionRefusedRows = 12;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("refusal rate 12.0% of 100 stored calls");
    expect(check?.detail).toContain("12 refused calls");
  });

  test("a 0% refusal rate (every call answered) → PASS — honest refusal is never punished", async () => {
    predictionSnapshotTotal = 100;
    predictionRefusedRows = 0;
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("refusal rate 0.0% of 100 stored calls");
    expect(d.problems.find((p) => p.where === "check:prediction-refusal-rate")).toBeUndefined();
  });

  test("a 50% refusal rate → STILL PASS (anywhere in the [0%, 60%] KPI band)", async () => {
    predictionSnapshotTotal = 100;
    predictionRefusedRows = 50;
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("refusal rate 50.0% of 100 stored calls");
    expect(d.problems.find((p) => p.where === "check:prediction-refusal-rate")).toBeUndefined();
  });

  test("the 60% boundary: exactly 60.0% is PASS, 61% is the WARN heads-up (with NO problem row — a KPI never opens a repair target)", async () => {
    predictionSnapshotTotal = 100;
    predictionRefusedRows = 60;
    const at60 = await detect(true);
    expect(at60.report.checks.find((c) => c.id === "prediction-refusal-rate")?.status).toBe("PASS");
    predictionRefusedRows = 61;
    const above = await detect(true);
    const check = above.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("WARN");
    expect(check?.detail).toContain("refusal rate 61.0% of 100 stored calls");
    expect(check?.detail).toContain("above the 60% KPI band");
    expect(check?.detail).toContain("thin fundamentals coverage");

    expect(above.problems.find((p) => p.where === "check:prediction-refusal-rate")).toBeUndefined();
  });

  test("zero rows → INFO with the honest starts-filling note (Rule 24: unfetched is status)", async () => {
    predictionSnapshotTotal = 0;
    predictionRefusedRows = 0;
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("INFO");
    expect(check?.detail).toContain("0 prediction snapshots stored yet");
    expect(check?.detail).toContain("starts filling with the first stored call");
    expect(d.problems.find((p) => p.where === "check:prediction-refusal-rate")).toBeUndefined();
  });

  test("an unreadable PredictionSnapshot count → the honest-degrade FAIL + the engine-error problem (the neighbouring pattern)", async () => {
    predictionSnapshotReadThrows = true;
    const d = await detect(true);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("FAIL");
    expect(check?.detail).toContain("unreadable (database error)");
    const problem = d.problems.find((p) => p.where === "check:prediction-refusal-rate");
    expect(problem?.kind).toBe("engine-error");
    expect(problem?.severity).toBe("high");
    expect(problem?.routine).toBe("integrity-check");
  });

  test("one refused call of one stored call → 100.0% WARN with the singular \"call\" phrasing", async () => {
    predictionSnapshotTotal = 1;
    predictionRefusedRows = 1;
    const d = await detect(false);
    const check = d.report.checks.find((c) => c.id === "prediction-refusal-rate");
    expect(check?.status).toBe("WARN");
    expect(check?.detail).toContain("refusal rate 100.0% of 1 stored calls");
    expect(check?.detail).toContain("(1 refused call)");
  });
});

describe("runHealPass — detect → repair → re-verify → log", () => {
  test("orphans are detected, swept, and the problem closes", async () => {
    orphanFy = 5;
    const res = await runHealPass("manual");
    expect(res.reason).toBe("manual");

    expect(res.repairs.some((r) => r.routine === "orphan-sweep")).toBe(true);

    expect(res.checks.find((c) => c.id === "orphan-rows")?.status).toBe("PASS");

    const summary = healActions.find((a) => a.category === "heal-pass");
    expect(summary).toBeDefined();
    expect(String(summary?.action)).toContain("score");

    expect(appSettingRows.some((r) => r.key === "selfHealStatus")).toBe(true);
  });

  test("a healthy database completes the heal pass cleanly (repairs array + high score)", async () => {

    const res = await runHealPass("manual");
    expect(Array.isArray(res.repairs)).toBe(true);
    expect(res.scoreAfter).toBeGreaterThanOrEqual(95);
    expect(res.reason).toBe("manual");
    expect(res.ranAt).toBeTruthy();
    expect(res.checks.find((c) => c.id === "verification-health")?.status).toBe("PASS");
  });

  test("v4.12: a thin universe is INFO — no universe-resync repair is planned (imports run on your schedule)", async () => {
    liveStockCount = 10;
    const res = await runHealPass("manual");
    expect(res.checks.find((c) => c.id === "universe-present")?.status).toBe("INFO");
    expect(res.repairs.find((r) => r.routine === "universe-resync")).toBeUndefined();
    expect(res.ranAt).toBeTruthy();
  });

  test("an unreadable universe count is a REAL error — FAIL problem routed to the integrity repair", async () => {

    liveStockCount = -1;
    const d = await detect(true);
    const uni = d.report.checks.find((c) => c.id === "universe-present");
    expect(uni?.status).toBe("FAIL");
    const p = d.problems.find((x) => x.where === "check:universe-present");
    expect(p?.kind).toBe("engine-error");
    expect(p?.routine).toBe("integrity-check");
    expect(problemRows.length).toBeGreaterThan(0);
  });

  test("parked research is re-queued by the unpark repair", async () => {
    parkedCount = 12;
    const res = await runHealPass("manual");
    const unpark = res.repairs.find((r) => r.routine === "unpark-research");
    expect(unpark).toBeDefined();

    const call = updateManyCalls.find((c) => (c.where as { status?: string })?.status === "parked");
    expect(call).toBeDefined();
    expect((call?.data as { needsDeepRefresh?: boolean })?.needsDeepRefresh).toBe(true);
  });

  test("single-flight: a second concurrent call returns without stacking", async () => {
    const first = runHealPass("manual");
    const second = await runHealPass("manual");
    await first;
    expect(second).toBeTruthy();
  });

  test("v4.12: empty trackers plan NO sweep from the heal pass — coverage is status, sweeps run on their own schedules", async () => {
    insiderTrackerRows = 0;
    caTrackerRows = 0;
    const res = await runHealPass("manual");
    expect(res.reason).toBe("manual");
    expect(res.repairs.find((r) => r.routine === "tracker-sweep")).toBeUndefined();
    expect(repairCalls).not.toContain("sweepInsiderTrades");
    expect(res.checks.find((c) => c.id === "insider-corporate-actions-coverage")?.status).toBe("INFO");
  });

  test("v4.12: a legacy tracker-coverage problem row is retired (reclassified) on the next pass", async () => {
    await problemLog.logProblem({ kind: "data-gap", where: "check:insider-corporate-actions-coverage", detail: "the sweeps produced nothing (legacy row)" });
    insiderTrackerRows = 5;
    const res = await runHealPass("manual");
    expect(res.checks.find((c) => c.id === "insider-corporate-actions-coverage")?.status).toBe("PASS");

    const closed = problemRows.find((p) => p.where.startsWith("check:insider-corporate-actions-coverage") && p.status === "fixed");
    expect(closed).toBeDefined();
    expect(closed?.fixedBy).toBe("reclassified-as-status");
  });
});

describe("v4.7.1 — repair targets actually repair (owner: auto repair targets repair kar)", () => {
  test("v4.15.1: an order-extraction collapse's repair fires the ORDER sweep itself (force), never the insider/CA sweeps", async () => {

    quoteVerifiedPartial = 300;
    quoteRejected = 0;
    orderVerifiedPartial = 0;
    orderRejected = 25;
    repairCalls.length = 0;
    sweepOrderWinsCalls.length = 0;
    const res = await runHealPass("manual");

    const orderRepair = res.repairs.find((r) => r.routine === "order-sweep");
    expect(orderRepair).toBeDefined();
    expect(orderRepair?.outcome).toBe("ok");

    expect(repairCalls).toContain("sweepOrderWins");
    expect(sweepOrderWinsCalls.some((c) => c.force === true)).toBe(true);

    expect(res.repairs.find((r) => r.routine === "tracker-sweep")).toBeUndefined();
    expect(repairCalls).not.toContain("sweepInsiderTrades");
    expect(repairCalls).not.toContain("sweepCorporateActions");
  });

  test("v4.12: a stale AMFI import layer is INFO status — never a problem, no quote-refresh repair planned", async () => {

    maxNavDateKey = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    fundStale = 100;
    const res = await runHealPass("manual");
    const check = res.checks.find((c) => c.id === "stale-navs");
    expect(check?.status).toBe("INFO");
    expect(check?.detail).toContain("status, not a defect");

    expect(res.repairs.find((r) => r.routine === "quote-refresh")).toBeUndefined();
    expect(repairCalls).not.toContain("importAmfiMasterList");
  });

  test("healthy fund NAVs and fresh quotes → PASS, no staleness repairs planned", async () => {
    fundStale = 0;
    liveStockStale = 0;
    const res = await runHealPass("manual");
    expect(res.checks.find((c) => c.id === "stale-navs")?.status).toBe("PASS");
    expect(res.checks.find((c) => c.id === "stale-quotes")?.status).toBe("PASS");

    expect(res.repairs.find((r) => r.routine === "quote-refresh")).toBeUndefined();
  });

  test("FRESH import + rare-publishing schemes → stale-navs PASSES and the legacy stale row retires", async () => {

    await problemLog.logProblem({ kind: "stale-data", where: "check:stale-navs", detail: "5,509 funds carry NAVs older than 4 days (the old never-closable check)" });
    maxNavDateKey = new Date().toISOString().slice(0, 10);
    fundStale = 5_509;
    const res = await runHealPass("manual");
    const check = res.checks.find((c) => c.id === "stale-navs");
    expect(check?.status).toBe("PASS");
    expect(check?.detail).toContain("newest fund NAV dated");
    expect(check?.detail).toContain("5,509 schemes carry older NAV dates");
    expect(check?.detail).toContain("never fabricated");

    const closed = problemRows.find((p) => p.where.startsWith("check:stale-navs") && p.status === "fixed");
    expect(closed).toBeDefined();
    expect(closed?.fixedBy).toBe("reclassified-as-status");
  });

  test("errBrief keeps BOTH ends of a long error — the real cause stays visible (the 4k diagnosis bug)", async () => {
    const stack = `\n    at async deepDiveOneFund (/home/x/src/lib/market-data/mutual-fund-tracker.ts:1312:9)\n`.repeat(12);
    const longMsg =
      "Invalid `__TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$db$2e$ts__` invocation in\n/home/x/.next/chunks/src_lib_market-data_9a2c1842._.js:5634:155\n\n\u2192 5634     await db.fundHolding.createMany(\n" + stack;
    const prismaTail = "Unique constraint failed on the fields: (`fundId`,`stockName`)";
    const err = new Error(`${longMsg}${prismaTail}`);
    const brief = problemLog.errBrief(err, 300);

    expect(brief).toContain("TURBOPACK");
    expect(brief).toContain("Unique constraint failed");
    expect(brief).toContain("fundId");

    expect(brief).toContain("chars omitted");
    expect(brief.length).toBeLessThanOrEqual(300);
  });

  test("errBrief passes short messages through unchanged", async () => {
    expect(problemLog.errBrief(new Error("database is locked"))).toBe("database is locked");
    expect(problemLog.errBrief("plain string error")).toBe("plain string error");
    expect(problemLog.errBrief(new Error("x"))).toBe("x");
  });
});

describe("v1.9.2 tiered integrity — full once a day, quick otherwise (the 20 s stall fix)", () => {
  test("no stored timestamp → FULL integrity_check runs and its success is persisted", async () => {
    const d = await detect(false);
    expect(fullIntegrityCalls).toBe(1);
    expect(quickCheckCalls).toBe(0);
    const integrity = d.report.checks.find((c) => c.id === "db-integrity");
    expect(integrity?.status).toBe("PASS");
    expect(integrity?.detail).toContain("FULL integrity check");

    expect(appSettingRows.some((r) => r.key === "selfHeal.deepIntegrityAt")).toBe(true);
  });

  test("fresh timestamp → the pass runs the QUICK check only (same verdict either way)", async () => {
    await detect(false);
    expect(fullIntegrityCalls).toBe(1);
    const d2 = await detect(false);
    expect(fullIntegrityCalls).toBe(1);
    expect(quickCheckCalls).toBe(1);
    const integrity = d2.report.checks.find((c) => c.id === "db-integrity");
    expect(integrity?.status).toBe("PASS");
    expect(integrity?.detail).toContain("quick check");
  });

  test("a FAILED full check is never recorded as done — the next pass retries the deep check", async () => {
    rawIntegrityOk = false;
    const d = await detect(false);
    expect(d.report.checks.find((c) => c.id === "db-integrity")?.status).toBe("FAIL");
    expect(appSettingRows.some((r) => r.key === "selfHeal.deepIntegrityAt")).toBe(false);
    rawIntegrityOk = true;
    const d2 = await detect(false);
    expect(fullIntegrityCalls).toBe(2);
    expect(d2.report.checks.find((c) => c.id === "db-integrity")?.status).toBe("PASS");
  });

  test("a quick FAIL still opens the high-severity problem (the repair routine re-verifies full)", async () => {
    await detect(false);
    rawIntegrityOk = false;
    const d2 = await detect(false);
    expect(quickCheckCalls).toBe(1);
    const integrity = d2.report.checks.find((c) => c.id === "db-integrity");
    expect(integrity?.status).toBe("FAIL");
    expect(d2.problems.some((p) => p.kind === "integrity" && p.severity === "high")).toBe(true);
  });
});

describe("detect — the health checks · v1.0.1 check 37: the score-honesty layer (Phase A + B)", () => {
  test("engines registered + every known-answer probe → PASS (all five legs bite)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "score-honesty-layer");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`score-confidence + robust-statistics + bayesian-updates registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("full-coverage interval ±3 HIGH ok");
    expect(layer?.detail).toContain("20% abstained ±12 MEDIUM with floor 60 ok");
    expect(layer?.detail).toContain("staleness 18m → 4.5 / cap 12 ok");
    expect(layer?.detail).toContain("winsorize 4.5/85.5 + fences −3.5/14.5 + robust-z 6/2.9652 ok");
    expect(layer?.detail).toContain("Bayesian 80@8 → 74 and 80@2 → 65 ok");
    expect(layer?.detail).toContain("soft band mid-range byte-identical + eased below linear ok");
    expect(layer?.detail).toContain("breadth 1.6 of 4 at ρ̄ 0.5 ok");
    expect(d.problems.find((p) => p.where === "check:score-honesty-layer")).toBeUndefined();
  });

  test("the layer's check is on the books (the health report counts it)", async () => {
    const d = await detect(false);
    const ids = d.report.checks.map((c) => c.id);
    expect(ids).toContain("score-honesty-layer");
    expect(ids).toContain("math-perfection-layer");
  });
});

describe("detect — the health checks · v1.0.2 check 38: the prediction-honesty layer (Phase C + D)", () => {
  test("engines registered + every known-answer probe → PASS (all nine legs bite)", async () => {
    const d = await detect(false);
    const layer = d.report.checks.find((c) => c.id === "prediction-honesty-layer");
    expect(layer?.status).toBe("PASS");
    expect(layer?.detail).toContain(`signal-decay registered at ${ENGINE_REGISTRY_VERSION}`);
    expect(layer?.detail).toContain("half-life fit 3.5 + decay 4 + store re-clamp 24 ok");
    expect(layer?.detail).toContain("reliability ECE 0.236538 ok");
    expect(layer?.detail).toContain("√time ratio 0.973729 ok");
    expect(layer?.detail).toContain("regime 70/30 spread flagged ok");
    expect(layer?.detail).toContain("MC legacy p50 pin + parameter share ok");
    expect(layer?.detail).toContain("precision 0.5/2.0 ok");
    expect(layer?.detail).toContain("Sharpe 1.83712 / DSR 0.9453 + rates 0.154023/0.239023 ok");
    expect(layer?.detail).toContain("purge 7 ok");
    expect(layer?.detail).toContain("IC term structure DECAYING +0.09 ok");
    expect(d.problems.find((p) => p.where === "check:prediction-honesty-layer")).toBeUndefined();
  });

  test("the layer's check is on the books beside its Phase A+B sibling", async () => {
    const d = await detect(false);
    const ids = d.report.checks.map((c) => c.id);
    expect(ids).toContain("prediction-honesty-layer");
    expect(ids).toContain("score-honesty-layer");
  });
});
