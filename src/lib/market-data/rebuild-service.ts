import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { REBUILD_STAGES, REBUILD_CONFIRM_WORD, isRebuildConfirmValid, planProtectedDeletes, type RebuildStageId } from "@/lib/engine/rebuild-plan";
import { logHealAction, logProblem, markProblemsFixed } from "./problem-log";

const STATUS_KEY = "dataRebuildStatus";
const HEARTBEAT_STALE_MS = 20 * 60 * 1000;

interface FundRelinkRow {
  watchId: string;
  oldFundId: string;
  amfiCode: string | null;
  schemeName: string;
}

export interface RebuildStageState {
  id: RebuildStageId;
  label: string;
  action: string;
  status: "pending" | "running" | "done" | "error" | "skipped";
  note?: string;
}

export interface RebuildStatus {
  status: "never" | "running" | "done" | "error" | "interrupted";
  stage: RebuildStageId | null;
  stages: RebuildStageState[];
  startedAt: string | null;
  finishedAt: string | null;
  error?: string | null;
  counts?: Record<string, Record<string, number>>;
  confirmWord: string;
}

const S = globalThis as typeof globalThis & {
  __ccRebuild?: {
    running?: boolean;
    status?: RebuildStatus;
    updatedAt?: number;
    interruptedLogged?: boolean;
  };
};
if (!S.__ccRebuild) S.__ccRebuild = {};
const st = S.__ccRebuild;

function freshStages(): RebuildStageState[] {
  return REBUILD_STAGES.map((s) => ({ ...s, status: "pending" as const }));
}

function freshNeverStatus(): RebuildStatus {
  return {
    status: "never",
    stage: null,
    stages: freshStages(),
    startedAt: null,
    finishedAt: null,
    error: null,
    counts: {},
    confirmWord: REBUILD_CONFIRM_WORD,
  };
}

async function persist(): Promise<void> {
  try {
    if (!st.status) return;
    st.updatedAt = Date.now();
    await db.appSetting.upsert({
      where: { key: STATUS_KEY },
      update: { value: JSON.stringify({ ...st.status, updatedAt: st.updatedAt }) },
      create: { key: STATUS_KEY, value: JSON.stringify({ ...st.status, updatedAt: st.updatedAt }) },
    });
  } catch {
  }
}

function setStage(id: RebuildStageId, status: RebuildStageState["status"], note?: string): void {
  if (!st.status) return;
  const s = st.status.stages.find((x) => x.id === id);
  if (s) {
    s.status = status;
    if (note !== undefined) s.note = note;
  }
  st.status.stage = id;
  void persist();
}

