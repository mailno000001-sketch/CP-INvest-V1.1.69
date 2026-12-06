import { beforeEach, describe, expect, mock, test } from "bun:test";

process.env.CC_TEST_REBUILD_OK = "1";

const deleteManyCalls: Array<{ table: string; where: unknown }> = [];
const rawSql: string[] = [];
const healActions: Array<Record<string, unknown>> = [];
const problemRows: Array<Record<string, unknown>> = [];

const problemUpdateManyCalls: Array<{ where?: unknown; data?: unknown }> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];

const tableModels = [
  "financialYear",
  "companyOrder",
  "orderBookYear",
  "liveStock",
  "researchResult",
  "researchDay",
  "deepResearchRow",
  "mutualFund",
  "fundNavPoint",
  "fundHolding",
  "fundProjection",
  "stockPricePoint",
  "scoreSnapshotRow",
  "scoreChangelog",
  "announcement",
  "orderWin",
  "sastTrade",
  "corporateActionRow",
  "ipoEvent",
  "alertEvent",
  "dataSourceFlag",
  "verificationLog",
  "problemLog",

  "signalOutcome",
  "signalRecord",
  "monteCarloOutcome",
  "fundScenarioOutcome",
  "portfolioOutcomeSnapshot",
  "weightLearnLog",
  "predictionSnapshot",
  "peerBenchmarkSnapshot",
  "sentimentSnapshot",
  "brainCallRow",
  "dailyDigest",
  "improvementSuggestion",
  "pITUniverseRow",
  "analystEstimateSnapshot",
  "quarterlyEstimateRow",
  "quarterlyResult",
  "quarterlyBalanceSheetRow",
  "shareholdingSnapshot",
  "marketIndicatorPoint",
  "marketFlowDay",
  "marketBreadthRow",
  "sectorIndexPoint",
  "sectorValuationYear",
  "benchmarkRow",
  "dividendEvent",
  "mfDividendEvent",
  "earningsDate",
  "concallTranscript",
  "lenderMetricSnapshot",
  "creditRatingSnapshot",
  "ratingActionRow",
  "fdaApprovalRow",
  "fdaRecallRow",
  "regulatorDataPoint",
  "sebiOrderRow",
  "legalProceedingRow",
  "capexProject",
  "subsidiaryFinancial",
  "segmentResult",
  "indexMembershipRow",
  "indexRebalanceEvent",
  "bulkBlockDeal",
  "participantOiRow",
  "shortInterestRow",
  "fpiSectorFlowDay",
  "googleTrendRow",
  "fnoBanRow",
  "foBhavcopyRow",
  "slbBhavcopyRow",
  "bseBhavcopyRow",
  "bseDeliveryRow",
  "deliveryStatRow",
  "bhavcopyArchiveRow",
  "tradingHoliday",
  "surveillanceFlag",
  "surveillanceFlagHistory",
  "fundStyleSnapshot",
  "fundUniverseChange",
  "fundManagerEvent",
  "fundHoldingsCheck",
];
const fakeDb: Record<string, unknown> = {
  company: {
    findMany: async () => [{ id: "a" }, { id: "b" }, { id: "c" }],
    deleteMany: async (args: { where?: unknown }) => {
      deleteManyCalls.push({ table: "Company", where: args.where });
      return { count: 2 };
    },
  },
  holding: {
    findMany: async () => [{ companyId: "b" }],
  },
  problemLog: {
    create: async (args: { data: Record<string, unknown> }) => {
      problemRows.push(args.data);
      return args.data;
    },
    findFirst: async () => null,
    updateMany: async (args: { where?: unknown; data?: unknown }) => {
      problemUpdateManyCalls.push({ where: args.where, data: args.data });
      return { count: 1 };
    },
    count: async () => problemRows.length,
    findMany: async () => [],
    deleteMany: async (args: { where?: unknown }) => {
      deleteManyCalls.push({ table: "problemLog", where: args.where });
      return { count: 0 };
    },
    update: async (args: { where: unknown; data: unknown }) => args,
  },
  healAction: {
    create: async (args: { data: Record<string, unknown> }) => {
      healActions.push({ ...args.data, createdAt: new Date() });
      return args.data;
    },
    findMany: async () => healActions.slice(0, 25),
    count: async () => healActions.length,
    deleteMany: async () => ({ count: 0 }),
    findFirst: async () => null,
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) => appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string } }) => {
      appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      appSettingRows.push({ key: args.create.key, value: args.create.value });
      return args.create;
    },
  },

  watchlistItem: {
    findMany: async (args?: { where?: { kind?: string } }) => (args?.where?.kind === "FUND" ? [] : []),
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => args,
  },
};
for (const t of tableModels) {
  if (fakeDb[t]) continue;
  fakeDb[t] = {
    deleteMany: async (args: { where?: unknown }) => {
      deleteManyCalls.push({ table: t, where: args.where });
      return { count: 0 };
    },
  };
}

