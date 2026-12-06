import { db } from "@/lib/db";
import { withSqliteBusyRetry } from "@/lib/sqlite-busy-retry";
import { fetchMfapiNavHistory } from "./mfapi";
import { numbersAgree } from "@/lib/engine/data-verification";
import { logVerification } from "./verification-service";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";

export const NAV_TARGET_POINTS = 2_500;

export const NAV_LAZY_MIN = 30;

const CHUNK = 400;

export interface NavBackfillResult {
  fundId: string;
  fetched: number;
  written: number;
  skipped: boolean;
  reason?: string;

  verified: number;

  conflicts: number;
}

export async function backfillFundNavHistory(fund: { id: string; amfiCode: string | null }): Promise<NavBackfillResult> {
  const empty = (reason: string): NavBackfillResult => ({ fundId: fund.id, fetched: 0, written: 0, skipped: true, reason, verified: 0, conflicts: 0 });
  if (fund.amfiCode == null || !/^\d+$/.test(String(fund.amfiCode))) {
    return empty("no AMFI scheme code — MFAPI cannot serve this fund");
  }
  const existing = await db.fundNavPoint.count({ where: { fundId: fund.id } });
  if (existing >= NAV_TARGET_POINTS) {
    return { fundId: fund.id, fetched: 0, written: 0, skipped: true, reason: `history already deep (${existing} points)`, verified: 0, conflicts: 0 };
  }
  const pointsAll = await fetchMfapiNavHistory(String(fund.amfiCode));
  if (pointsAll.length === 0) {
    return empty("MFAPI returned no usable history (kept tracked points)");
  }
  const { historyCapDateKey } = await import("./history-cap");
  const capKey = historyCapDateKey();
  const points = pointsAll.filter((p) => p.dateKey >= capKey);
  if (points.length === 0) {
    return empty(`MFAPI history is entirely older than the rolling 12-year window (${pointsAll.length} point(s) skipped — never fetched into storage)`);
  }

  const existingRows = await db.fundNavPoint.findMany({ where: { fundId: fund.id }, select: { dateKey: true, nav: true } });
  const existingKeys = new Set(existingRows.map((p) => p.dateKey));
  const existingNavByKey = new Map(existingRows.map((p) => [p.dateKey, p.nav]));

  let verified = 0;
  let conflicts = 0;
  for (const p of points) {
    const stored = existingNavByKey.get(p.dateKey);
    if (stored == null) continue;
    if (numbersAgree(stored, p.nav, 0.5)) {
      verified++;
    } else {
      conflicts++;
      void logVerification({
        entityKind: "mf-nav",
        entityKey: `${fund.id}|${p.dateKey}`,
        field: "nav",
        verdict: "REJECTED",
        reason: `AMFI-tracked NAV ${stored} vs MFAPI NAV ${p.nav} disagree beyond 0.5% — the stored value was KEPT (conflicting value not implemented)`,
        values: { stored, mfapi: p.nav },
      });
    }
  }

  const freshInput = points.filter((p) => !existingKeys.has(p.dateKey));
  const freshByKey = new Map<string, typeof freshInput[number]>();
  for (const p of freshInput) freshByKey.set(p.dateKey, p);
  const fresh = [...freshByKey.values()];
  let written = 0;
  for (let i = 0; i < fresh.length; i += CHUNK) {
    const batch = fresh.slice(i, i + CHUNK).map((p) => ({ fundId: fund.id, dateKey: p.dateKey, nav: p.nav, source: "mfapi" }));

    const res = await withSqliteBusyRetry(() => db.fundNavPoint.createMany({ data: batch })).catch(() => null);
    if (res == null && batch.length > 1) {

      for (const row of batch) {
        const one = await db.fundNavPoint.create({ data: row }).catch(() => null);
        if (one) written++;
      }
    } else {
      written += res?.count ?? 0;
    }
  }
  return { fundId: fund.id, fetched: points.length, written, skipped: false, verified, conflicts };
}

export interface NavBackfillBatchResult {
  scanned: number;
  backfilled: number;
  skipped: number;
  pointsWritten: number;
  errors: number;
  remainingFunds: number;
  totalPoints: number;
}

export async function backfillNavBatch(limit = 500): Promise<NavBackfillBatchResult> {
  const shallow = await db.$queryRawUnsafe<Array<{ id: string; amfiCode: string | null }>>(
    `SELECT id, amfiCode FROM MutualFund WHERE amfiCode IS NOT NULL AND ${NAV_TARGET_POINTS} > (
       SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id
     ) ORDER BY (CASE WHEN EXISTS (
         SELECT 1 FROM WatchlistItem w WHERE w.ticker = MutualFund.id AND w.kind = 'FUND'
       ) THEN 0 ELSE 1 END) ASC, (SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id) ASC LIMIT ?`,
    limit,
  );
  let backfilled = 0;
  let skipped = 0;
  let errors = 0;
  let pointsWritten = 0;
  for (const f of shallow) {
    const res = await backfillFundNavHistory(f).catch((e: unknown) => {
      console.warn(`[mf-nav-backfill] fund ${f.id} failed: ${(e as Error).message}`);
      return null;
    });
    if (res === null) {
      errors++;
      continue;
    }
    if (res.skipped) skipped++;
    else backfilled++;
    pointsWritten += res.written;
  }
  const remainingRows = await db
    .$queryRawUnsafe<Array<{ remaining: bigint | number }>>(
      `SELECT COUNT(*) remaining FROM MutualFund WHERE amfiCode IS NOT NULL AND ${NAV_TARGET_POINTS} > (
         SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id
       )`,
    )
    .catch(() => [] as Array<{ remaining: bigint | number }>);
  const remaining = Number(remainingRows[0]?.remaining ?? -1);
  const totalPoints = await db.fundNavPoint.count();
  return { scanned: shallow.length, backfilled, skipped, pointsWritten, errors, remainingFunds: remaining, totalPoints };
}