export async function countTable(name: string): Promise<number> {
  try {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return 0;
    const r = await db.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`SELECT COUNT(*) AS n FROM ${Prisma.raw(name)}`);
    return Number(r[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

export async function snapshotCounts(): Promise<Record<string, number>> {
  const names = [
    "LiveStock",
    "Company",
    "FinancialYear",
    "ResearchResult",
    "DeepResearchRow",
    "MutualFund",
    "FundNavPoint",
    "FundHolding",
    "StockPricePoint",
    "ScoreSnapshotRow",
    "ScoreChangelog",
    "Announcement",
    "OrderWin",
    "CorporateActionRow",
    "IpoEvent",

    "AnalystEstimateSnapshot",
    "QuarterlyEstimateRow",
    "QuarterlyResult",
    "QuarterlyBalanceSheetRow",
    "ShareholdingSnapshot",
    "MarketIndicatorPoint",
    "MarketFlowDay",
    "MarketBreadthRow",
    "SectorIndexPoint",
    "SectorValuationYear",
    "BenchmarkRow",
    "DividendEvent",
    "MfDividendEvent",
    "EarningsDate",
    "ConcallTranscript",
    "LenderMetricSnapshot",
    "CreditRatingSnapshot",
    "RatingActionRow",
    "FdaApprovalRow",
    "FdaRecallRow",
    "RegulatorDataPoint",
    "SebiOrderRow",
    "LegalProceedingRow",
    "CapexProject",
    "SubsidiaryFinancial",
    "SegmentResult",
    "IndexMembershipRow",
    "IndexRebalanceEvent",
    "BulkBlockDeal",
    "ParticipantOiRow",
    "ShortInterestRow",
    "FpiSectorFlowDay",
    "GoogleTrendRow",
    "FnoBanRow",
    "FoBhavcopyRow",
    "SlbBhavcopyRow",
    "BseBhavcopyRow",
    "BseDeliveryRow",
    "DeliveryStatRow",
    "BhavcopyArchiveRow",
    "TradingHoliday",
    "SurveillanceFlag",
    "SurveillanceFlagHistory",
    "PITUniverseRow",
    "PredictionSnapshot",
    "PeerBenchmarkSnapshot",
    "SentimentSnapshot",
    "FundStyleSnapshot",
    "FundUniverseChange",
    "FundManagerEvent",
    "FundHoldingsCheck",
    "MonteCarloOutcome",
    "FundScenarioOutcome",
    "PortfolioOutcomeSnapshot",
    "WeightLearnLog",
    "SignalRecord",
    "SignalOutcome",
    "BrainCallRow",
    "DailyDigest",
    "ImprovementSuggestion",
  ];
  const out: Record<string, number> = {};
  for (const n of names) out[n] = await countTable(n);
  return out;
}

export async function wipeFetchedTables(opts: {
  routine: string;
  problem: string;

  outcomeNote: string;
}): Promise<{ before: Record<string, number>; after: Record<string, number>; protectedCompanyIds: number }> {
  const before = await snapshotCounts();

  const fundWatchRows = await db.watchlistItem.findMany({ where: { kind: "FUND" }, select: { id: true, ticker: true, name: true } });
  const relink: FundRelinkRow[] = [];
  for (const w of fundWatchRows) {
    const f = await db.mutualFund.findUnique({ where: { id: w.ticker }, select: { amfiCode: true, schemeName: true } });
    relink.push({ watchId: w.id, oldFundId: w.ticker, amfiCode: f?.amfiCode ?? null, schemeName: f?.schemeName ?? w.name });
  }
  (S as typeof S & { __ccFundRelink?: FundRelinkRow[] }).__ccFundRelink = relink;

  const holdingIds = await db.holding.findMany({ select: { companyId: true } }).then((r) => r.map((h) => h.companyId));
  const allCompanyIds = await db.company.findMany({ select: { id: true } }).then((r) => r.map((c) => c.id));
  const { protectedIds } = planProtectedDeletes(allCompanyIds, holdingIds);

  await db.$transaction(
    async (tx) => {
  await tx.financialYear.deleteMany({});
  await tx.companyOrder.deleteMany({});
  await tx.orderBookYear.deleteMany({});

  await tx.liveStock.deleteMany({});
  await tx.researchResult.deleteMany({});
  await tx.researchDay.deleteMany({});
  await tx.deepResearchRow.deleteMany({});
  await tx.mutualFund.deleteMany({});
  await tx.fundNavPoint.deleteMany({});
  await tx.fundHolding.deleteMany({});
  await tx.fundProjection.deleteMany({});
  await tx.stockPricePoint.deleteMany({});
  await tx.scoreSnapshotRow.deleteMany({});

  await tx.scoreChangelog.deleteMany({});
  await tx.announcement.deleteMany({});
  await tx.orderWin.deleteMany({});
  await tx.sastTrade.deleteMany({});
  await tx.corporateActionRow.deleteMany({});
  await tx.ipoEvent.deleteMany({});
  await tx.alertEvent.deleteMany({});
  await tx.dataSourceFlag.deleteMany({});
  await tx.verificationLog.deleteMany({});
  await tx.problemLog.deleteMany({});

  await tx.signalOutcome.deleteMany({});
  await tx.signalRecord.deleteMany({});
  await tx.monteCarloOutcome.deleteMany({});
  await tx.fundScenarioOutcome.deleteMany({});
  await tx.portfolioOutcomeSnapshot.deleteMany({});
  await tx.weightLearnLog.deleteMany({});
  await tx.predictionSnapshot.deleteMany({});
  await tx.peerBenchmarkSnapshot.deleteMany({});
  await tx.sentimentSnapshot.deleteMany({});
  await tx.brainCallRow.deleteMany({});
  await tx.dailyDigest.deleteMany({});
  await tx.improvementSuggestion.deleteMany({});
  await tx.pITUniverseRow.deleteMany({});
  await tx.analystEstimateSnapshot.deleteMany({});
  await tx.quarterlyEstimateRow.deleteMany({});
  await tx.quarterlyResult.deleteMany({});
  await tx.quarterlyBalanceSheetRow.deleteMany({});
  await tx.shareholdingSnapshot.deleteMany({});
  await tx.marketIndicatorPoint.deleteMany({});
  await tx.marketFlowDay.deleteMany({});
  await tx.marketBreadthRow.deleteMany({});
  await tx.sectorIndexPoint.deleteMany({});
  await tx.sectorValuationYear.deleteMany({});
  await tx.benchmarkRow.deleteMany({});
  await tx.dividendEvent.deleteMany({});
  await tx.mfDividendEvent.deleteMany({});
  await tx.earningsDate.deleteMany({});
  await tx.concallTranscript.deleteMany({});
  await tx.lenderMetricSnapshot.deleteMany({});
  await tx.creditRatingSnapshot.deleteMany({});
  await tx.ratingActionRow.deleteMany({});
  await tx.fdaApprovalRow.deleteMany({});
  await tx.fdaRecallRow.deleteMany({});
  await tx.regulatorDataPoint.deleteMany({});
  await tx.sebiOrderRow.deleteMany({});
  await tx.legalProceedingRow.deleteMany({});
  await tx.capexProject.deleteMany({});
  await tx.subsidiaryFinancial.deleteMany({});
  await tx.segmentResult.deleteMany({});
  await tx.indexMembershipRow.deleteMany({});
  await tx.indexRebalanceEvent.deleteMany({});
  await tx.bulkBlockDeal.deleteMany({});
  await tx.participantOiRow.deleteMany({});
  await tx.shortInterestRow.deleteMany({});
  await tx.fpiSectorFlowDay.deleteMany({});
  await tx.googleTrendRow.deleteMany({});
  await tx.fnoBanRow.deleteMany({});
  await tx.foBhavcopyRow.deleteMany({});
  await tx.slbBhavcopyRow.deleteMany({});
  await tx.bseBhavcopyRow.deleteMany({});
  await tx.bseDeliveryRow.deleteMany({});
  await tx.deliveryStatRow.deleteMany({});
  await tx.bhavcopyArchiveRow.deleteMany({});
  await tx.tradingHoliday.deleteMany({});
  await tx.surveillanceFlag.deleteMany({});
  await tx.surveillanceFlagHistory.deleteMany({});
  await tx.fundStyleSnapshot.deleteMany({});
  await tx.fundUniverseChange.deleteMany({});
  await tx.fundManagerEvent.deleteMany({});
  await tx.fundHoldingsCheck.deleteMany({});

  if (protectedIds.length === 0) {
    await tx.company.deleteMany({});
  } else {
    await tx.company.deleteMany({ where: { id: { notIn: protectedIds } } });
  }
    },
    { timeout: 120_000, maxWait: 10_000 },
  );

  try {
    const { invalidateCache } = await import("@/lib/analytics-service");
    invalidateCache();
  } catch {
  }
  try {
    const { cacheClear } = await import("@/lib/market-data/cache");
    cacheClear();
  } catch {
  }
  (globalThis as unknown as { __liveUniverseStore?: unknown }).__liveUniverseStore = undefined;

  const after = await snapshotCounts();
  await logHealAction({
    category: "rebuild",
    routine: opts.routine,
    problem: opts.problem,
    action:
      `Deleted every fetched market row (companies, statements, funds, NAVs, prices, research, orders, insider, corporate actions, IPOs, announcements, flags, verification+problem logs) + every remaining machine-owned table (~60 more tables, the 2026-11-15 fix; full list in detailJson) — ${opts.outcomeNote} Kept: watchlist/portfolios/holdings${protectedIds.length ? ` (${protectedIds.length} holding-referenced shells kept for FK safety, re-imported fresh under the same id)` : ""}, settings, and this change log. All in-memory caches reset.`,
    rowsAffected: 0,
    detail: { before, after, protectedCompanyIds: protectedIds.length, wipedTables: ["signalOutcome", "signalRecord", "monteCarloOutcome", "fundScenarioOutcome", "portfolioOutcomeSnapshot", "weightLearnLog", "predictionSnapshot", "peerBenchmarkSnapshot", "sentimentSnapshot", "brainCallRow", "dailyDigest", "improvementSuggestion", "pITUniverseRow", "analystEstimateSnapshot", "quarterlyEstimateRow", "quarterlyResult", "quarterlyBalanceSheetRow", "shareholdingSnapshot", "marketIndicatorPoint", "marketFlowDay", "marketBreadthRow", "sectorIndexPoint", "sectorValuationYear", "benchmarkRow", "dividendEvent", "mfDividendEvent", "earningsDate", "concallTranscript", "lenderMetricSnapshot", "creditRatingSnapshot", "ratingActionRow", "fdaApprovalRow", "fdaRecallRow", "regulatorDataPoint", "sebiOrderRow", "legalProceedingRow", "capexProject", "subsidiaryFinancial", "segmentResult", "indexMembershipRow", "indexRebalanceEvent", "bulkBlockDeal", "participantOiRow", "shortInterestRow", "fpiSectorFlowDay", "googleTrendRow", "fnoBanRow", "foBhavcopyRow", "slbBhavcopyRow", "bseBhavcopyRow", "bseDeliveryRow", "deliveryStatRow", "bhavcopyArchiveRow", "tradingHoliday", "surveillanceFlag", "surveillanceFlagHistory", "fundStyleSnapshot", "fundUniverseChange", "fundManagerEvent", "fundHoldingsCheck"] },
  });
  return { before, after, protectedCompanyIds: protectedIds.length };
}

async function stageWipe(): Promise<{ before: Record<string, number>; after: Record<string, number> }> {

  const r = await wipeFetchedTables({
    routine: "rebuild-wipe",
    problem: "old data was fetched under the OLD rules — not trusted blindly",
    outcomeNote: "NO automatic backup taken (manual backups: Settings → Data), deep research NOT triggered.",
  });
  return { before: r.before, after: r.after };
}

export async function relinkWatchlistFunds(): Promise<{ relinked: number; unlinked: string[]; total: number }> {
  const relink = (S as typeof S & { __ccFundRelink?: FundRelinkRow[] }).__ccFundRelink ?? [];
  let relinked = 0;
  const unlinked: string[] = [];
  for (const r of relink) {
    const fresh = r.amfiCode
      ? await db.mutualFund.findFirst({ where: { amfiCode: r.amfiCode }, select: { id: true, schemeName: true } })
      : await db.mutualFund.findFirst({ where: { schemeName: r.schemeName }, select: { id: true, schemeName: true } });
    if (fresh) {
      await db.watchlistItem.update({ where: { id: r.watchId }, data: { ticker: fresh.id, name: fresh.schemeName } });
      relinked++;
    } else {
      unlinked.push(r.schemeName);
    }
  }
  return { relinked, unlinked, total: relink.length };
}

async function stageUniverse(): Promise<number> {

  try {
    const { setWarmupGate } = await import("@/lib/market-data/warmup-gate");
    setWarmupGate(false);
    await db.appSetting.deleteMany({ where: { key: "dataWipedAt" } });
  } catch {
  }
  const { warmLiveMarket, ensureExtendedUniverse, syncYahooEnrichment } = await import("@/lib/market-data/universe");
  await warmLiveMarket({ manual: true });
  await ensureExtendedUniverse(true);
  await syncYahooEnrichment().catch(() => 0);
  const n = await countTable("LiveStock");
  await logHealAction({
    category: "rebuild",
    routine: "rebuild-universe",
    problem: "universe wiped — needs a fresh fetch",
    action: `Re-fetched the stock universe from scratch (static curated lists + tickertape directory + Yahoo screener incl. NSE-SME + Kite dormant BSE) — ${n.toLocaleString("en-IN")} securities restored with quotes`,
    rowsAffected: n,
    detail: { liveStockRows: n },
  });
  return n;
}

async function stageFunds(): Promise<{ funds: number; navPoints: number }> {
  const { importAmfiMasterList } = await import("@/lib/market-data/mutual-fund-tracker");
  const res = await importAmfiMasterList({ force: true });
  const funds = await countTable("MutualFund");
  const navPoints = await countTable("FundNavPoint");
  if (!res.fetched && (funds === 0 || navPoints === 0)) {
    throw new Error(res.error ?? "AMFI master list could not be fetched");
  }

  const relinkResult = await relinkWatchlistFunds();
  const { relinked, unlinked } = relinkResult;
  if (relinkResult.total > 0) {
    await logHealAction({
      category: "rebuild",
      routine: "rebuild-funds",
      problem: "watchlist fund rows referenced old fund ids",
      action:
        `Re-linked ${relinked} of ${relinkResult.total} starred fund row(s) to the freshly imported fund rows (matched by AMFI code, else exact scheme name)` +
        (unlinked.length ? `; ${unlinked.length} could not be matched (fund no longer in the AMFI master list: ${unlinked.slice(0, 5).join("; ")}${unlinked.length > 5 ? "…" : ""}) — the row is kept and can be re-starred from the fund view` : ""),
      rowsAffected: relinked,
      detail: { relinked, unlinked: unlinked.slice(0, 20) },
    });
  }

  await logHealAction({
    category: "rebuild",
    routine: "rebuild-funds",
    problem: "fund universe wiped — needs a fresh import",
    action: `Re-imported the mutual-fund universe from the AMFI master list: ${res.parsed.toLocaleString("en-IN")} schemes parsed, ${funds.toLocaleString("en-IN")} fund rows + ${navPoints.toLocaleString("en-IN")} NAV points stored — deep holdings sweeps follow on their 20:30 IST schedule (groww-first, all-holdings, verification-gated)`,
    rowsAffected: funds + navPoints,
    detail: { parsed: res.parsed, created: res.created, navPointsRecorded: res.navPointsRecorded, funds, navPoints },
  });
  return { funds, navPoints };
}

async function stageFundamentals(): Promise<{ armed: number }> {
  const { startLiveImport } = await import("@/lib/market-data/live-import");
  const status = await startLiveImport({ force: true, expand: 300 });
  const companies = await countTable("Company");
  await logHealAction({
    category: "rebuild",
    routine: "rebuild-fundamentals",
    problem: "company statements wiped — must re-import under the NEW verification rules",
    action: `Armed the fundamentals re-import (first batch ~300 companies) from screener.in with the NEW verification gate: every quote/mcap field is crosschecked vs Yahoo before it is written, conflicts are rejected (never implemented). The auto-import pilot continues in background batches (~300 per cycle) until 100% of the universe is re-imported; ${companies.toLocaleString("en-IN")} company rows already exist.`,
    rowsAffected: companies,
    detail: { companiesAfterFirstBatch: companies, pilotTotal: status.total },
  });
  return { armed: status.total };
}

async function stageHistory(): Promise<{ pricePoints: number }> {
  const { backfillBenchmark, pickBackfillScope, backfillBatch } = await import("@/lib/market-data/price-backfill");
  const { backfillNavBatch } = await import("@/lib/market-data/mf-nav-backfill");
  const { pickDeepHistoryScope, extendBatch } = await import("@/lib/market-data/deep-history");

  const bench = await backfillBenchmark();
  const scope = await pickBackfillScope(20);
  const batch = scope.length ? await backfillBatch(scope) : { processed: 0, pointsWritten: 0 };
  const nav = await backfillNavBatch(10).catch(() => ({ backfilled: 0, pointsWritten: 0, skipped: 0, errors: 0, scanned: 0, remainingFunds: 0, totalPoints: 0 }));
  const deepTickers = await pickDeepHistoryScope(10).catch(() => [] as string[]);
  const deep = deepTickers.length ? await extendBatch(deepTickers).catch(() => ({ processed: 0, rowsInserted: 0 })) : { processed: 0, rowsInserted: 0 };

  const pricePoints = await countTable("StockPricePoint");
  await logHealAction({
    category: "rebuild",
    routine: "rebuild-history",
    problem: "price/NAV/annual histories wiped — risk, technical and projection engines need real history",
    action: `Started the history backfills with REAL points only (never estimated): benchmark NIFTYBEES first (+${bench.pointsWritten}), ${batch.processed} biggest companies (+${batch.pointsWritten} closes), ${nav.backfilled} fund NAV histories (+${nav.pointsWritten} points, AMFI-crosschecked), ${deep.processed} thin company histories extended (+${deep.rowsInserted} fiscal-year rows). The 10-minute background pilots keep filling the rest automatically.`,
    rowsAffected: bench.pointsWritten + batch.pointsWritten + nav.pointsWritten + deep.rowsInserted,
    detail: { benchmark: bench.pointsWritten, priceBatch: batch.pointsWritten, navPoints: nav.pointsWritten, deepRows: deep.rowsInserted, totalStockPricePoints: pricePoints },
  });
  return { pricePoints };
}

async function stageVerify(): Promise<{ scoreAfter: number }> {
  const { runHealPass } = await import("@/lib/market-data/self-heal-service");
  const res = await runHealPass("post-rebuild");
  await logHealAction({
    category: "rebuild",
    routine: "rebuild-verify",
    problem: "rebuild finished — final health verification",
    action: `Post-rebuild self-heal pass: health score ${res.scoreAfter}/100 (${res.verdictAfter}); ${res.found} gap(s) logged as open problems (fundamentals still importing is EXPECTED mid-rebuild) and every later heal pass keeps repairing them — the 30-minute sweep + the 18:45 daily phase close the remaining gaps automatically.`,
    rowsAffected: res.fixed,
    detail: { scoreAfter: res.scoreAfter, found: res.found, fixed: res.fixed, openAfter: res.openAfter },
  });
  return { scoreAfter: res.scoreAfter };
}

export function rebuildRunning(): boolean {
  return st.running === true;
}

export function startRebuild(opts: { confirm: string }): RebuildStatus {
  if (!isRebuildConfirmValid(opts.confirm)) {
    throw new Error(`Refused: confirm must be exactly "${REBUILD_CONFIRM_WORD}" — a full wipe must never start by accident`);
  }

  if (process.env.CC_TEST_RUNNER === "1" && process.env.CC_TEST_REBUILD_OK !== "1") {
    throw new Error(
      "Refused: a full data rebuild cannot start inside the test runner — this guard exists because a mock failure once wiped the production database from a test. (Set CC_TEST_REBUILD_OK=1 only in the dedicated rebuild test, which also runs against the sandboxed DATABASE_URL.)",
    );
  }
  if (st.running) return st.status ?? freshNeverStatus();

  st.running = true;
  st.status = {
    status: "running",
    stage: "wipe",
    stages: freshStages(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    counts: {},
    confirmWord: REBUILD_CONFIRM_WORD,
  };
  void persist();

  void (async () => {
    try {

      setStage("wipe", "running");
      const { before, after } = await stageWipe();
      if (st.status) st.status.counts = { before, after };
      setStage("wipe", "done", "all fetched tables emptied (no automatic backup — manual backups live in Settings → Data); user rows + change log kept");

      try {
        setStage("universe", "running");
        const n = await stageUniverse();
        setStage("universe", "done", `${n.toLocaleString("en-IN")} securities re-fetched`);

        await markProblemsFixed("rebuild/stageUniverse", "rebuild-stage-recovered");
      } catch (e) {
        setStage("universe", "error", (e as Error).message.slice(0, 200));
        await logProblem({ kind: "fetch-failure", where: "rebuild/stageUniverse", detail: `universe re-fetch failed: ${(e as Error).message}`, severity: "high" });
      }

      try {
        setStage("funds", "running");
        const r = await stageFunds();
        setStage("funds", "done", `${r.funds.toLocaleString("en-IN")} funds + ${r.navPoints.toLocaleString("en-IN")} NAV points from AMFI`);
        await markProblemsFixed("rebuild/stageFunds", "rebuild-stage-recovered");
      } catch (e) {
        setStage("funds", "error", (e as Error).message.slice(0, 200));
        await logProblem({ kind: "fetch-failure", where: "rebuild/stageFunds", detail: `AMFI re-import failed: ${(e as Error).message}`, severity: "high" });
      }

      try {
        setStage("fundamentals", "running");
        await stageFundamentals();
        setStage("fundamentals", "done", "first import batch armed — the auto-import pilot continues in background batches until 100%");
        await markProblemsFixed("rebuild/stageFundamentals", "rebuild-stage-recovered");
      } catch (e) {
        setStage("fundamentals", "error", (e as Error).message.slice(0, 200));
        await logProblem({ kind: "fetch-failure", where: "rebuild/stageFundamentals", detail: `fundamentals re-import failed: ${(e as Error).message}`, severity: "high" });
      }

      try {
        setStage("history", "running");
        await stageHistory();
        setStage("history", "done", "benchmark + company prices + fund NAVs + deep annual history backfills running");
        await markProblemsFixed("rebuild/stageHistory", "rebuild-stage-recovered");
      } catch (e) {
        setStage("history", "error", (e as Error).message.slice(0, 200));
        await logProblem({ kind: "fetch-failure", where: "rebuild/stageHistory", detail: `history backfill failed: ${(e as Error).message}`, severity: "warn" });
      }

      try {
        if (st.status) {
          st.status.status = "done";
          st.status.finishedAt = new Date().toISOString();
        }
        await persist();
        setStage("verify", "running");
        const v = await stageVerify();
        setStage("verify", "done", `health ${v.scoreAfter}/100 — remaining gaps logged + auto-healing`);

        await markProblemsFixed("rebuild/stageVerify", "rebuild-stage-recovered");
      } catch (e) {
        setStage("verify", "error", (e as Error).message.slice(0, 200));
        await logProblem({ kind: "engine-error", where: "rebuild/stageVerify", detail: `post-rebuild heal pass failed: ${(e as Error).message}`, severity: "warn" });
      }
      if (st.status) {
        st.status.status = "done";
        st.status.finishedAt = st.status.finishedAt ?? new Date().toISOString();
        st.status.counts = { ...(st.status.counts ?? {}), final: await snapshotCounts() };
      }
      await persist();

      await markProblemsFixed("rebuild/startRebuild", "rebuild-stage-recovered");
      await logHealAction({
        category: "rebuild",
        routine: "rebuild-complete",
        problem: "rebuild requested",
        action: `FULL DATA REBUILD finished: every fetched row deleted and re-fetched under the current verification rules (no automatic backup — manual backups live in Settings → Data; no deep research triggered). The auto engines (import pilot, sweeps, backfills, heal passes) keep filling until coverage is 100%.`,
        outcome: "ok",
      });
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      if (st.status) {
        st.status.status = "error";
        st.status.error = msg;
        st.status.finishedAt = new Date().toISOString();
      }
      await persist();
      await logProblem({ kind: "engine-error", where: "rebuild/startRebuild", detail: `rebuild aborted: ${msg}`, severity: "high" });
      await logHealAction({
        category: "rebuild",
        routine: "rebuild-aborted",
        problem: "a stage failed critically",
        action: `Rebuild aborted at stage "${st.status?.stage ?? "unknown"}": ${msg}. No automatic backup exists (v4.13 owner rule — backups are manual via Settings → BACKUP DATABASE; take one BEFORE a rebuild); the app keeps running with whatever data the stages completed, and running REBUILD ALL DATA again restarts the process.`,
        outcome: "error",
      });
    } finally {
      st.running = false;
    }
  })();

  return st.status;
}

export async function getRebuildStatus(): Promise<RebuildStatus> {

  if (st.status) {
    return st.status;
  }

  try {
    const row = await db.appSetting.findUnique({ where: { key: STATUS_KEY } });
    if (row) {
      const parsed = JSON.parse(row.value) as RebuildStatus & { updatedAt?: number };
      const processStartMs = Date.now() - Math.round(process.uptime() * 1000) - 60_000;
      if (parsed.status === "running" && ((parsed.updatedAt ?? 0) < Date.now() - HEARTBEAT_STALE_MS || (parsed.updatedAt ?? 0) < processStartMs)) {
        parsed.status = "interrupted";

        try {
          await db.appSetting.update({
            where: { key: STATUS_KEY },
            data: { value: JSON.stringify({ ...parsed, updatedAt: Date.now() }) },
          });
        } catch {
        }
        if (!st.interruptedLogged) {
          st.interruptedLogged = true;
          await logProblem({
            kind: "engine-error",
            where: "rebuild/getRebuildStatus",
            detail: "A rebuild was interrupted by a server restart — the background engines keep filling; run REBUILD ALL DATA again if you want a clean restart of the process.",
            severity: "warn",
          });
          try {
            const { markProblemsFixed } = await import("@/lib/market-data/problem-log");
            await markProblemsFixed("rebuild/getRebuildStatus", "rebuild-interrupted-persisted");
          } catch {
          }
        }
      }
      return parsed;
    }
  } catch {
  }
  return freshNeverStatus();
}

export const REBUILD_NOTE =
  "Deletes EVERY fetched market row and re-fetches it fresh under the current verification rules " +
  "(conflicting data rejected, never written). NO automatic backup is taken — backups are manual (Settings → Data → BACKUP DATABASE), so take one first if you want a safety copy. " +
  "AI deep research is NOT triggered by the rebuild (it runs only from your own triggers). " +
  "Your watchlist, portfolios, holdings, theses and settings are kept.";