(fakeDb.mutualFund as Record<string, unknown>).findUnique = async () => null;
(fakeDb.mutualFund as Record<string, unknown>).findFirst = async () => null;
fakeDb.$queryRawUnsafe = async (sql: string) => {
  rawSql.push(sql);
  if (sql.includes("COUNT(*)")) return [{ n: BigInt(3) }];
  return [];
};

;(fakeDb as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(fakeDb);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const Q = "?iso=rebuild-service-test";
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);
const realMf = await import(require.resolve("../../src/lib/market-data/mutual-fund-tracker") + Q);
const realLiveImport = await import(require.resolve("../../src/lib/market-data/live-import") + Q);
const realPriceBackfill = await import(require.resolve("../../src/lib/market-data/price-backfill") + Q);
const realNavBackfill = await import(require.resolve("../../src/lib/market-data/mf-nav-backfill") + Q);
const realDeepHistory = await import(require.resolve("../../src/lib/market-data/deep-history") + Q);
const realAnalytics = await import(require.resolve("../../src/lib/analytics-service") + Q);
const realCache = await import(require.resolve("../../src/lib/market-data/cache") + Q);

const ingest: Record<string, unknown> = {};
mock.module("@/lib/market-data/universe", () => ({
  ...realUniverse,
  warmLiveMarket: async () => {
    ingest.warmLiveMarket = true;
  },
  ensureExtendedUniverse: async () => {
    ingest.ensureExtendedUniverse = true;
  },
  syncYahooEnrichment: async () => 5,
}));
mock.module("@/lib/market-data/mutual-fund-tracker", () => ({
  ...realMf,
  importAmfiMasterList: async () => {
    ingest.amfi = true;
    return { fetched: true, parsed: 14098, upserted: 14098, created: 14098, updated: 0, skippedDuplicates: 0, navPointsRecorded: 14098 };
  },
}));
mock.module("@/lib/market-data/live-import", () => ({
  ...realLiveImport,
  startLiveImport: async (opts: { force?: boolean; expand?: number }) => {
    ingest.startLiveImport = opts;
    return { running: true, phase: "importing", total: opts.expand ?? 300, done: 0, current: "A", startedAt: new Date().toISOString(), finishedAt: null, results: [], lastError: null, retryAt: null, cooldownRound: 0 } as unknown as import("../../src/lib/market-data/live-import").SyncStatus;
  },
}));
mock.module("@/lib/market-data/price-backfill", () => ({
  ...realPriceBackfill,
  backfillBenchmark: async () => {
    ingest.priceBackfill = true;
    return { ticker: "NIFTYBEES", ok: true, pointsWritten: 200 };
  },
  pickBackfillScope: async () => ["X", "Y"],
  backfillBatch: async () => ({ processed: 2, pointsWritten: 60, results: [] }),
}));
mock.module("@/lib/market-data/mf-nav-backfill", () => ({
  ...realNavBackfill,
  backfillNavBatch: async () => {
    ingest.navBackfill = true;
    return { scanned: 10, backfilled: 10, skipped: 0, pointsWritten: 400, errors: 0, remainingFunds: 1, totalPoints: 4000 };
  },
}));
mock.module("@/lib/market-data/deep-history", () => ({
  ...realDeepHistory,
  pickDeepHistoryScope: async () => ["D"],
  extendBatch: async () => {
    ingest.deepHistory = true;
    return { processed: 1, rowsInserted: 5, results: [] };
  },
}));

mock.module("@/lib/market-data/ai-deep-research", () => ({
  getDeepResearch: async () => {
    ingest.deepResearch = true;
    throw new Error("AI deep research must NEVER run during REBUILD ALL DATA (owner spec: fresh fetch, no deep research)");
  },
}));

const realUserListModule = (await import(
  require.resolve("../../src/lib/market-data/user-list-research") + "?iso=rebuild-service-ulr-real"
)) as typeof import("../../src/lib/market-data/user-list-research");
mock.module("@/lib/market-data/user-list-research", () => ({
  ...realUserListModule,
  sweepUserListResearch: async () => {
    ingest.userListResearch = true;
    throw new Error("user-list research must NEVER run during REBUILD ALL DATA (owner spec: fresh fetch, no deep research)");
  },
}));