export async function navBackfillStatus(): Promise<{
  totalFunds: number;
  fundsWithAmfiCode: number;
  fundsWithHistory: number;
  fundsDeep: number;
  totalPoints: number;
  backfilledPoints: number;
}> {
  const [totalFunds, fundsWithAmfiCode, fundsWithHistory, deepRaw, totalPoints, backfilledPoints] = await Promise.all([
    db.mutualFund.count(),
    db.mutualFund.count({ where: { amfiCode: { not: null } } }),
    db.fundNavPoint.groupBy({ by: ["fundId"] }).then((g) => g.length).catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT COUNT(*) n FROM (SELECT fundId FROM FundNavPoint GROUP BY fundId HAVING COUNT(*) >= ${NAV_TARGET_POINTS})`,
    ).catch(() => [] as Array<{ n: number }>),
    db.fundNavPoint.count(),
    db.fundNavPoint.count({ where: { source: "mfapi" } }).catch(() => 0),
  ]);
  const fundsDeep = Array.isArray(deepRaw) ? Number(deepRaw[0]?.n ?? 0) : 0;
  return { totalFunds, fundsWithAmfiCode, fundsWithHistory, fundsDeep, totalPoints, backfilledPoints };
}

const NAV_AUTO_TICK_MS = 20 * 60_000;
const NAV_AUTO_BATCH = 50;

interface NavAutoGlobalState {
  armed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAtMs: number | null;
  lastPassAtMs: number | null;
  bootDeferLogged: boolean;
}
const NAV_AUTO_GLOBAL = globalThis as typeof globalThis & { __ccNavAuto?: NavAutoGlobalState };

function navAutoGlobal(): NavAutoGlobalState {
  return (NAV_AUTO_GLOBAL.__ccNavAuto ??= {
    armed: false,
    timer: null,
    nextRunAtMs: null,
    lastPassAtMs: null,
    bootDeferLogged: false,
  });
}

export async function navBackfillAutoTick(): Promise<{ ran: boolean; batch?: NavBackfillBatchResult }> {
  try {
    const g = navAutoGlobal();
    if (!g.armed) return { ran: false };
    if (!(await autoFetchEnabled())) return { ran: false };

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.navBackfill);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("NAV backfill engine", graceLeft);
      }
      return { ran: false };
    }
    const batch = await backfillNavBatch(NAV_AUTO_BATCH);
    g.lastPassAtMs = Date.now();
    if (batch.backfilled > 0 || batch.errors > 0) {
      console.log(
        `[nav-backfill] auto tick: ${batch.backfilled} fund(s) deepened · ${batch.pointsWritten.toLocaleString("en-IN")} real NAV points written · ${batch.errors} error(s) · ${Math.max(0, batch.remainingFunds).toLocaleString("en-IN")} shallow fund(s) remaining`,
      );
    }
    return { ran: true, batch };
  } catch (err) {
    console.error("[nav-backfill] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false };
  } finally {
    if (navAutoGlobal().armed) navAutoSchedule(NAV_AUTO_TICK_MS);
  }
}

function navAutoSchedule(ms: number): void {
  const g = navAutoGlobal();
  if (g.timer != null) return;
  g.nextRunAtMs = Date.now() + ms;
  g.timer = setTimeout(() => {
    navAutoGlobal().timer = null;
    void navBackfillAutoTick();
  }, ms);
}

export interface NavBackfillSchedule {
  armed: boolean;
  intervalMinutes: number;
  batchPerTick: number;
  nextRunAt: string | null;
  lastPassAt: string | null;
}

export function ensureNavBackfillScheduler(): void {
  const g = navAutoGlobal();
  g.armed = true;
  if (g.timer != null) return;
  navAutoSchedule(120_000);
}

export function getNavBackfillSchedule(): NavBackfillSchedule {
  const g = navAutoGlobal();
  return {
    armed: g.armed,
    intervalMinutes: NAV_AUTO_TICK_MS / 60_000,
    batchPerTick: NAV_AUTO_BATCH,
    nextRunAt: g.armed && g.nextRunAtMs != null ? new Date(g.nextRunAtMs).toISOString() : null,
    lastPassAt: g.lastPassAtMs != null ? new Date(g.lastPassAtMs).toISOString() : null,
  };
}
