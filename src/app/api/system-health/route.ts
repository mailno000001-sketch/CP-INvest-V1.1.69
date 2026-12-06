import { NextResponse } from "next/server";
import { statSync } from "node:fs";
import { db } from "@/lib/db";
import { getVerificationStats } from "@/lib/market-data/verification-service";
import { httpCircuitSnapshot } from "@/lib/market-data/http";
import { runtimeDbPath } from "@/lib/paths";
import { listBackups } from "@/lib/backup-service";

export const dynamic = "force-dynamic";

export type SourceHealthStatus = "HEALTHY" | "RECOVERED" | "WARNING" | "FAILED" | "STALE" | "UNVERIFIED" | "FALLBACK";

export interface SourceHealthRow {
  sourceId: string;
  entityKind: string;
  entities: number;
  completeEntities: number;
  failingFlags: number;
  evictions: number;
  lastServedAt: string | null;
  lastFailedAt: string | null;
  status: SourceHealthStatus;
  note: string | null;
}

function classifySource(r: {
  entities: number;
  failingFlags: number;
  evictions: number;
  lastServedAt: Date | null;
  lastFailedAt: Date | null;
  now: Date;
}): SourceHealthStatus {
  if (r.entities === 0) return "UNVERIFIED";
  const servedMs = r.lastServedAt?.getTime() ?? 0;
  const failedMs = r.lastFailedAt?.getTime() ?? 0;
  const dayMs = 24 * 3600 * 1000;

  if (failedMs > servedMs && r.now.getTime() - failedMs < 2 * dayMs) return "FAILED";

  if (r.failingFlags > 0 && servedMs > failedMs) return "RECOVERED";

  if (r.failingFlags > 0) return "WARNING";

  if (servedMs > 0 && r.now.getTime() - servedMs > 14 * dayMs) return "STALE";
  return "HEALTHY";
}