const realSelfHeal = await import(require.resolve("../../src/lib/market-data/self-heal-service") + "?iso=rebuild-service-test");
mock.module("@/lib/market-data/self-heal-service", () => ({
  ...realSelfHeal,
  runHealPass: async () => ({
    ranAt: new Date().toISOString(),
    reason: "post-rebuild",
    scoreBefore: 0,
    scoreAfter: 90,
    verdictBefore: "UNKNOWN",
    verdictAfter: "IMPROVING",
    found: 0,
    fixed: 0,
    openBefore: 0,
    openAfter: 0,
    convergence: 100,
    repairs: [],
    checks: [],
  }),
  isHealPassRunning: () => false,
  ensureSelfHealScheduler: () => undefined,
}));
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  invalidateCache: () => {
    ingest.cacheInvalidated = true;
  },
}));

const realCacheClear = realCache.cacheClear;
mock.module("@/lib/market-data/cache", () => ({
  ...realCache,
  cacheClear: (prefix?: string) => {
    ingest.cacheCleared = true;
    return realCacheClear(prefix);
  },
}));

fakeDb.liveStock = {
  count: async (args?: { where?: unknown }) => {
    if (args?.where && (args.where as { price?: { not: null } }).price) return 0;
    return 3;
  },
  deleteMany: async (args: { where?: unknown }) => {
    deleteManyCalls.push({ table: "liveStock", where: args.where });
    return { count: 0 };
  },
};
fakeDb.mutualFund = {
  count: async (args?: { where?: unknown }) => {
    if (args?.where && (args.where as { nav?: { not: null } }).nav) return 0;
    return 14000;
  },
  deleteMany: async (args: { where?: unknown }) => {
    deleteManyCalls.push({ table: "mutualFund", where: args.where });
    return { count: 0 };
  },
};
fakeDb.researchResult = {
  count: async (args?: { where?: unknown }) => {
    const w = args?.where as { status?: string } | undefined;
    if (w?.status === "parked") return 0;
    return 3;
  },
  deleteMany: async (args: { where?: unknown }) => {
    deleteManyCalls.push({ table: "researchResult", where: args.where });
    return { count: 0 };
  },
};
fakeDb.stockPricePoint = {
  count: async (args?: { where?: { ticker?: string } }) => (args?.where?.ticker === "NIFTYBEES" ? 200 : 0),
  deleteMany: async (args: { where?: unknown }) => {
    deleteManyCalls.push({ table: "stockPricePoint", where: args.where });
    return { count: 0 };
  },
};
const baseRaw = fakeDb.$queryRawUnsafe as (sql: string) => Promise<Array<Record<string, unknown>>>;
fakeDb.$queryRawUnsafe = async (sql: string) => {
  if (sql.includes("PRAGMA quick_check")) return [{ quick_check: "ok" }];
  if (sql.includes("PRAGMA integrity_check") && !sql.includes("rebuild_bk")) return [{ integrity_check: "ok" }];
  if (sql.includes("FROM FinancialYear f LEFT JOIN Company")) return [{ n: BigInt(0) }];
  if (sql.includes("FROM FundHolding h LEFT JOIN MutualFund")) return [{ n: BigInt(0) }];
  if (sql.includes("FROM WatchlistItem w")) return [];
  if (sql.includes("GROUP BY fundId HAVING")) return [{ n: BigInt(50) }];
  if (sql.includes("COUNT(*) AS n FROM ResearchResult")) return [{ n: BigInt(3) }];
  if (sql.includes("deepJson IS NOT NULL")) return [{ n: BigInt(3) }];
  return baseRaw(sql);
};

const freshProblemLog = await import(
  require.resolve("@/lib/market-data/problem-log") + "?iso=rebuild-service-test"
);
mock.module(require.resolve("@/lib/market-data/problem-log"), () => freshProblemLog);

