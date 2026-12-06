import { db } from "@/lib/db";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { isoWeekKey, driftSummary, type DriftSummary } from "@/lib/engine/peer-benchmark-history";
import { benchmarkWholeUniverse, compactMetricsJson } from "@/lib/market-data/sector-benchmark-compute";

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const WEEKLY_DUE_MINUTES = 20 * 60;

const WRITE_CHUNK = 500;

export const HISTORY_READ_CAP = 104;
const COMPLETED_WEEK_SETTING = "peerBenchmarkHistory.completedWeek";

export interface WeeklyPassReport {
  weekKey: string;
  companiesConsidered: number;
  sectorsBenchmarked: number;
  snapshotsWritten: number;
  snapshotsSkippedExisting: number;
  measurableThisWeek: number;
  reason: string;
  ranAt: string;
}

interface HistoryServiceState {
  running: boolean;
  inFlight: Promise<WeeklyPassReport> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __peerBenchmarkHistory?: HistoryServiceState };
const state: HistoryServiceState = (g.__peerBenchmarkHistory ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function istMinutesSinceWeekStart(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = (ist.getUTCDay() + 6) % 7 + 1;
  return (isoWeekday - 1) * 1440 + ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isWeeklySnapshotDue(now: Date = new Date()): boolean {
  return istMinutesSinceWeekStart(now) >= WEEKLY_DUE_MINUTES;
}

export async function getCompletedWeek(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: COMPLETED_WEEK_SETTING } });
  return row?.value ?? null;
}

async function setCompletedWeek(weekKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: COMPLETED_WEEK_SETTING },
    create: { key: COMPLETED_WEEK_SETTING, value: weekKey },
    update: { value: weekKey },
  });
}

export function runWeeklySnapshotPass(reason: "scheduled" | "boot" | "manual" = "scheduled"): Promise<WeeklyPassReport> {
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<WeeklyPassReport> => {
    try {
      const weekKey = isoWeekKey(new Date());
      const ranAt = new Date().toISOString();

      const existing = await db.peerBenchmarkSnapshot.findMany({
        where: { weekKey },
        select: { companyId: true },
      });
      const done = new Set(existing.map((r) => r.companyId));

      const { rows, sectorsBenchmarked, companiesConsidered } = await benchmarkWholeUniverse();
      const measurable = rows.filter((r) => r.result.overallPercentile != null);
      const toWrite = measurable.filter((r) => !done.has(r.companyId));

      let written = 0;
      for (let i = 0; i < toWrite.length; i += WRITE_CHUNK) {
        const chunk = toWrite.slice(i, i + WRITE_CHUNK).map((r) => ({
          companyId: r.companyId,
          ticker: r.ticker,
          sector: r.sector,
          weekKey,
          overallPercentile: r.result.overallPercentile as number,
          metricsJson: compactMetricsJson(r.result),
          peerCount: r.peerCount,
        }));
        if (chunk.length) {
          await db.peerBenchmarkSnapshot.createMany({ data: chunk });
          written += chunk.length;
        }
      }

      if (companiesConsidered > 0) await setCompletedWeek(weekKey);

      const report: WeeklyPassReport = {
        weekKey,
        companiesConsidered,
        sectorsBenchmarked,
        snapshotsWritten: written,
        snapshotsSkippedExisting: measurable.length - toWrite.length,
        measurableThisWeek: measurable.length,
        reason,
        ranAt,
      };
      console.log(
        `[peer-benchmark-history] weekly snapshot pass (${reason}): week ${weekKey} — ${written} new snapshots · ${report.snapshotsSkippedExisting} already stored · ${measurable.length}/${companiesConsidered} measurable · ${sectorsBenchmarked} sectors`,
      );
      return report;
    } catch (err: unknown) {
      console.error("[peer-benchmark-history] weekly snapshot pass failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

export async function peerBenchmarkSchedTick(): Promise<void> {
  try {

    if (!(await autoFetchEnabled())) {
      state.nextRunAt = Date.now() + SCHED_TICK_MS;
      return;
    }

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.peerBenchmark);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("peer-benchmark weekly history", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const weekKey = isoWeekKey(new Date());
    const completed = await getCompletedWeek();
    if (completed !== weekKey && isWeeklySnapshotDue()) {
      await runWeeklySnapshotPass("scheduled");
    }
  } catch (err: unknown) {
    console.error("[peer-benchmark-history] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void peerBenchmarkSchedTick(), delayMs);
  state.timerArmed = true;
}

export function ensurePeerBenchmarkHistoryScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[peer-benchmark-history] weekly snapshot scheduler armed (Monday 20:00 IST + catch-up heartbeats every 30 min · ${SCHED_TICK_MS / 60_000} min)`,
  );
  setTimeout(() => void peerBenchmarkSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}

export function isWeeklySnapshotPassRunning(): boolean {
  return state.running;
}

export interface PeerBenchmarkHistoryPayload {
  status: "ok" | "not-found" | "no-history";
  ticker: string;
  weeksStored: number;
  firstWeek: string | null;
  latestWeek: string | null;
  latestPeerCount: number | null;
  sector: string | null;
  drift: DriftSummary;
}

export async function getPeerBenchmarkHistory(
  ticker: string,
): Promise<PeerBenchmarkHistoryPayload> {
  const rows = await db.peerBenchmarkSnapshot.findMany({
    where: { ticker },
    orderBy: { weekKey: "desc" },
    take: HISTORY_READ_CAP,
  });
  const ascending = [...rows].reverse();
  if (!ascending.length) {
    return {
      status: "no-history",
      ticker,
      weeksStored: 0,
      firstWeek: null,
      latestWeek: null,
      latestPeerCount: null,
      sector: null,
      drift: driftSummary([]),
    };
  }
  const latest = ascending[ascending.length - 1];
  return {
    status: "ok",
    ticker,
    weeksStored: ascending.length,
    firstWeek: ascending[0].weekKey,
    latestWeek: latest.weekKey,
    latestPeerCount: latest.peerCount,
    sector: latest.sector,
    drift: driftSummary(
      ascending.map((r) => ({
        weekKey: r.weekKey,
        overallPercentile: r.overallPercentile,
        metricsJson: r.metricsJson,
      })),
    ),
  };
}
