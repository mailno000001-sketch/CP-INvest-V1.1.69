import { beforeEach, describe, expect, mock, test } from "bun:test";

process.env.CC_TEST_DATA_ACTIONS_OK = "1";

const deleteManyCalls: Array<{ table: string; where: unknown }> = [];
const rawSql: string[] = [];
const healActions: Array<Record<string, unknown>> = [];
const problemRows: Array<Record<string, unknown>> = [];
const problemUpdateManyCalls: Array<{ where?: unknown; data?: unknown }> = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
const announcementCreateMany: Array<unknown[]> = [];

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
    findMany: async () => [{ id: "a", ticker: "AAA" }, { id: "b", ticker: "BBB" }, { id: "c", ticker: "CCC" }],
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
    update: async (args: { where: { key: string }; data: { value: string } }) => {
      appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      appSettingRows.push({ key: args.where.key, value: args.data.value });
      return args;
    },
    deleteMany: async (args: { where: { key?: string } }) => {
      const before = appSettingRows.length;
      if (args.where.key) appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      return { count: before - appSettingRows.length };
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
fakeDb.liveStock = {
  ...(fakeDb.liveStock as Record<string, unknown>),
  findMany: async () => [{ ticker: "RELIANCE", name: "Reliance Industries", bseCode: "500325" }],
};
fakeDb.announcement = {
  ...(fakeDb.announcement as Record<string, unknown>),
  findMany: async () => [],
  createMany: async (args: { data: unknown[] }) => {
    announcementCreateMany.push(args.data);
    return { count: args.data.length };
  },
};
fakeDb.$queryRawUnsafe = async (sql: string) => {
  rawSql.push(sql);
  if (sql.includes("COUNT(*)")) return [{ n: BigInt(3) }];
  return [];
};

(fakeDb as Record<string, unknown>).$queryRaw = async (_sql: unknown) => [{ n: BigInt(3) }];

;(fakeDb as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(fakeDb);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const Q = "?iso=data-actions-test";
const realUniverse = await import(require.resolve("../../src/lib/market-data/universe") + Q);
const realMf = await import(require.resolve("../../src/lib/market-data/mutual-fund-tracker") + Q);
const realLiveImport = await import(require.resolve("../../src/lib/market-data/live-import") + Q);
const realPriceBackfill = await import(require.resolve("../../src/lib/market-data/price-backfill") + Q);
const realNavBackfill = await import(require.resolve("../../src/lib/market-data/mf-nav-backfill") + Q);
const realDeepHistory = await import(require.resolve("../../src/lib/market-data/deep-history") + Q);
const realFeeds = await import(require.resolve("../../src/lib/market-data/exchange-feeds") + Q);
const realOrderTracker = await import(require.resolve("../../src/lib/market-data/order-tracker") + Q);

const realPledge = await import(require.resolve("../../src/lib/market-data/promoter-pledge") + Q);
const realSegment = await import(require.resolve("../../src/lib/market-data/segment-results") + Q);
const realRating = await import(require.resolve("../../src/lib/market-data/rating-actions") + Q);
const realIndexMembership = await import(require.resolve("../../src/lib/market-data/index-membership") + Q);
const realBulkDeals = await import(require.resolve("../../src/lib/market-data/bulk-block-deals") + Q);

const realLegal = await import(require.resolve("../../src/lib/market-data/legal-proceedings") + Q);

const realDepositoryStats = await import(require.resolve("../../src/lib/market-data/depository-stats") + Q);
const realGstEway = await import(require.resolve("../../src/lib/market-data/gst-eway-stats") + Q);
const realBseResults = await import(require.resolve("../../src/lib/market-data/bse-xbrl-results") + Q);
const realIdxValHistory = await import(require.resolve("../../src/lib/market-data/index-valuation-history") + Q);
const realInsider = await import(require.resolve("../../src/lib/market-data/insider-tracker") + Q);
const realCa = await import(require.resolve("../../src/lib/market-data/corporate-actions-tracker") + Q);
const realIpo = await import(require.resolve("../../src/lib/market-data/ipo-tracker") + Q);
const realUserList = await import(require.resolve("../../src/lib/market-data/user-list-research") + Q);
const realDaily = await import(require.resolve("../../src/lib/research/daily-engine") + Q);
const realSelfHeal = await import(require.resolve("../../src/lib/market-data/self-heal-service") + Q);
const realAutoFetch = await import(require.resolve("../../src/lib/auto-fetch-control") + Q);
const realAnalytics = await import(require.resolve("../../src/lib/analytics-service") + Q);
const realCache = await import(require.resolve("../../src/lib/market-data/cache") + Q);

const realMarketFlow = await import(require.resolve("../../src/lib/market-data/market-flow") + Q);
const realMarketIndicators = await import(require.resolve("../../src/lib/market-data/market-indicators") + Q);
const realSurveillance = await import(require.resolve("../../src/lib/market-data/surveillance") + Q);
const realAnalystEstimates = await import(require.resolve("../../src/lib/market-data/analyst-estimates") + Q);
const realBenchmarkIndex = await import(require.resolve("../../src/lib/market-data/benchmark-index") + Q);
const realBenchmarkBroader = await import(require.resolve("../../src/lib/market-data/benchmark-broader") + Q);

const realOptionsOi = await import(require.resolve("../../src/lib/market-data/options-oi") + Q);
const realBhavcopyArchive = await import(require.resolve("../../src/lib/market-data/bhavcopy-archive") + Q);
const realBhavcopyDelivery = await import(require.resolve("../../src/lib/market-data/bhavcopy-delivery") + Q);

const realBhavcopyFo = await import(require.resolve("../../src/lib/market-data/bhavcopy-fo") + Q);
const realBhavcopySlb = await import(require.resolve("../../src/lib/market-data/bhavcopy-slb") + Q);

const realIndexValuation = await import(require.resolve("../../src/lib/market-data/index-valuation") + Q);

const realGoogleTrends = await import(require.resolve("../../src/lib/market-data/google-trends") + Q);
const realPpacFuel = await import(require.resolve("../../src/lib/market-data/ppac-fuel") + Q);
const realNseShortSelling = await import(require.resolve("../../src/lib/market-data/nse-short-selling") + Q);
const realNpciUpi = await import(require.resolve("../../src/lib/market-data/npci-upi") + Q);
const realAmfiFlows = await import(require.resolve("../../src/lib/market-data/amfi-flows") + Q);
const realImdMonsoon = await import(require.resolve("../../src/lib/market-data/imd-monsoon") + Q);
const realCeaPower = await import(require.resolve("../../src/lib/market-data/cea-power") + Q);
const realTraiSubs = await import(require.resolve("../../src/lib/market-data/trai-subs") + Q);
const realSiamSales = await import(require.resolve("../../src/lib/market-data/siam-sales") + Q);

const realSectorIndexLevels = await import(require.resolve("../../src/lib/market-data/sector-index-levels") + Q);
const realParticipantOi = await import(require.resolve("../../src/lib/market-data/participant-oi") + Q);

const realDividendHistory = await import(require.resolve("../../src/lib/market-data/dividend-history") + Q);
const realGsecCurve = await import(require.resolve("../../src/lib/market-data/gsec-curve") + Q);

const realFdaRecalls = await import(require.resolve("../../src/lib/market-data/fda-recalls") + Q);
const realUsfdaApprovals = await import(require.resolve("../../src/lib/market-data/usfda-approvals") + Q);
const realFnoBanList = await import(require.resolve("../../src/lib/market-data/fno-ban-list") + Q);
const realBseCorpCalendar = await import(require.resolve("../../src/lib/market-data/bse-corp-calendar") + Q);

const realBenchmarkTri = await import(require.resolve("../../src/lib/market-data/benchmark-tri") + Q);
const realSebiOrders = await import(require.resolve("../../src/lib/market-data/sebi-orders") + Q);
const realMfDividendHistory = await import(require.resolve("../../src/lib/market-data/mf-dividend-history") + Q);

const ingest: Record<string, unknown> = {};
mock.module("@/lib/market-data/google-trends", () => ({
  ...realGoogleTrends,
  syncGoogleTrends: async () => {
    ingest.googleTrends = true;
    return { ok: true, note: "test stub: 2 trending queries", rowsWritten: 2, dateKey: "2026-10-30" };
  },
}));
mock.module("@/lib/market-data/ppac-fuel", () => ({
  ...realPpacFuel,
  syncPpacFuelPrices: async () => {
    ingest.ppacFuel = true;
    return { ok: true, note: "test stub: 8 price rows", rowsWritten: 8, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/nse-short-selling", () => ({
  ...realNseShortSelling,
  syncNseShortSelling: async (days?: number) => {
    ingest.nseShortSelling = days ?? 1;
    return { ok: true, note: "test stub", rowsWritten: 5, dateKey: "2026-10-29" };
  },
}));
mock.module("@/lib/market-data/npci-upi", () => ({
  ...realNpciUpi,
  syncNpciUpi: async () => {
    ingest.npciUpi = true;
    return { ok: true, note: "test stub", rowsWritten: 2, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/amfi-flows", () => ({
  ...realAmfiFlows,
  syncAmfiFlows: async () => {
    ingest.amfiFlows = true;
    return { ok: true, note: "test stub", rowsWritten: 2, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/imd-monsoon", () => ({
  ...realImdMonsoon,
  syncImdMonsoon: async () => {
    ingest.imdMonsoon = true;
    return { ok: true, note: "test stub", rowsWritten: 5, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/cea-power", () => ({
  ...realCeaPower,
  syncCeaPower: async () => {
    ingest.ceaPower = true;
    return { ok: true, note: "test stub", rowsWritten: 1, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/trai-subs", () => ({
  ...realTraiSubs,
  syncTraiSubs: async () => {
    ingest.traiSubs = true;
    return { ok: true, note: "test stub", rowsWritten: 2, rejected: 0 };
  },
}));
mock.module("@/lib/market-data/siam-sales", () => ({
  ...realSiamSales,
  syncSiamSales: async () => {
    ingest.siamSales = true;
    return { ok: true, note: "test stub", rowsWritten: 1, rejected: 0 };
  },
}));

mock.module("@/lib/market-data/fda-recalls", () => ({
  ...realFdaRecalls,
  fetchFdaRecalls: async () => {
    ingest.fdaRecalls = true;
    return { ok: true, rowsStored: 283, rowsWritten: 283, note: "test stub: 283 India recall records stored" };
  },
}));
mock.module("@/lib/market-data/usfda-approvals", () => ({
  ...realUsfdaApprovals,
  syncFdaApprovals: async () => {
    ingest.fdaApprovals = true;
    return { ok: true, rowsWritten: 40, note: "test stub: 40 application rows upserted" };
  },
}));
mock.module("@/lib/market-data/fno-ban-list", () => ({
  ...realFnoBanList,
  syncFnoBanList: async () => {
    ingest.fnoBanList = true;
    return { ok: true, rowsWritten: 3, note: "test stub: 3 ban-list symbols stored" };
  },
}));
mock.module("@/lib/market-data/bse-corp-calendar", () => ({
  ...realBseCorpCalendar,
  syncBseCorpCalendar: async () => {
    ingest.bseCorpCalendar = true;
    return { ok: true, rowsWritten: 12, note: "test stub: 12 corp-action calendar rows upserted" };
  },
}));
mock.module("@/lib/market-data/benchmark-tri", () => ({
  ...realBenchmarkTri,
  materializeBenchmarkTri: async () => {
    ingest.benchmarkTri = true;
    return { ok: true, rowsWritten: 0, skippedNoAdjClose: 0, rowsStored: 1200, firstDate: "2021-10-04", lastDate: "2026-10-22", note: "test stub: 1,200 TRI proxy levels stored" };
  },
}));

mock.module("@/lib/market-data/sebi-orders", () => ({
  ...realSebiOrders,
  fetchSebiOrders: async (opts?: { maxPages?: number }) => {
    ingest.sebiOrders = opts?.maxPages ?? null;
    return { fetched: 2, ordersSeen: 180, failures: [] };
  },
}));
mock.module("@/lib/market-data/mf-dividend-history", () => ({
  ...realMfDividendHistory,
  fetchMfDividendHistory: async (opts?: { limit?: number }) => {
    ingest.mfDividendHistory = opts?.limit ?? null;
    return { fetched: 5, schemesSeen: 25, sourcesTried: ["test-stub"], failures: [] };
  },
}));

mock.module("@/lib/market-data/sector-index-levels", () => ({
  ...realSectorIndexLevels,
  backfillSectorIndexLevels: async (days: number) => {
    ingest.sectorIndexLevels = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-${28 + i}`, storedDateKey: `2026-10-${28 + i}`, rowsSeen: 29, rowsWritten: 29, missing: [], note: "test stub: 29 allow-listed index closes" }));
  },
}));
mock.module("@/lib/market-data/participant-oi", () => ({
  ...realParticipantOi,
  backfillParticipantOi: async (days: number) => {
    ingest.participantOi = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-${28 + i}`, storedDateKey: `2026-10-${28 + i}`, rowsSeen: 5, rowsWritten: 5, skippedUnknownClient: 0, valueColumnsFound: 8, note: "test stub: 5 participant classes" }));
  },
}));

mock.module("@/lib/market-data/dividend-history", () => ({
  ...realDividendHistory,
  collectDividendUniverse: async () => {
    ingest.dividendUniverse = true;
    return ["AAA", "BBB", "CCC"];
  },
  sweepDividendHistory: async (tickers: string[], opts?: { maxFresh?: number }) => {
    ingest.dividendHistory = tickers;
    ingest.dividendHistoryMaxFresh = opts?.maxFresh ?? null;
    return { ok: true, processed: tickers.length, tickersOk: tickers.length, eventsWritten: 7, results: [], chunks: 1, remainingUnswept: 0, note: `test stub: ${tickers.length} ticker(s), 7 events` };
  },
}));
mock.module("@/lib/market-data/gsec-curve", () => ({
  ...realGsecCurve,
  sweepGsecCurve: async () => {
    ingest.gsecCurve = true;
    return {
      ok: true,
      dateKey: "2026-11-03",
      series: [
        { name: "GSEC_5Y", ok: true, value: 7.228, asOfDateKey: "2026-11-03", note: "test stub" },
        { name: "GSEC_15Y", ok: true, value: 7.499, asOfDateKey: "2026-11-03", note: "test stub" },
        { name: "GSEC_30Y", ok: true, value: 7.764, asOfDateKey: "2026-11-03", note: "test stub" },
        { name: "GSEC_3Y", ok: true, value: 7.076, note: "test stub" },
      ],
      note: "test stub: 4 curve series stored",
    };
  },
}));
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
  sweepFundDeepDive: async (opts: { force?: boolean; batches?: number; limit?: number }) => {
    ingest.mfDeepDive = opts;
    return { ok: true, deepened: 40, holdingsPersisted: 900, llm: "llm", error: null };
  },
  countDeepSweepPending: async () => ({ total: 40, equity: 40, pending: 40 }),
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
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realFeeds,
  tryExchangeAnnouncements: async () => {
    ingest.bseFeed = true;
    return {
      bse: [
        { title: "Reliance Industries - Board Meeting Intimation", date: "2026-09-19T10:00:00Z", url: "https://bseindia.com/x1", category: "Board Meeting", scripCode: "500325", source: "bse-announcements" },
        { title: "Unresolvable Co - Result", date: "2026-09-19T09:00:00Z", url: null, category: "Result", scripCode: "999999", source: "bse-announcements" },
      ],
      note: "BSE direct feed: 2 rows",
    };
  },
}));
mock.module("@/lib/market-data/order-tracker", () => ({
  ...realOrderTracker,
  sweepOrderWins: async (opts: { force?: boolean }) => {
    ingest.orderSweep = opts;
    return { ok: true, searches: 6, hits: 8, candidates: 8, persisted: 3, announcements: 2, unresolved: 0, skippedKnown: 1, completions: 1, rejected: 0, llm: "llm", error: null };
  },

  bridgeOrderWinsToCompanyOrders: async () => {
    ingest.orderBridge = true;
    return { resolved: 5, written: 4, skippedExisting: 1, skippedUnresolved: 0, skippedNoValue: 0, error: null };
  },
  rebuildOrderBookIntakeYears: async () => {
    ingest.orderIntake = true;
    return { companies: 3, yearsUpserted: 6, error: null };
  },
}));

mock.module("@/lib/market-data/promoter-pledge", () => ({
  ...realPledge,
  runPromoterPledgeSweep: async () => {
    ingest.deepPledge = true;
    return { ok: true, planned: 3, swept: 3, parsed: 2, written: 2, updated: 0, unchanged: 1, rejectedFields: 0, universe: 3, remaining: 0, notes: [] };
  },
}));
mock.module("@/lib/market-data/segment-results", () => ({
  ...realSegment,
  runSegmentResultsSweep: async () => {
    ingest.deepSegments = true;
    return { ok: true, planned: 3, swept: 3, parsed: 1, written: 4, updated: 0, unchanged: 0, rejectedFields: 0, universe: 3, remaining: 0, notes: [] };
  },
}));
mock.module("@/lib/market-data/rating-actions", () => ({
  ...realRating,
  runRatingActionsSweep: async () => {
    ingest.deepRatings = true;
    return { ok: true, pages: 1, parsed: 2, unresolved: 0, written: 2, duplicates: 0, rejected: 0, tables: 1, legs: [] };
  },

  runRatingRationalesPass: async () => {
    ingest.deepRationales = true;
    return { ok: true, candidates: 0, hubOnlySkipped: 0, fetched: 0, filled: 0, shapeMisses: 0, note: "rationale pass (mocked offline)" };
  },
}));
mock.module("@/lib/market-data/index-membership", () => ({
  ...realIndexMembership,
  runIndexMembershipSweep: async () => {
    ingest.deepMembership = true;
    return { ok: true, asOfKey: "2026-10-24", written: 40, updated: 10, unchanged: 5, rejected: 0, perIndex: [] };
  },
}));
mock.module("@/lib/market-data/bulk-block-deals", () => ({
  ...realBulkDeals,
  runBulkBlockDealsSweep: async () => {
    ingest.deepDeals = true;
    return { ok: true, days: 2, blockedDays: 0, fetched: 2, parsed: 12, written: 9, duplicates: 3, rejected: 0, verdicts: { verified: 5, partial: 2, unverified: 2 }, legs: [], backfill: null };
  },
}));

mock.module("@/lib/market-data/legal-proceedings", () => ({
  ...realLegal,
  runLegalProceedingsSweep: async () => {
    ingest.deepLegal = true;
    return { ok: true, ncltRows: 3, nclatRows: 0, satRows: 0, written: 1, duplicates: 0, unresolved: 2, note: "legal sweep (mocked offline)" };
  },
}));

mock.module("@/lib/market-data/depository-stats", () => ({
  ...realDepositoryStats,
  syncDepositoryStats: async () => {
    ingest.depositoryStats = true;
    return [
      { depository: "NSDL", ok: true, note: "test stub: 2 NSDL months", rowsWritten: 2 },
      { depository: "CDSL", ok: true, note: "test stub: 2 CDSL months", rowsWritten: 2 },
    ];
  },
}));
mock.module("@/lib/market-data/gst-eway-stats", () => ({
  ...realGstEway,
  syncGstEwayStats: async () => {
    ingest.gstEway = true;
    return { ok: true, note: "test stub: 2 series rows", rowsWritten: 2 };
  },
}));
mock.module("@/lib/market-data/bse-xbrl-results", () => ({
  ...realBseResults,
  sweepBseResultsFilings: async () => {
    ingest.bseResults = true;
    return { ok: true, pagesFetched: 1, rowsSeen: 20, persisted: 3, unresolvedScrips: 1, note: "test stub: 3 mirrored" };
  },
}));
mock.module("@/lib/market-data/index-valuation-history", () => ({
  ...realIdxValHistory,
  sweepAllIndicesValuationHistory: async () => {
    ingest.allIndicesValuation = true;
    return { ok: true, chunksTried: 1, rowsWritten: 12, rowsSkippedOutOfBand: 0, firstDateKey: "2026-01-02", lastDateKey: "2026-01-30", note: "test stub: 12 all-indices points" };
  },
}));
mock.module("@/lib/market-data/insider-tracker", () => ({
  ...realInsider,
  sweepInsiderTrades: async (opts: { force?: boolean }) => {
    ingest.insiderSweep = opts;
    return { ok: true, searches: 4, persisted: 2, llm: "llm", error: null };
  },
}));
mock.module("@/lib/market-data/corporate-actions-tracker", () => ({
  ...realCa,
  sweepCorporateActions: async (opts: { force?: boolean }) => {
    ingest.caSweep = opts;
    return { ok: true, searches: 4, persisted: 2, llm: "llm", error: null };
  },
}));
mock.module("@/lib/market-data/ipo-tracker", () => ({
  ...realIpo,
  sweepIpos: async (opts: { force?: boolean }) => {
    ingest.ipoSweep = opts;
    return { ok: true, searches: 3, created: 1, updated: 2, deepQueued: 1, llm: "llm", error: null };
  },
}));

mock.module("@/lib/market-data/market-flow", () => ({
  ...realMarketFlow,
  sweepMarketFlows: async () => {
    ingest.marketFlows = true;
    return { ok: true, rowsSeen: 30, rowsWritten: 30, skipped: 0, note: "" };
  },
}));
mock.module("@/lib/market-data/market-indicators", () => ({
  ...realMarketIndicators,
  sweepGsecYield: async () => {
    ingest.marketGsec = true;
    return { ok: true, dateKey: "2026-09-20", yieldPct: 7.06, written: 1, note: "" };
  },

  sweepMacroSeries: async () => [
    { name: "REPO_RATE", ok: true, value: 5.25 },
    { name: "CPI_YOY", ok: true, value: 4.8 },
    { name: "BRENT_CRUDE", ok: true, value: 102 },
    { name: "USDINR", ok: true, value: 84.1 },
    { name: "US_10Y", ok: true, value: 5.08 },
    { name: "SPX", ok: true, value: 7679 },
    { name: "GOLD", ok: true, value: 4086 },
    { name: "WTI_CRUDE", ok: true, value: 99.9 },
    { name: "DXY", ok: true, value: 101.5 },
  ],
  sweepIndiaVix: async () => ({
    ok: true, dateKey: "2026-10-22", value: 13.2, pointsStored: 1200, pointsWritten: 0,
    firstDate: "2021-10-04", lastDate: "2026-10-22", latestValue: 13.2, note: "",
  }),

  backfillMacroHistoryFromFred: async () => {
    ingest.fredBackfill = true;
    return [
      { name: "BRENT_CRUDE", ok: true, rowsWritten: 9000, firstDateKey: "1987-05-20", lastDateKey: "2026-10-23", note: "" },
      { name: "WTI_CRUDE", ok: true, rowsWritten: 9000, firstDateKey: "1986-01-02", lastDateKey: "2026-10-23", note: "" },
      { name: "US_10Y", ok: true, rowsWritten: 15000, firstDateKey: "1962-01-02", lastDateKey: "2026-10-23", note: "" },
      { name: "DXY", ok: true, rowsWritten: 5000, firstDateKey: "2006-01-02", lastDateKey: "2026-10-23", note: "" },
      { name: "SPX", ok: true, rowsWritten: 2500, firstDateKey: "2016-10-24", lastDateKey: "2026-10-23", note: "" },
    ];
  },
  backfillGoldHistoryFromYahoo: async () => {
    ingest.goldBackfill = true;
    return { name: "GOLD", ok: true, rowsWritten: 2600, firstDateKey: "2016-10-24", lastDateKey: "2026-10-23", note: "" };
  },
}));
mock.module("@/lib/market-data/surveillance", () => ({
  ...realSurveillance,
  sweepSurveillance: async () => {
    ingest.marketSurveillance = true;
    return { ok: true, written: 296, deleted: 296, frameworks: ["ASM", "GSM"], note: "" };
  },
}));
mock.module("@/lib/market-data/analyst-estimates", () => ({
  ...realAnalystEstimates,

  sweepAllAnalystEstimates: async (tickers: string[]) => {
    ingest.marketEstimates = tickers;
    return {
      processed: tickers.length,
      written: tickers.length,
      results: [],
      chunks: 1,
      note: `${tickers.length} ticker(s) swept across 1 chunk(s) of 50 — ${tickers.length} snapshot(s) written, 0 already-today skip(s), 0 failure(s)`,
    };
  },
}));

mock.module("@/lib/market-data/benchmark-index", () => ({
  ...realBenchmarkIndex,
  fetchBenchmarkIndex: async () => {
    ingest.benchmarkIndex = true;
    return { ok: true, pointsWritten: 1241, pointsStored: 1241, firstDate: "2021-10-04", lastDate: "2026-10-02" };
  },
}));

mock.module("@/lib/market-data/benchmark-broader", () => ({
  ...realBenchmarkBroader,
  fetchBroaderBenchmarks: async () => [
    { ok: true, symbol: "NIFTY_NEXT_50_TRI", rowsWritten: 1200, rowsStored: 1200, firstDate: "2021-10-04", lastDate: "2026-10-22" },
    { ok: true, symbol: "NIFTY_MIDCAP_150_TRI", rowsWritten: 1180, rowsStored: 1180, firstDate: "2021-10-04", lastDate: "2026-10-22" },
    { ok: true, symbol: "NIFTY_SMALLCAP_250", rowsWritten: 1190, rowsStored: 1190, firstDate: "2021-10-04", lastDate: "2026-10-22" },
  ],
}));
mock.module("@/lib/market-data/index-valuation", () => ({
  ...realIndexValuation,
  sweepIndexValuation: async () => ({
    ok: true, status: "stored", pe: 22.4, pb: 3.9, dy: 1.12, asOf: "2026-10-22",
    sourceUrl: "https://example.com/pe", stored: ["NIFTY50_PE", "NIFTY50_PB", "NIFTY50_DY"],
  }),
}));
mock.module("@/lib/market-data/options-oi", () => ({
  ...realOptionsOi,
  sweepOptionsOi: async () => ({
    ok: false, symbol: "NIFTY", leg: "none", pcr: null, buildup: "UNKNOWN",
    note: "both legs unreachable from this network (mocked)",
  }),
}));

mock.module("@/lib/market-data/bhavcopy-archive", () => ({
  ...realBhavcopyArchive,
  backfillBhavcopyArchive: async (days: number) => {
    ingest.bhavcopyArchive = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-1${i + 1}`, rowsSeen: 2144, rowsWritten: 2144, note: "2144 scrips archived (of 2144 parsed, ALL series)" }));
  },

  backfillBhavcopyCoverage: async () => {
    ingest.bhavcopyCoverage = true;
    return { attempted: 2, okDays: 2, scripRows: 4288, remainingHoles: 0, windowDays: 240, note: "test stub: closed 2 hole day(s) (4,288 scrip rows) — 0 hole day(s) remain for the next run" };
  },
}));

mock.module("@/lib/market-data/bhavcopy-delivery", () => ({
  ...realBhavcopyDelivery,
  backfillBhavcopyDelivery: async (days: number) => {
    ingest.bhavcopyDelivery = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-1${i + 1}`, rowsSeen: 2100, rowsWritten: 2100, note: "2100 delivery legs stored (of 2100 parsed, EQ/BE/BZ series)" }));
  },
}));

mock.module("@/lib/market-data/bhavcopy-fo", () => ({
  ...realBhavcopyFo,
  backfillBhavcopyFo: async (days: number) => {
    ingest.bhavcopyFo = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-1${i + 1}`, rowsSeen: 1280, rowsWritten: 1280, note: "1280 F&O contract row(s) stored (of 1280 parsed, FUTIDX/FUTSTK/OPTIDX/OPTSTK)" }));
  },
}));

mock.module("@/lib/market-data/bhavcopy-slb", () => ({
  ...realBhavcopySlb,
  backfillBhavcopySlb: async (days: number) => {
    ingest.bhavcopySlb = true;
    return Array.from({ length: Math.max(0, days) }, (_, i) => ({ ok: true, dateKey: `2026-10-1${i + 1}`, rowsSeen: 340, rowsWritten: 340, note: "340 SLB session row(s) stored (of 340 parsed)" }));
  },
}));
mock.module("@/lib/market-data/user-list-research", () => ({
  ...realUserList,
  sweepUserListResearch: async () => {
    ingest.userListResearch = true;
    return { ok: true, tickers: 2, refreshed: 2, remaining: 0, error: null };
  },
}));
mock.module("@/lib/research/daily-engine", () => ({
  ...realDaily,
  sweepWatchlistNews: async () => {
    ingest.watchlistNews = true;
    return 4;
  },
  runDailyResearch: async (force: boolean) => {
    ingest.masterPass = force;
    return { enabled: true, running: false, phase: "report", progress: "done", lastRunAt: new Date().toISOString(), lastRunDateKey: "2026-09-19", nextRunAt: new Date().toISOString(), nextRunLocalTime: "18:45 IST daily", universeCount: 5787, deepCount: 100, snapshotCount: 5687, deepPending: 5687, deepCoveragePct: 2, changedToday: 40, newToday: 1, earningsToday: 2, deepQueued: 5, newTodayDeep: 0, newTodayQueued: 1, announcementsToday: 9, watchlistCount: 2, phases: [], lastError: null };
  },
}));
mock.module("@/lib/market-data/self-heal-service", () => ({
  ...realSelfHeal,
  runHealPass: async (reason: string) => {
    ingest.healPass = reason;
    return {
      ranAt: new Date().toISOString(),
      reason,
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
    };
  },
  isHealPassRunning: () => false,
  ensureSelfHealScheduler: () => undefined,
}));

mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  setAutoFetchEnabled: async (enabled: boolean) => {
    ingest.autoFetchSet = enabled;
  },
  invalidateAutoFetchCache: () => undefined,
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
  ...(fakeDb.liveStock as Record<string, unknown>),
  count: async (args?: { where?: unknown }) => {
    if (args?.where && (args.where as { price?: { not: null } }).price) return 0;
    return 3;
  },
};
fakeDb.mutualFund = {
  ...(fakeDb.mutualFund as Record<string, unknown>),
  count: async (args?: { where?: unknown }) => {
    if (args?.where && (args.where as { nav?: { not: null } }).nav) return 0;
    return 14000;
  },
};
fakeDb.researchResult = {
  ...(fakeDb.researchResult as Record<string, unknown>),
  count: async (args?: { where?: unknown }) => {
    const w = args?.where as { status?: string } | undefined;
    if (w?.status === "parked") return 0;
    return 3;
  },
};
fakeDb.stockPricePoint = {
  ...(fakeDb.stockPricePoint as Record<string, unknown>),
  count: async (args?: { where?: { ticker?: string } }) => (args?.where?.ticker === "NIFTYBEES" ? 200 : 0),
};
const baseRaw = fakeDb.$queryRawUnsafe as (sql: string) => Promise<Array<Record<string, unknown>>>;
fakeDb.$queryRawUnsafe = async (sql: string) => {
  if (sql.includes("PRAGMA quick_check")) return [{ quick_check: "ok" }];
  if (sql.includes("PRAGMA integrity_check")) return [{ integrity_check: "ok" }];
  return baseRaw(sql);
};

const freshProblemLog = await import(require.resolve("@/lib/market-data/problem-log") + "?iso=data-actions-test");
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
const { startDeleteAllData, startFetchAllData, getDeleteAllStatus, getFetchAllStatus, isDataWipedGateSet } = (await import(
  require.resolve("../../src/lib/market-data/data-actions-service") + "?iso=data-actions-test"
)) as typeof import("../../src/lib/market-data/data-actions-service");
const { isWarmupGated, setWarmupGate } = (await import(
  require.resolve("../../src/lib/market-data/warmup-gate") + "?iso=data-actions-test"
)) as typeof import("../../src/lib/market-data/warmup-gate");
const DELETE_CONFIRM = "DELETE-ALL-DATA";

function resetState(): void {
  const g = (globalThis as unknown as { __ccDataActions?: Record<string, unknown> }).__ccDataActions;
  if (g) {
    g.deleteRunning = false;
    g.deleteStatus = undefined;
    g.fetchRunning = false;
    g.fetchStatus = undefined;
    g.updatedAt = undefined;
    g.fetchInterruptedLogged = undefined;
  }

  const r = (globalThis as unknown as { __ccRebuild?: Record<string, unknown> & { __ccFundRelink?: unknown } }).__ccRebuild;
  if (r) r.__ccFundRelink = undefined;
}

async function waitForDeleteDone(timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const g = (globalThis as unknown as { __ccDataActions?: { deleteStatus?: { status?: string } } }).__ccDataActions;
    if (g?.deleteStatus && g.deleteStatus.status !== "running") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("delete-all did not finish in time");
}

async function waitForFetchDone(timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const g = (globalThis as unknown as { __ccDataActions?: { fetchStatus?: { status?: string } } }).__ccDataActions;
    if (g?.fetchStatus && g.fetchStatus.status !== "running") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("fetch-all did not finish in time");
}

beforeEach(() => {
  deleteManyCalls.length = 0;
  rawSql.length = 0;
  healActions.length = 0;
  problemRows.length = 0;
  problemUpdateManyCalls.length = 0;
  appSettingRows = [];
  announcementCreateMany.length = 0;
  for (const k of Object.keys(ingest)) delete ingest[k];
  setWarmupGate(false);
  resetState();
});

describe("confirm guard — a wipe never starts by accident", () => {
  test("wrong confirm word is refused before ANY state change", () => {
    for (const bad of ["", "delete", "DELETE", "WIPE-AND-REFETCH", "confirm"]) {
      expect(() => startDeleteAllData({ confirm: bad })).toThrow(/Refused/);
    }
    expect(deleteManyCalls.length).toBe(0);
    expect((globalThis as unknown as { __ccDataActions?: { deleteStatus?: unknown } }).__ccDataActions?.deleteStatus).toBeUndefined();
  });
});

describe("DELETE ALL DATA happy path (wipe-only, nothing re-fetched)", () => {
  test("wipes every fetched table, switches auto-fetch OFF, gates the boot warmup, compacts the file — and invokes ZERO fetch engines", async () => {
    const initial = startDeleteAllData({ confirm: DELETE_CONFIRM });
    expect(initial.status).toBe("running");
    await waitForDeleteDone();

    const final = await getDeleteAllStatus();
    expect(final.status).toBe("done");
    expect(final.error ?? null).toBeNull();

    const wipedTables = new Set(deleteManyCalls.map((c) => c.table));
    for (const t of ["financialYear", "companyOrder", "orderBookYear", "liveStock", "researchResult", "researchDay", "deepResearchRow", "mutualFund", "fundNavPoint", "fundHolding", "fundProjection", "stockPricePoint", "scoreSnapshotRow", "scoreChangelog", "announcement", "orderWin", "sastTrade", "corporateActionRow", "ipoEvent", "alertEvent", "dataSourceFlag", "verificationLog", "problemLog", "Company"]) {
      expect(wipedTables.has(t)).toBe(true);
    }

    const companyDelete = deleteManyCalls.find((c) => c.table === "Company");
    expect((companyDelete?.where as { id?: { notIn?: string[] } })?.id?.notIn).toEqual(["b"]);

    expect(ingest.autoFetchSet).toBe(false);
    expect(final.autoFetchOff).toBe(true);

    expect(await isDataWipedGateSet()).toBe(true);
    expect(appSettingRows.some((r) => r.key === "dataWipedAt")).toBe(true);

    expect(isWarmupGated()).toBe(true);

    expect(rawSql.some((s) => s.includes("wal_checkpoint"))).toBe(true);
    expect(rawSql.some((s) => s.trim().startsWith("VACUUM"))).toBe(true);
    expect(final.vacuum).toBe("done");

    expect(ingest.cacheInvalidated).toBe(true);
    expect(ingest.cacheCleared).toBe(true);

    expect(ingest.warmLiveMarket).toBeUndefined();
    expect(ingest.amfi).toBeUndefined();
    expect(ingest.startLiveImport).toBeUndefined();
    expect(ingest.orderSweep).toBeUndefined();
    expect(ingest.insiderSweep).toBeUndefined();
    expect(ingest.caSweep).toBeUndefined();
    expect(ingest.ipoSweep).toBeUndefined();
    expect(ingest.mfDeepDive).toBeUndefined();
    expect(ingest.userListResearch).toBeUndefined();
    expect(ingest.masterPass).toBeUndefined();

    expect(deleteManyCalls.some((c) => c.table === "Company")).toBe(true);
    expect(rawSql.every((sql) => !sql.startsWith("DELETE"))).toBe(true);

    const routines = new Set(healActions.map((a) => a.routine));
    expect(routines.has("delete-all-wipe")).toBe(true);
    expect(routines.has("delete-all-complete")).toBe(true);
    const wipeAction = healActions.find((a) => a.routine === "delete-all-wipe");
    expect(String(wipeAction?.action)).toContain("Deleted every fetched market row");
    expect(String(wipeAction?.action)).toContain("NOTHING re-fetched");
    const completeAction = healActions.find((a) => a.routine === "delete-all-complete");
    expect(String(completeAction?.action)).toContain("auto-fetch switched OFF");

    const row = appSettingRows.find((r) => r.key === "dataDeleteStatus");
    expect(row).toBeDefined();
    const persisted = JSON.parse(row!.value) as { status: string; before?: Record<string, number>; dbBytesBefore?: number };
    expect(persisted.status).toBe("done");
    expect(persisted.before?.Company).toBe(3);
    expect(typeof persisted.dbBytesBefore).toBe("number");
  });
});

describe("FETCH ALL DATA happy path (every engine, once, in order)", () => {
  test("all 15 stages run, the data-wiped gate clears, every engine force-invoked, NO table wiped", async () => {

    appSettingRows.push({ key: "dataWipedAt", value: new Date().toISOString() });
    expect(await isDataWipedGateSet()).toBe(true);

    const initial = startFetchAllData();
    expect(initial.status).toBe("running");
    expect(initial.stage).toBe("universe");
    await waitForFetchDone();

    const final = await getFetchAllStatus();
    expect(final.status).toBe("done");
    expect(final.error ?? null).toBeNull();
    expect(final.stages.every((s) => s.status === "done")).toBe(true);
    expect(final.stages.map((s) => s.id)).toEqual([
      "universe", "funds", "fundamentals", "history", "market", "announcements",
      "orders", "insider", "corporate", "deep-layers", "ipo", "mf-deep",
      "deep-research", "master-pass", "verify",
    ]);

    expect(appSettingRows.some((r) => r.key === "dataWipedAt")).toBe(false);
    expect(await isDataWipedGateSet()).toBe(false);
    expect(isWarmupGated()).toBe(false);

    expect(deleteManyCalls.length).toBe(0);
    expect(rawSql.every((sql) => !sql.startsWith("DELETE"))).toBe(true);

    expect(ingest.warmLiveMarket).toBe(true);
    expect(ingest.ensureExtendedUniverse).toBe(true);
    expect(ingest.amfi).toBe(true);
    expect((ingest.startLiveImport as { force?: boolean; expand?: number }).force).toBe(true);
    expect((ingest.startLiveImport as { force?: boolean; expand?: number }).expand).toBeGreaterThanOrEqual(6000);
    expect(ingest.priceBackfill).toBe(true);
    expect(ingest.navBackfill).toBe(true);
    expect(ingest.deepHistory).toBe(true);
    expect(ingest.bseFeed).toBe(true);
    expect(ingest.watchlistNews).toBe(true);

    expect(ingest.marketFlows).toBe(true);
    expect(ingest.marketGsec).toBe(true);
    expect(ingest.marketSurveillance).toBe(true);

    expect(ingest.marketEstimates).toEqual(["AAA", "BBB", "CCC"]);

    expect(ingest.benchmarkIndex).toBe(true);

    expect(ingest.bhavcopyArchive).toBe(true);

    expect(ingest.bhavcopyCoverage).toBe(true);

    expect(ingest.bhavcopyFo).toBe(true);
    expect(ingest.bhavcopySlb).toBe(true);

    expect(ingest.fdaRecalls).toBe(true);
    expect(ingest.fdaApprovals).toBe(true);
    expect(ingest.fnoBanList).toBe(true);
    expect(ingest.bseCorpCalendar).toBe(true);

    expect(ingest.benchmarkTri).toBe(true);
    expect(ingest.sebiOrders).toBe(3);
    expect(ingest.mfDividendHistory).toBe(25);

    expect(ingest.sectorIndexLevels).toBe(true);
    expect(ingest.participantOi).toBe(true);

    expect(ingest.dividendUniverse).toBe(true);
    expect(ingest.dividendHistory).toEqual(["AAA", "BBB", "CCC"]);
    expect(ingest.dividendHistoryMaxFresh).toBe(null);
    expect(ingest.gsecCurve).toBe(true);

    expect(ingest.bhavcopyDelivery).toBe(true);
    expect((ingest.orderSweep as { force?: boolean }).force).toBe(true);

    expect(ingest.orderBridge).toBe(true);
    expect(ingest.orderIntake).toBe(true);

    expect(ingest.deepPledge).toBe(true);
    expect(ingest.deepSegments).toBe(true);
    expect(ingest.deepRatings).toBe(true);
    expect(ingest.deepRationales).toBe(true);
    expect(ingest.deepMembership).toBe(true);
    expect(ingest.deepDeals).toBe(true);
    expect(ingest.deepLegal).toBe(true);

    expect(ingest.depositoryStats).toBe(true);
    expect(ingest.gstEway).toBe(true);
    expect(ingest.bseResults).toBe(true);
    expect(ingest.allIndicesValuation).toBe(true);

    expect(ingest.fredBackfill).toBe(true);
    expect(ingest.goldBackfill).toBe(true);
    expect((ingest.insiderSweep as { force?: boolean }).force).toBe(true);
    expect((ingest.caSweep as { force?: boolean }).force).toBe(true);
    expect((ingest.ipoSweep as { force?: boolean }).force).toBe(true);
    expect((ingest.mfDeepDive as { force?: boolean }).force).toBe(true);
    expect(ingest.userListResearch).toBe(true);
    expect(ingest.masterPass).toBe(true);
    expect(ingest.healPass).toBe("post-fetch-all");

    expect(announcementCreateMany.length).toBe(1);
    const rows = announcementCreateMany[0] as Array<{ ticker: string; category: string; title: string }>;
    expect(rows.length).toBe(1);
    expect(rows[0].ticker).toBe("RELIANCE");
    expect(rows[0].category).toBe("regulatory");

    const annStage = final.stages.find((s) => s.id === "announcements");
    expect(String(annStage?.note)).toContain("2 rows read");
    expect(String(annStage?.note)).toContain("1 new exchange filings persisted");
    const mfStage = final.stages.find((s) => s.id === "mf-deep");
    expect(String(mfStage?.note)).toContain("40 fund(s) deep-dived");
    const verifyStage = final.stages.find((s) => s.id === "verify");
    expect(String(verifyStage?.note)).toContain("90/100");

    const marketStage = final.stages.find((s) => s.id === "market");
    expect(String(marketStage?.note)).toContain("benchmark NIFTY 50: 1,241 daily level(s) stored 2021-10-04 → 2026-10-02 (1,241 new/revised this fetch)");
    expect(String(marketStage?.note)).toContain("analyst estimates: 3 ticker(s) swept across 1 chunk(s) of 50 — 3 snapshot(s) written, 0 already-today skip(s), 0 failure(s)");

    const row = appSettingRows.find((r) => r.key === "dataFetchAllStatus");
    expect(row).toBeDefined();
    expect(JSON.parse(row!.value).status).toBe("done");
    expect(problemUpdateManyCalls.some((c) => {
      const where = c.where as { where?: { startsWith?: string } } | undefined;
      return where?.where?.startsWith === "data-actions/universe";
    })).toBe(true);

    expect(healActions.some((a) => a.routine === "fetch-all-complete")).toBe(true);
  });
});

describe("restart recovery — honest interrupted verdicts", () => {
  test("a persisted running DELETE status with NO in-memory runner reads as interrupted (the live OOM incident shape)", async () => {
    resetState();
    appSettingRows = [
      { key: "dataDeleteStatus", value: JSON.stringify({ status: "running", updatedAt: Date.now() }) },
    ];
    const st = await getDeleteAllStatus();
    expect(st.status).toBe("interrupted");

    expect(problemRows.some((p) => String(p.where).includes("getDeleteAllStatus"))).toBe(true);
  });

  test("a persisted running fetch status with a STALE heartbeat and NO in-memory runner reads as interrupted", async () => {
    resetState();
    appSettingRows = [

      { key: "dataFetchAllStatus", value: JSON.stringify({ status: "running", stages: [], updatedAt: Date.now() - 180_000 }) },
    ];
    const st = await getFetchAllStatus();
    expect(st.status).toBe("interrupted");
  });

  test("a persisted running fetch status with a FRESH heartbeat reads as running from ANOTHER process (the detached runner)", async () => {
    resetState();
    appSettingRows = [

      { key: "dataFetchAllStatus", value: JSON.stringify({ status: "running", stages: [], updatedAt: Date.now() - 30_000 }) },
    ];
    const st = await getFetchAllStatus();
    expect(st.status).toBe("running");

    const row = appSettingRows.find((r) => r.key === "dataFetchAllStatus");
    expect(row).toBeDefined();
    expect(JSON.parse(row!.value).status).toBe("running");
  });

  test("no fetch status row at all → never", async () => {
    resetState();
    const st = await getFetchAllStatus();
    expect(st.status).toBe("never");
    const d = await getDeleteAllStatus();
    expect(d.status).toBe("never");
  });
});