for (const poisoned of [
  require.resolve("@/lib/market-data/problem-log"),
  require.resolve("@/lib/market-data/universe"),
  require.resolve("@/lib/market-data/mutual-fund-tracker"),
  require.resolve("@/lib/market-data/live-import"),
  require.resolve("@/lib/market-data/price-backfill"),
  require.resolve("@/lib/market-data/mf-nav-backfill"),
  require.resolve("@/lib/market-data/deep-history"),
  require.resolve("@/lib/market-data/self-heal-service"),
  require.resolve("@/lib/analytics-service"),
  require.resolve("@/lib/market-data/cache"),
  require.resolve("@/lib/market-data/rebuild-service"),

  require.resolve("@/lib/market-data/verification-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const { startRebuild, getRebuildStatus } = (await import(
  require.resolve("../../src/lib/market-data/rebuild-service") + "?iso=rebuild-service-test"
)) as typeof import("../../src/lib/market-data/rebuild-service");
const REBUILD_CONFIRM_WORD = "WIPE-AND-REFETCH";

function resetState(): void {
  const g = (globalThis as unknown as { __ccRebuild?: Record<string, unknown> }).__ccRebuild;
  if (g) {
    g.running = false;
    g.status = undefined;
    g.updatedAt = undefined;
    g.interruptedLogged = undefined;
  }
}

async function waitForDone(timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const g = (globalThis as unknown as { __ccRebuild?: { status?: { status?: string } } }).__ccRebuild;
    if (g?.status && g.status.status !== "running") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("rebuild did not finish in time");
}

beforeEach(() => {
  deleteManyCalls.length = 0;
  rawSql.length = 0;
  healActions.length = 0;
  problemRows.length = 0;
  problemUpdateManyCalls.length = 0;
  appSettingRows = [];
  for (const k of Object.keys(ingest)) delete ingest[k];
  resetState();
});

describe("confirm guard — a wipe never starts by accident", () => {
  test("wrong confirm word is refused before ANY state change", () => {
    for (const bad of ["", "wipe", "WIPE", "confirm"]) {
      expect(() => startRebuild({ confirm: bad })).toThrow(/Refused/);
    }
    expect(deleteManyCalls.length).toBe(0);
    expect((globalThis as unknown as { __ccRebuild?: { status?: unknown } }).__ccRebuild?.status).toBeUndefined();
  });
});

describe("full rebuild happy path (all ingest mocked instant)", () => {
  test("wipe → re-fetch → verify → done, every stage logged, NO automatic backup (v4.13 owner spec)", async () => {
    const initial = startRebuild({ confirm: REBUILD_CONFIRM_WORD });
    expect(initial.status).toBe("running");
    expect(initial.stage).toBe("wipe");
    await waitForDone();

    const final = await getRebuildStatus();
    expect(final.status).toBe("done");
    expect(final.stages.every((s) => s.status === "done")).toBe(true);
    expect((final as { backupFile?: string | null }).backupFile ?? null).toBeNull();

    expect(rawSql.some((s) => s.startsWith("VACUUM INTO"))).toBe(false);
    expect(rawSql.some((s) => s.startsWith("ATTACH"))).toBe(false);

    const wipedTables = new Set(deleteManyCalls.map((c) => c.table));
    for (const t of ["financialYear", "companyOrder", "orderBookYear", "liveStock", "researchResult", "researchDay", "deepResearchRow", "mutualFund", "fundNavPoint", "fundHolding", "fundProjection", "stockPricePoint", "scoreSnapshotRow", "scoreChangelog", "announcement", "orderWin", "sastTrade", "corporateActionRow", "ipoEvent", "alertEvent", "dataSourceFlag", "verificationLog", "problemLog", "Company"]) {
      expect(wipedTables.has(t)).toBe(true);
    }

    const companyDelete = deleteManyCalls.find((c) => c.table === "Company");
    expect((companyDelete?.where as { id?: { notIn?: string[] } })?.id?.notIn).toEqual(["b"]);

    expect(ingest.cacheInvalidated).toBe(true);
    expect(ingest.cacheCleared).toBe(true);

    expect(ingest.warmLiveMarket).toBe(true);
    expect(ingest.ensureExtendedUniverse).toBe(true);
    expect(ingest.amfi).toBe(true);
    expect((ingest.startLiveImport as { force?: boolean; expand?: number }).force).toBe(true);
    expect(ingest.priceBackfill).toBe(true);
    expect(ingest.navBackfill).toBe(true);
    expect(ingest.deepHistory).toBe(true);

    const verifyEntry = healActions.find((a) => a.routine === "rebuild-verify");
    expect(verifyEntry).toBeDefined();
    expect(String(verifyEntry?.action)).toContain("90/100");

    expect(deleteManyCalls.some((c) => c.table === "Company")).toBe(true);
    expect(rawSql.every((sql) => !sql.startsWith("DELETE"))).toBe(true);

    const routines = new Set(healActions.map((a) => a.routine));
    for (const r of ["rebuild-wipe", "rebuild-universe", "rebuild-funds", "rebuild-fundamentals", "rebuild-history", "rebuild-verify", "rebuild-complete"]) {
      expect(routines.has(r)).toBe(true);
    }
    expect(routines.has("rebuild-backup")).toBe(false);

    const wipeAction = healActions.find((a) => a.routine === "rebuild-wipe");
    expect(String(wipeAction?.action)).toContain("Deleted every fetched market row");
    expect(String(wipeAction?.action)).toContain("NO automatic backup taken");
    expect(String(wipeAction?.action)).toContain("watchlist");
    expect(String(wipeAction?.action)).toContain("deep research NOT triggered");

    const completeAction = healActions.find((a) => a.routine === "rebuild-complete");
    expect(String(completeAction?.action)).toContain("no automatic backup");
    expect(String(completeAction?.action)).toContain("no deep research triggered");

    const row = appSettingRows.find((r) => r.key === "dataRebuildStatus");
    expect(row).toBeDefined();
    expect(JSON.parse(row!.value).status).toBe("done");
  });
});

describe("v4.13 — no automatic backup, by design (owner: backups are manual)", () => {
  test("the whole chain never writes a VACUUM/backup file — the wipe starts immediately", async () => {
    startRebuild({ confirm: REBUILD_CONFIRM_WORD });
    await waitForDone();

    expect(rawSql.filter((s) => s.startsWith("VACUUM")).length).toBe(0);
    expect(rawSql.filter((s) => s.startsWith("ATTACH")).length).toBe(0);

    expect((await getRebuildStatus()).status).toBe("done");
    expect(deleteManyCalls.length).toBeGreaterThan(0);
  });

  test("the rebuild never triggers the AI deep-research layer (fresh fetch engines only)", async () => {
    startRebuild({ confirm: REBUILD_CONFIRM_WORD });
    await waitForDone();

    expect(ingest.startLiveImport).toBeTruthy();
    expect(ingest.deepResearch).toBeUndefined();
    expect(ingest.userListResearch).toBeUndefined();
  });
});

describe("v4.15.1 — a failed stage's problem closes when a later rebuild succeeds", () => {
  test("each successful stage CLOSES its own earlier failure (the never-closing open problem bug)", async () => {

    problemRows.push({ status: "open", where: "rebuild/stageFunds", kind: "fetch-failure", detail: "AMFI re-import failed: connection reset", severity: "high", createdAt: new Date() });
    const initial = startRebuild({ confirm: REBUILD_CONFIRM_WORD });
    expect(initial.status).toBe("running");
    await waitForDone();
    const final = await getRebuildStatus();
    expect(final.status).toBe("done");

    const closure = problemUpdateManyCalls.find((c) => {
      const where = c.where as { status?: string; where?: { startsWith?: string } } | undefined;
      return where?.status === "open" && where?.where?.startsWith === "rebuild/stageFunds";
    });
    expect(closure).toBeDefined();
    expect((closure?.data as { status?: string; fixedBy?: string })?.status).toBe("fixed");
    expect((closure?.data as { fixedBy?: string })?.fixedBy).toBe("rebuild-stage-recovered");

    for (const key of ["rebuild/stageUniverse", "rebuild/stageFundamentals", "rebuild/stageHistory"]) {
      expect(problemUpdateManyCalls.some((c) => {
        const where = c.where as { where?: { startsWith?: string } } | undefined;
        return where?.where?.startsWith === key;
      })).toBe(true);
    }
  });
});

describe("getRebuildStatus — restart recovery", () => {
  test("a persisted running status with a stale heartbeat reads as interrupted", async () => {

    resetState();
    const g = (globalThis as unknown as { __ccRebuild?: { status?: unknown } }).__ccRebuild;
    if (g) g.status = undefined;
    appSettingRows = [
      { key: "dataRebuildStatus", value: JSON.stringify({ status: "running", updatedAt: Date.now() - 40 * 60 * 1000 }) },
    ];
    const st = await getRebuildStatus();
    expect(st.status).toBe("interrupted");
  });

  test("no status row at all → never", async () => {
    resetState();
    const g = (globalThis as unknown as { __ccRebuild?: { status?: unknown } }).__ccRebuild;
    if (g) g.status = undefined;
    appSettingRows = [];
    const st = await getRebuildStatus();
    expect(st.status).toBe("never");
  });
});