export async function GET() {
  try {
    const now = new Date();

    const flagGroups = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { _all: true },
      _sum: { failCount: true, evictions: true },
      _max: { lastServedAt: true, lastFailedAt: true },
      _min: { lastServedAt: true },
    });
    const completeCounts = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { complete: true },
      where: { complete: true },
    });
    const completeMap = new Map(completeCounts.map((c) => [`${c.sourceId}|${c.entityKind}`, c._count.complete]));
    const failingCounts = await db.dataSourceFlag.groupBy({
      by: ["sourceId", "entityKind"],
      _count: { _all: true },
      where: { failCount: { gt: 0 } },
    });
    const failingMap = new Map(failingCounts.map((c) => [`${c.sourceId}|${c.entityKind}`, c._count._all]));

    const sources: SourceHealthRow[] = flagGroups
      .map((g) => {
        const key = `${g.sourceId}|${g.entityKind}`;
        const failingFlags = failingMap.get(key) ?? 0;
        const lastServedAt = g._max.lastServedAt ?? null;
        const lastFailedAt = g._max.lastFailedAt ?? null;
        return {
          sourceId: g.sourceId,
          entityKind: g.entityKind,
          entities: g._count._all,
          completeEntities: completeMap.get(key) ?? 0,
          failingFlags,
          evictions: g._sum.evictions ?? 0,
          lastServedAt: lastServedAt ? lastServedAt.toISOString() : null,
          lastFailedAt: lastFailedAt ? lastFailedAt.toISOString() : null,
          status: classifySource({ entities: g._count._all, failingFlags, evictions: g._sum.evictions ?? 0, lastServedAt, lastFailedAt, now }),
          note: null,
        };
      })
      .sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.entityKind.localeCompare(b.entityKind));

    const dayMs = 24 * 3600 * 1000;
    for (const s of sources) {
      if (s.status !== "FAILED") continue;
      const covered = sources.some(
        (t) =>
          t !== s &&
          t.entityKind === s.entityKind &&
          t.entities > 0 &&
          t.lastServedAt != null &&
          new Date(t.lastServedAt).getTime() > now.getTime() - 7 * dayMs &&
          (t.lastFailedAt == null || new Date(t.lastServedAt).getTime() > new Date(t.lastFailedAt).getTime()),
      );
      if (covered) {
        s.status = "FALLBACK";
        s.note =
          "this site is blocked or down right now — another live source has served the same dataset within the last 7 days, so the pipeline is covered; this leg retries automatically (its failures are still recorded)";
      }
    }

    const verification = await getVerificationStats().catch(() => null);

    const [problems, healLog] = await Promise.all([
      db.problemLog.findMany({ orderBy: [{ status: "asc" }, { updatedAt: "desc" }], take: 25 }).catch(() => []),
      db.healAction.findMany({ orderBy: { createdAt: "desc" }, take: 12 }).catch(() => []),
    ]);

    const researchStatus = await db.company
      .count()
      .then(async (engineBase) => {
        const ledgerCount = await db.researchResult.count().catch(() => 0);
        const deepCount = await db.researchResult.count({ where: { depth: "deep" } }).catch(() => 0);
        return { engineBase, ledgerCount, deepCount };
      })
      .catch(() => ({ engineBase: 0, ledgerCount: 0, deepCount: 0 }));
    const lastAnnouncement = await db.announcement.findFirst({ orderBy: { occurredAt: "desc" }, select: { dateKey: true } }).catch(() => null);
    const lastGoalSnapshot = await db.goalSnapshot.findFirst({ orderBy: { asOfKey: "desc" }, select: { asOfKey: true } }).catch(() => null);
    const lastPrediction = await db.predictionSnapshot.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }).catch(() => null);

    const [dbHealth, duplicates, coverage, rateLimits] = await Promise.all([

      (async () => {
        let dbFileBytes: number | null = null;
        try {
          const dbPath = runtimeDbPath();
          dbFileBytes = dbPath ? statSync(dbPath).size : null;
        } catch {
          dbFileBytes = null;
        }
        const tableCounts = await Promise.all([
          db.company.count(),
          db.holding.count(),
          db.researchResult.count(),
          db.stockPricePoint.count(),
          db.mutualFund.count(),
          db.fundNavPoint.count(),
          db.signalRecord.count(),
          db.predictionSnapshot.count(),
          db.goalSnapshot.count(),
          db.problemLog.count(),
          db.announcement.count(),
          db.corporateActionRow.count(),
        ])
          .then((n) => [
            { table: "Company", rows: n[0] },
            { table: "Holding", rows: n[1] },
            { table: "ResearchResult", rows: n[2] },
            { table: "StockPricePoint", rows: n[3] },
            { table: "MutualFund", rows: n[4] },
            { table: "FundNavPoint", rows: n[5] },
            { table: "SignalRecord", rows: n[6] },
            { table: "PredictionSnapshot", rows: n[7] },
            { table: "GoalSnapshot", rows: n[8] },
            { table: "ProblemLog", rows: n[9] },
            { table: "Announcement", rows: n[10] },
            { table: "CorporateActionRow", rows: n[11] },
          ])
          .catch(() => null);
        let lastBackupAt: string | null = null;
        try {
          lastBackupAt = (await listBackups()).lastBackupAt;
        } catch {
          lastBackupAt = null;
        }
        return { dbFileBytes, tableCounts, lastBackupAt };
      })(),

      (async () => {
        try {
          const [companiesByTicker, fundsByAmfiCode, pricePointDuplicates, goalSnapshotDuplicates] = await Promise.all([
            db.company.groupBy({ by: ["ticker"], _count: { _all: true }, having: { ticker: { _count: { gt: 1 } } } }).then((g) => g.length),
            db.mutualFund.groupBy({ by: ["amfiCode"], where: { amfiCode: { not: null } }, _count: { _all: true }, having: { amfiCode: { _count: { gt: 1 } } } }).then((g) => g.length),
            db.stockPricePoint.groupBy({ by: ["ticker", "dateKey"], _count: { _all: true }, having: { ticker: { _count: { gt: 1 } } } }).then((g) => g.length),
            db.goalSnapshot.groupBy({ by: ["asOfKey"], _count: { _all: true }, having: { asOfKey: { _count: { gt: 1 } } } }).then((g) => g.length),
          ]);
          return {
            companiesByTicker,
            fundsByAmfiCode,
            pricePointDuplicates,
            goalSnapshotDuplicates,
            note: "Counts of duplicate-key groups. Unique constraints should hold these at 0 — anything above 0 is a real integrity finding, listed exactly.",
          };
        } catch {
          return null;
        }
      })(),

      (async () => {
        try {
          const [stockPricePoints, goalSnapshots, fundNavPoints, researchResults, signalRecords, predictionSnapshots] =
            await Promise.all([
              db.stockPricePoint
                .aggregate({ _count: { _all: true }, _min: { dateKey: true }, _max: { dateKey: true } })
                .then((a) => ({ count: a._count._all, firstDateKey: a._min.dateKey ?? null, lastDateKey: a._max.dateKey ?? null }))
                .catch(() => null),
              db.goalSnapshot
                .aggregate({ _count: { _all: true }, _min: { asOfKey: true }, _max: { asOfKey: true } })
                .then((a) => ({ count: a._count._all, firstDateKey: a._min.asOfKey ?? null, lastDateKey: a._max.asOfKey ?? null }))
                .catch(() => null),
              db.fundNavPoint
                .aggregate({ _count: { _all: true }, _min: { dateKey: true }, _max: { dateKey: true } })
                .then((a) => ({ count: a._count._all, firstDateKey: a._min.dateKey ?? null, lastDateKey: a._max.dateKey ?? null }))
                .catch(() => null),

              db.researchResult
                .aggregate({ _count: { _all: true }, _min: { lastCheckedAt: true }, _max: { lastCheckedAt: true } })
                .then((a) => ({ count: a._count._all, firstAsOf: a._min.lastCheckedAt?.toISOString() ?? null, lastAsOf: a._max.lastCheckedAt?.toISOString() ?? null }))
                .catch(() => null),
              db.signalRecord
                .aggregate({ _count: { _all: true }, _min: { generatedAtKey: true }, _max: { generatedAtKey: true } })
                .then((a) => ({ count: a._count._all, firstAt: a._min.generatedAtKey ?? null, lastAt: a._max.generatedAtKey ?? null }))
                .catch(() => null),
              db.predictionSnapshot
                .aggregate({ _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } })
                .then((a) => ({ count: a._count._all, firstAt: a._min.createdAt?.toISOString() ?? null, lastAt: a._max.createdAt?.toISOString() ?? null }))
                .catch(() => null),
            ]);
          return { stockPricePoints, goalSnapshots, fundNavPoints, researchResults, signalRecords, predictionSnapshots };
        } catch {
          return null;
        }
      })(),

      (async () => {
        try {

          const where = {
            OR: [
              { kind: { contains: "rate" } },
              { kind: { contains: "429" } },
              { kind: { contains: "throttl" } },
              { detail: { contains: "rate" } },
              { detail: { contains: "429" } },
              { detail: { contains: "throttl" } },
            ],
          };
          const [count, rows] = await Promise.all([
            db.problemLog.count({ where }),
            db.problemLog.findMany({ where, orderBy: { createdAt: "desc" }, take: 5 }),
          ]);
          return {
            count,
            recent: rows.map((r) => ({
              when: r.createdAt.toISOString(),

              detail: r.detail ?? `${r.kind} · ${r.where}`,
            })),
          };
        } catch {
          return null;
        }
      })(),
    ]);

    const syncJobs: Array<{ when: string; action: string; note: string }> | null = null;

    const openProblems = problems.filter((p) => p.status === "open").length;
    const failedSources = sources.filter((s) => s.status === "FAILED").length;
    const fallbackSources = sources.filter((s) => s.status === "FALLBACK").length;

    const overall: { label: string; note: string } =
      failedSources > 0
        ? { label: "FAILED", note: `${failedSources} source(s) failing right now — see the table below.` }
        : fallbackSources > 0
          ? { label: "WARNING", note: `${fallbackSources} blocked fallback leg(s) — covered by other live sources (see FALLBACK rows below); no primary pipeline is failing.` }
          : openProblems > 0
            ? { label: "WARNING", note: `${openProblems} open problem(s) in the self-heal log.` }
            : sources.length === 0
              ? { label: "UNVERIFIED", note: "No source has served data yet — run a fetch and every source is verified here." }
              : { label: "HEALTHY", note: "No failing sources, no open problems — every claim below is backed by a stored row." };

    return NextResponse.json({
      asOf: now.toISOString(),
      overall,
      sources,
      verification,
      problems: problems.map((p) => ({
        kind: p.kind,
        where: p.where,
        detail: p.detail,
        severity: p.severity,
        status: p.status,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt?.toISOString() ?? null,
      })),
      healLog: healLog.map((h) => ({
        category: h.category,
        routine: h.routine,
        action: h.action,
        rowsAffected: h.rowsAffected,
        outcome: h.outcome,
        createdAt: h.createdAt.toISOString(),
      })),
      schedulers: {
        engineBase: researchStatus.engineBase,
        researchLedger: researchStatus.ledgerCount,
        researchDeep: researchStatus.deepCount,
        lastAnnouncementDateKey: lastAnnouncement?.dateKey ?? null,
        lastGoalSnapshotKey: lastGoalSnapshot?.asOfKey ?? null,
        lastPredictionAt: lastPrediction ? lastPrediction.createdAt.toISOString() : null,
      },
      dbHealth,
      duplicates,
      coverage,
      rateLimits,
      syncJobs,
      httpCircuits: httpCircuitSnapshot(),
    });
  } catch (error) {
    console.error("system-health error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the system health read" }, { status: 500 });
  }
}
