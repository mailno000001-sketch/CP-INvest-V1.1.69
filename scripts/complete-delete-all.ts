import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const DATA_DELETE_STATUS_KEY = "dataDeleteStatus";
const DATA_WIPED_AT_KEY = "dataWipedAt";

async function countTable(name: string): Promise<number> {
  try {
    const r = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT COUNT(*) AS n FROM "${name}"`);
    return Number(r[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

const SNAPSHOT_TABLES = [
  "LiveStock", "Company", "FinancialYear", "ResearchResult", "DeepResearchRow",
  "MutualFund", "FundNavPoint", "FundHolding", "StockPricePoint", "ScoreSnapshotRow",
  "Announcement", "OrderWin", "CorporateActionRow", "IpoEvent",

  "ScoreChangelog",

  "AnalystEstimateSnapshot", "QuarterlyEstimateRow", "QuarterlyResult", "QuarterlyBalanceSheetRow",
  "ShareholdingSnapshot", "MarketIndicatorPoint", "MarketFlowDay", "MarketBreadthRow",
  "SectorIndexPoint", "SectorValuationYear", "BenchmarkRow", "DividendEvent", "MfDividendEvent",
  "EarningsDate", "ConcallTranscript", "LenderMetricSnapshot", "CreditRatingSnapshot", "RatingActionRow",
  "FdaApprovalRow", "FdaRecallRow", "RegulatorDataPoint", "SebiOrderRow", "LegalProceedingRow",
  "CapexProject", "SubsidiaryFinancial", "SegmentResult", "IndexMembershipRow", "IndexRebalanceEvent",
  "BulkBlockDeal", "ParticipantOiRow", "ShortInterestRow", "FpiSectorFlowDay", "GoogleTrendRow",
  "FnoBanRow", "FoBhavcopyRow", "SlbBhavcopyRow", "BseBhavcopyRow", "BseDeliveryRow",
  "DeliveryStatRow", "BhavcopyArchiveRow", "TradingHoliday", "SurveillanceFlag", "SurveillanceFlagHistory",
  "PITUniverseRow", "PredictionSnapshot", "PeerBenchmarkSnapshot", "SentimentSnapshot",
  "FundStyleSnapshot", "FundUniverseChange", "FundManagerEvent", "FundHoldingsCheck",
  "MonteCarloOutcome", "FundScenarioOutcome", "PortfolioOutcomeSnapshot", "WeightLearnLog",
  "SignalRecord", "SignalOutcome", "BrainCallRow", "DailyDigest", "ImprovementSuggestion",
];

async function main(): Promise<void> {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const ROOT = path.resolve(import.meta.dir, "..");
  const url = process.env.DATABASE_URL ?? "file:../db/custom.db";
  const raw = url.startsWith("file:") ? url.slice(5) : url;
  let rel = raw.split("?")[0];
  if (rel.startsWith("./")) rel = rel.slice(2);
  const dbFile = path.resolve(ROOT, "prisma", rel);
  const dbBytesBefore = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : null;
  console.log(`[cleanup] database file: ${dbFile} (${dbBytesBefore ? (dbBytesBefore / 1024 / 1024).toFixed(1) : "?"} MB)`);

  const before: Record<string, number> = {};
  for (const t of SNAPSHOT_TABLES) before[t] = await countTable(t);
  console.log("[cleanup] before:", JSON.stringify(before));

  const holdingCompanyIds = new Set((await db.holding.findMany({ select: { companyId: true } })).map((h) => h.companyId));
  const allCompanyIds = (await db.company.findMany({ select: { id: true } })).map((c) => c.id);
  const protectedIds = allCompanyIds.filter((id) => holdingCompanyIds.has(id));
  console.log(`[cleanup] companies: ${allCompanyIds.length} total · ${protectedIds.length} protected (holding-referenced)`);

  await db.financialYear.deleteMany({});
  await db.companyOrder.deleteMany({});
  await db.orderBookYear.deleteMany({});
  await db.liveStock.deleteMany({});
  await db.researchResult.deleteMany({});
  await db.researchDay.deleteMany({});
  await db.deepResearchRow.deleteMany({});
  await db.mutualFund.deleteMany({});
  await db.fundNavPoint.deleteMany({});
  await db.fundHolding.deleteMany({});
  await db.fundProjection.deleteMany({});
  await db.stockPricePoint.deleteMany({});
  await db.scoreSnapshotRow.deleteMany({});

  await db.scoreChangelog.deleteMany({});
  await db.announcement.deleteMany({});
  await db.orderWin.deleteMany({});
  await db.sastTrade.deleteMany({});
  await db.corporateActionRow.deleteMany({});
  await db.ipoEvent.deleteMany({});
  await db.alertEvent.deleteMany({});
  await db.dataSourceFlag.deleteMany({});
  await db.verificationLog.deleteMany({});
  await db.problemLog.deleteMany({});

  await db.signalOutcome.deleteMany({});
  await db.signalRecord.deleteMany({});
  await db.monteCarloOutcome.deleteMany({});
  await db.fundScenarioOutcome.deleteMany({});
  await db.portfolioOutcomeSnapshot.deleteMany({});
  await db.weightLearnLog.deleteMany({});
  await db.predictionSnapshot.deleteMany({});
  await db.peerBenchmarkSnapshot.deleteMany({});
  await db.sentimentSnapshot.deleteMany({});
  await db.brainCallRow.deleteMany({});
  await db.dailyDigest.deleteMany({});
  await db.improvementSuggestion.deleteMany({});
  await db.pITUniverseRow.deleteMany({});
  await db.analystEstimateSnapshot.deleteMany({});
  await db.quarterlyEstimateRow.deleteMany({});
  await db.quarterlyResult.deleteMany({});
  await db.quarterlyBalanceSheetRow.deleteMany({});
  await db.shareholdingSnapshot.deleteMany({});
  await db.marketIndicatorPoint.deleteMany({});
  await db.marketFlowDay.deleteMany({});
  await db.marketBreadthRow.deleteMany({});
  await db.sectorIndexPoint.deleteMany({});
  await db.sectorValuationYear.deleteMany({});
  await db.benchmarkRow.deleteMany({});
  await db.dividendEvent.deleteMany({});
  await db.mfDividendEvent.deleteMany({});
  await db.earningsDate.deleteMany({});
  await db.concallTranscript.deleteMany({});
  await db.lenderMetricSnapshot.deleteMany({});
  await db.creditRatingSnapshot.deleteMany({});
  await db.ratingActionRow.deleteMany({});
  await db.fdaApprovalRow.deleteMany({});
  await db.fdaRecallRow.deleteMany({});
  await db.regulatorDataPoint.deleteMany({});
  await db.sebiOrderRow.deleteMany({});
  await db.legalProceedingRow.deleteMany({});
  await db.capexProject.deleteMany({});
  await db.subsidiaryFinancial.deleteMany({});
  await db.segmentResult.deleteMany({});
  await db.indexMembershipRow.deleteMany({});
  await db.indexRebalanceEvent.deleteMany({});
  await db.bulkBlockDeal.deleteMany({});
  await db.participantOiRow.deleteMany({});
  await db.shortInterestRow.deleteMany({});
  await db.fpiSectorFlowDay.deleteMany({});
  await db.googleTrendRow.deleteMany({});
  await db.fnoBanRow.deleteMany({});
  await db.foBhavcopyRow.deleteMany({});
  await db.slbBhavcopyRow.deleteMany({});
  await db.bseBhavcopyRow.deleteMany({});
  await db.bseDeliveryRow.deleteMany({});
  await db.deliveryStatRow.deleteMany({});
  await db.bhavcopyArchiveRow.deleteMany({});
  await db.tradingHoliday.deleteMany({});
  await db.surveillanceFlag.deleteMany({});
  await db.surveillanceFlagHistory.deleteMany({});
  await db.fundStyleSnapshot.deleteMany({});
  await db.fundUniverseChange.deleteMany({});
  await db.fundManagerEvent.deleteMany({});
  await db.fundHoldingsCheck.deleteMany({});
  if (protectedIds.length === 0) {
    await db.company.deleteMany({});
  } else {
    await db.company.deleteMany({ where: { id: { notIn: protectedIds } } });
  }
  console.log("[cleanup] wipe committed");

  await db.appSetting.upsert({
    where: { key: "autoFetchEnabled" },
    update: { value: "false" },
    create: { key: "autoFetchEnabled", value: "false" },
  });
  await db.appSetting.upsert({
    where: { key: DATA_WIPED_AT_KEY },
    update: { value: new Date().toISOString() },
    create: { key: DATA_WIPED_AT_KEY, value: new Date().toISOString() },
  });
  console.log("[cleanup] auto-fetch OFF + boot-warmup gate SET");

  try {
    await db.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch (e) {
    console.warn("[cleanup] checkpoint:", (e as Error).message);
  }
  try {
    await db.$queryRawUnsafe("PRAGMA cache_size=-8000");
  } catch {

  }
  let vacuum: "done" | "failed" = "failed";
  let vacuumError: string | null = null;
  try {
    await db.$queryRawUnsafe("VACUUM");
    vacuum = "done";
  } catch (e) {
    vacuumError = (e as Error).message.slice(0, 200);
    console.warn("[cleanup] VACUUM failed:", vacuumError);
  }
  const dbBytesAfter = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : null;
  const afterMb = dbBytesAfter != null ? (dbBytesAfter / 1024 / 1024).toFixed(2) : "?";
  console.log(`[cleanup] vacuum ${vacuum} · file now ${afterMb} MB`);

  const after: Record<string, number> = {};
  for (const t of SNAPSHOT_TABLES) after[t] = await countTable(t);
  const status = {
    status: "done",
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    error: null,
    before,
    after,
    dbBytesBefore: dbBytesBefore ?? undefined,
    dbBytesAfter: dbBytesAfter ?? undefined,
    freedBytes: dbBytesBefore != null && dbBytesAfter != null ? Math.max(0, dbBytesBefore - dbBytesAfter) : undefined,
    vacuum,
    vacuumError,
    autoFetchOff: true,
    updatedAt: Date.now(),
  };
  await db.appSetting.upsert({
    where: { key: DATA_DELETE_STATUS_KEY },
    update: { value: JSON.stringify(status) },
    create: { key: DATA_DELETE_STATUS_KEY, value: JSON.stringify(status) },
  });
  console.log("[cleanup] after:", JSON.stringify(after));
  const freedMb = status.freedBytes != null ? (status.freedBytes / 1024 / 1024).toFixed(1) : "?";
  console.log(`[cleanup] DONE — freed ${freedMb} MB`);
}

main()
  .catch((e) => {
    console.error("[cleanup] FAILED:", e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
